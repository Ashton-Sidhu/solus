import { applyVoiceDictionary, type VoiceDictionary } from '@solus/contracts/voice-dictionary'
import { MAX_ATTACHMENT_UPLOAD_BYTES } from '@solus/contracts/rpc'
import { encodePcm16Wav, MAX_VOICE_SAMPLES } from '@solus/contracts/voice-audio'
import type { VoicePartial } from '@solus/contracts/voice-stream'
import { VoiceStreamSession } from './voice-stream'
import { track } from './analytics'
import { disposePcmCaptureResources, PcmCapture, warmPcmCapture, type PcmChunk } from './pcm-capture'
import { serverConnections } from '@solus/client-core/server-connections'
import { hosts } from '../contexts/hosts/hosts.svelte'
import type { HostApi } from '@solus/client-core/host-api'
import { z } from 'zod'


function transcriptionHostApi(): HostApi | null {
  const host = hosts.transcription
  return host ? serverConnections.apiFor(host.id) : null
}


const SPEECH_RMS_THRESHOLD = 0.003


const ONSET_FRAME_SAMPLES = 320

const PRE_ROLL_SAMPLES = 4_000

const STREAM_KEEPALIVE_MS = 15_000
const devVoiceSessionLogging = Boolean(import.meta.env.DEV)

type DevVoiceSessionStats = {
  firstStartedAtIso: string | null
  count: number
  totalListeningMs: number
}

type PendingVoiceTranscription = {
  dictionary: VoiceDictionary
  samples: Float32Array
  host: HostApi
  startedAtIso: string | null
  listeningMs: number | null
}

const devVoiceSessionStats: DevVoiceSessionStats = {
  firstStartedAtIso: null,
  count: 0,
  totalListeningMs: 0,
}

type LegacyGetUserMedia = (
  constraints: MediaStreamConstraints,
  onSuccess: (stream: MediaStream) => void,
  onError: (error: DOMException) => void,
) => void

type LegacyNavigator = Navigator & {
  getUserMedia?: LegacyGetUserMedia
  webkitGetUserMedia?: LegacyGetUserMedia
  mozGetUserMedia?: LegacyGetUserMedia
}

export type VoiceState = 'idle' | 'recording' | 'transcribing'
export type VoiceErrorKind = 'transient' | 'permission' | 'hardware' | 'unsupported' | null

export type SaveRecording = (wav: ArrayBuffer, signal: AbortSignal, send: boolean) => Promise<void>

export class VoiceRecorder {
  #raw = $state.raw<{ save: SaveRecording; controller: AbortController } | null>(null)

  get rawAudio(): boolean {
    return this.#raw !== null
  }

  state = $state<VoiceState>('idle')
  error = $state<string | null>(null)
  errorKind = $state<VoiceErrorKind>(null)
  partialTranscript = $state.raw<VoicePartial>({ stable: '', tentative: '' })
  readonly rmsRef = { current: 0 }

  #cancelled = false
  #capture: PcmCapture | null = null
  #buffer: Float32Array[] = []
  #recordedSamples = 0
  #stream: VoiceStreamSession | null = null
  #recordingHost: HostApi | null = null
  #dictionary: VoiceDictionary = []
  #pendingTranscription: PendingVoiceTranscription | null = null
  #speechDetected = false
  #preRoll: Float32Array = new Float32Array()
  #finishing = false
  #recordingStartedAtMs: number | null = null
  #recordingStartedAtIso: string | null = null
  #startGeneration = 0
  #disposed = false
  starting = $state(false)
  #getVadSilenceMs: () => number
  #getVadMinSpeechMs: () => number

  onTranscript: ((transcript: string) => void) | null = null
  onIdle: ((allowAutoRearm: boolean) => void) | null = null

  constructor(getVadSilenceMs: () => number, getVadMinSpeechMs: () => number = () => 0, private getDictionary: () => VoiceDictionary = () => []) {
    this.#getVadSilenceMs = getVadSilenceMs
    this.#getVadMinSpeechMs = getVadMinSpeechMs
  }

  async start(save?: SaveRecording): Promise<void> {
    if (this.#disposed || this.state !== 'idle' || this.starting) return
    this.#cancelled = false
    if (!save && this.#pendingTranscription) {
      this.#setError(null, null)
      this.#finishing = true
      await this.#transcribe(this.#pendingTranscription)
      return
    }
    this.#raw = save ? { save, controller: new AbortController() } : null
    const generation = ++this.#startGeneration
    this.partialTranscript = { stable: '', tentative: '' }
    this.starting = true
    this.#setError(null, null)
    this.#cancelled = false

    track('voice_recording_started', {})

    this.#recordingHost = save ? null : transcriptionHostApi()
    this.#dictionary = save ? [] : this.getDictionary().map(entry => ({ term: entry.term, aliases: [...entry.aliases] }))

    const earlyStream = save ? null : this.#prepareStream(generation)

    let stream: MediaStream
    try {
      stream = await requestMicrophoneStream()
    } catch (err) {
      this.#cancelEarlyStream(earlyStream)
      if (generation !== this.#startGeneration) return
      const info = microphoneErrorInfo(err)
      this.#setError(info.message, info.kind)
      this.starting = false
      this.#toIdle(false)
      return
    }

    if (generation !== this.#startGeneration || this.#cancelled) {
      this.#cancelEarlyStream(earlyStream)
      stream.getTracks().forEach((track) => track.stop())
      return
    }

    if (save ? !('AudioWorkletNode' in globalThis) : !supportsBatchTranscription()) {
      this.#cancelEarlyStream(earlyStream)
      stream.getTracks().forEach((track) => track.stop())
      this.#setError('Voice input is not supported in this environment.', 'unsupported')
      this.starting = false
      this.#toIdle(false)
      return
    }

    if (save) {
      for (const track of stream.getAudioTracks()) {
        const disconnect = () => {
          if (generation !== this.#startGeneration || !this.#raw || this.#finishing) return
          this.#setError('The microphone disconnected. Record again.', 'hardware')
          this.cancel()
        }
        if (track.readyState === 'ended') {
          disconnect()
          stream.getTracks().forEach(item => item.stop())
          return
        }
        track.addEventListener('ended', disconnect, { once: true })
      }
    }
    await this.#startCapture(stream, generation, earlyStream)
  }

  #prepareStream(generation: number): VoiceStreamSession | null {
    if (supportsBatchTranscription()) {
      warmPcmCapture()
      if (hosts.transcription?.capabilityRecord?.voiceStreaming && this.#recordingHost) {
        const earlyStream = new VoiceStreamSession(this.#recordingHost, (partial) => {
          if (generation !== this.#startGeneration || this.#cancelled || !this.#speechDetected) return
          this.partialTranscript = partial
        }, { vocabulary: this.#dictionary.map(entry => entry.term) })
        this.#stream = earlyStream
        return earlyStream
      }
    }
    void this.#recordingHost?.warmTranscription?.().catch(() => {})
    return null
  }

  #cancelEarlyStream(stream: VoiceStreamSession | null): void {
    if (!stream) return
    stream.cancel()
    if (this.#stream === stream) this.#stream = null
  }

  stop(send = false): void {
    if (this.starting) {
      this.cancel()
      return
    }
    if (this.#capture) {
      void this.#finish(false, send)
      return
    }
  }

  cancel(): void {
    this.#cancelled = true
    this.#pendingTranscription = null
    this.#raw?.controller.abort()
    this.partialTranscript = { stable: '', tentative: '' }
    this.#stream?.cancel()
    this.#startGeneration++
    if (this.starting) this.starting = false
    if (this.#capture) {
      void this.#finish(true)
      return
    }
    if (this.state === 'transcribing' || this.#raw) this.#cleanup()
    this.#toIdle(false)
  }

  toggle(): void {
    if (this.state === 'recording') this.stop()
    else if (this.state === 'idle') void this.start()
  }

  discardRetry(): void {
    this.#pendingTranscription = null
  }

  clearError(): void {
    this.#setError(null, null)
  }

  dispose(): void {
    if (this.#disposed) return
    this.#disposed = true
    this.onIdle = null
    this.onTranscript = null
    this.cancel()
    void disposePcmCaptureResources()
  }

  async #startCapture(stream: MediaStream, generation: number, earlyStream: VoiceStreamSession | null): Promise<void> {
    this.#buffer = []
    this.#recordedSamples = 0
    this.#speechDetected = false
    this.#preRoll = new Float32Array()
    this.#finishing = false

    let silenceMs = 0
    let speechMs = 0
    let preSpeechSilenceMs = 0
    const capture = new PcmCapture(stream, (chunk) => {
      if (this.state !== 'recording' || this.#capture !== capture) return
      if (this.#raw) {
        const remaining = (MAX_ATTACHMENT_UPLOAD_BYTES - 44) / 2 - this.#recordedSamples
        if (remaining <= 0) return
        const samples = chunk.samples.subarray(0, remaining)
        this.#buffer.push(samples)
        this.#recordedSamples += samples.length
        if (samples.length === remaining) this.stop()
        return
      }
      this.#recordedSamples += chunk.samples.length
      if (this.#recordedSamples > MAX_VOICE_SAMPLES) { this.stop(); return }
      const wasSpeechDetected = this.#speechDetected
      const hasSpeech = this.#handleChunk(chunk)
      if (!this.#speechDetected) {
        preSpeechSilenceMs += chunk.samples.length / 16
        if (preSpeechSilenceMs >= STREAM_KEEPALIVE_MS) {
          preSpeechSilenceMs = 0
          void this.#recordingHost?.warmTranscription?.().catch(() => {})
        }
        return
      }
      if (!wasSpeechDetected) {
        for (const part of this.#buffer) this.#stream?.feed(part)
      } else {
        this.#stream?.feed(chunk.samples)
      }
      if (hasSpeech) {
        speechMs += chunk.samples.length / 16
        silenceMs = 0
      } else if (speechMs >= this.#getVadMinSpeechMs()) {
        silenceMs += chunk.samples.length / 16
        if (silenceMs >= this.#getVadSilenceMs()) this.stop()
      }
    }, (rms) => {
      if (this.state === 'recording' && this.#capture === capture && !this.#cancelled)
        this.rmsRef.current = rms * 128
    })
    this.#capture = capture

    try {
      await capture.start()
    } catch (err: any) {
      if (generation !== this.#startGeneration) {
        earlyStream?.cancel()
        capture.stop()
        return
      }
      this.#cleanup()
      stream.getTracks().forEach((track) => track.stop())
      this.#setError(`Voice failed: ${err.message ?? String(err)}`, 'transient')
      this.starting = false
      this.#toIdle(false)
      return
    }
    if (generation !== this.#startGeneration || this.#capture !== capture || this.#cancelled) {
      earlyStream?.cancel()
      capture.stop()
      return
    }

    if (this.#recordingHost && !this.#stream && hosts.transcription?.capabilityRecord?.voiceStreaming)
      this.#stream = new VoiceStreamSession(this.#recordingHost, (partial) => {
        if (generation !== this.#startGeneration || this.#cancelled || !this.#speechDetected) return
        this.partialTranscript = partial
      }, { vocabulary: this.#dictionary.map(entry => entry.term) })
    this.state = 'recording'
    this.starting = false
    this.#recordingStartedAtMs = performance.now()
    this.#recordingStartedAtIso = new Date().toISOString()
    if (!devVoiceSessionStats.firstStartedAtIso) {
      devVoiceSessionStats.firstStartedAtIso = this.#recordingStartedAtIso
    }
  }

  #handleChunk(chunk: PcmChunk): boolean {
    const hasSpeech = containsSpeech(chunk.samples)
    if (!this.#speechDetected) {
      if (!hasSpeech) {
        this.#preRoll = keepTail(this.#preRoll, chunk.samples, PRE_ROLL_SAMPLES)
        return false
      }
      this.#speechDetected = true
      if (this.#preRoll.length > 0) {
        this.#buffer.push(this.#preRoll)
        this.#preRoll = new Float32Array()
      }
    }
    this.#buffer.push(chunk.samples)
    return hasSpeech
  }

  async #finish(cancelled: boolean, send = false): Promise<void> {
    if (!this.#capture || this.#finishing) return
    this.#finishing = true
    const recordingStartedAtMs = this.#recordingStartedAtMs
    const recordingStartedAtIso = this.#recordingStartedAtIso
    const listeningMs = recordingStartedAtMs === null
      ? null
      : Math.round(performance.now() - recordingStartedAtMs)
    this.#recordingStartedAtMs = null
    this.#recordingStartedAtIso = null
    this.#capture.stop()
    const hadSpeech = this.#speechDetected
    const samples = cancelled ? new Float32Array() : concatSamples(this.#buffer)
    const liveStream = this.#stream
    this.#capture = null
    this.rmsRef.current = 0

    const raw = this.#raw
    if (raw && !cancelled) {
      this.state = 'transcribing'
      try {
        if (!samples.length) throw new Error('The recording is empty. Record again.')
        await raw.save(encodePcm16Wav(samples), raw.controller.signal, send)
      } catch (error) {
        if (!raw.controller.signal.aborted) this.#setError(error instanceof Error ? error.message : 'Could not attach the recording.', 'transient')
      } finally {
        if (this.#raw === raw) {
          this.#cleanup()
          this.#toIdle(false)
        }
      }
      return
    }

    if (cancelled || !hadSpeech || samples.length === 0) {
      liveStream?.cancel()
      this.#cleanup()
      this.#toIdle(!cancelled)
      return
    }

    const host = this.#recordingHost
    if (!host) {
      liveStream?.cancel()
      this.#setError('No host is connected for transcription', 'transient')
      this.#cleanup()
      this.#toIdle(false)
      return
    }
    await this.#transcribe({ samples, host, dictionary: this.#dictionary, startedAtIso: recordingStartedAtIso, listeningMs }, liveStream)
  }

  async #transcribe(pending: PendingVoiceTranscription, liveStream: VoiceStreamSession | null = null): Promise<void> {
    const generation = this.#startGeneration
    this.state = 'transcribing'
    const transcribeStartedAt = performance.now()
    let allowAutoRearm = false
    try {
      let result
      try {
        result = liveStream ? await liveStream.finish() : null
      } catch {
        result = null
      }
      if (generation !== this.#startGeneration) return
      if (!result || result.error || !result.transcript?.trim())
        result = await pending.host.transcribeAudio(pending.samples, { vocabulary: pending.dictionary.map(entry => entry.term) })
      if (generation !== this.#startGeneration) return
      this.#logDevTranscriptionSession({
        transcript: result.transcript,
        startedAtIso: pending.startedAtIso,
        listeningMs: pending.listeningMs,
        transcribeMs: Math.round(performance.now() - transcribeStartedAt),
        success: !result.error,
      })
      if (result.error) {
        this.#pendingTranscription = pending
        this.#setError(result.error, 'transient')
      } else {
        this.#pendingTranscription = null
        allowAutoRearm = true
        if (result.transcript) {
          this.#setError(null, null)
          this.onTranscript?.(applyVoiceDictionary(result.transcript, pending.dictionary))
        }
      }
    } catch (err: any) {
      if (generation !== this.#startGeneration) return
      this.#pendingTranscription = pending
      this.#logDevTranscriptionSession({
        transcript: null,
        startedAtIso: pending.startedAtIso,
        listeningMs: pending.listeningMs,
        transcribeMs: Math.round(performance.now() - transcribeStartedAt),
        success: false,
      })
      this.#setError(`Voice failed: ${err.message ?? String(err)}`, 'transient')
    } finally {
      if (generation === this.#startGeneration) {
        this.#cleanup()
        this.#toIdle(allowAutoRearm)
      }
    }
  }

  #cleanup(): void {
    this.#capture?.stop()
    this.#capture = null
    this.rmsRef.current = 0
    this.#stream?.cancel()
    this.#stream = null
    this.partialTranscript = { stable: '', tentative: '' }
    this.#recordingHost = null
    this.#buffer = []
    this.#speechDetected = false
    this.#preRoll = new Float32Array()
    this.#finishing = false
  }

  #toIdle(allowAutoRearm: boolean): void {
    this.#raw = null
    this.state = 'idle'
    this.onIdle?.(allowAutoRearm)
  }

  #setError(message: string | null, kind: VoiceErrorKind): void {
    this.error = message
    this.errorKind = message ? kind : null
  }

  #logDevTranscriptionSession(args: {
    transcript: string | null
    startedAtIso: string | null
    listeningMs: number | null
    transcribeMs: number
    success: boolean
  }): void {
    if (!devVoiceSessionLogging) return

    const text = args.transcript?.trim() ?? ''
    const wordCount = text ? text.split(/\s+/).length : 0
    const listeningMs = args.listeningMs ?? 0
    devVoiceSessionStats.count += 1
    devVoiceSessionStats.totalListeningMs += listeningMs
    const row = {
      sessionIndex: devVoiceSessionStats.count,
      firstStartedAt: devVoiceSessionStats.firstStartedAtIso,
      startedAt: args.startedAtIso,
      listeningMs: args.listeningMs,
      transcribeMs: args.transcribeMs,
      prompt: text,
      promptChars: text.length,
      promptWords: wordCount,
      totalListeningMs: devVoiceSessionStats.totalListeningMs,
      success: args.success,
    }

    console.debug('[Solus][VoiceTranscription]', row)
    void transcriptionHostApi()?.logVoiceTranscription(row)
  }
}


function containsSpeech(samples: Float32Array): boolean {
  for (let start = 0; start < samples.length; start += ONSET_FRAME_SAMPLES) {
    const end = Math.min(start + ONSET_FRAME_SAMPLES, samples.length)
    let sumSq = 0
    for (let i = start; i < end; i++) sumSq += samples[i] * samples[i]
    if (Math.sqrt(sumSq / (end - start)) >= SPEECH_RMS_THRESHOLD) return true
  }
  return false
}

function keepTail(existing: Float32Array, incoming: Float32Array, maxLength: number): Float32Array {
  if (incoming.length >= maxLength) return incoming.slice(incoming.length - maxLength)
  const merged = new Float32Array(existing.length + incoming.length)
  merged.set(existing)
  merged.set(incoming, existing.length)
  return merged.length <= maxLength ? merged : merged.slice(merged.length - maxLength)
}

function concatSamples(chunks: Float32Array[]): Float32Array {
  let total = 0
  for (const chunk of chunks) total += chunk.length
  const out = new Float32Array(total)
  let offset = 0
  for (const chunk of chunks) {
    out.set(chunk, offset)
    offset += chunk.length
  }
  return out
}

async function requestMicrophoneStream(): Promise<MediaStream> {
  const unsupportedMessage = microphoneUnsupportedMessage()
  if (unsupportedMessage) throw new MicrophoneUnsupportedError(unsupportedMessage)

  const modernGetUserMedia =
    navigator.mediaDevices?.getUserMedia?.bind(navigator.mediaDevices)
  if (modernGetUserMedia) {
    return modernGetUserMedia({
      audio: {
        channelCount: 1,
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
    })
  }

  const legacyNavigator = navigatorWithLegacyMedia()
  const legacyGetUserMedia =
    legacyNavigator.getUserMedia ??
    legacyNavigator.webkitGetUserMedia ??
    legacyNavigator.mozGetUserMedia
  if (!legacyGetUserMedia) {
    throw new Error('Microphone input is not supported in this browser.')
  }

  return new Promise((resolve, reject) => {
    legacyGetUserMedia.call(
      legacyNavigator,
      { audio: true },
      resolve,
      reject,
    )
  })
}

function microphoneUnsupportedMessage(): string | null {
  if (!('navigator' in globalThis)) {
    return 'Microphone input is not available in this environment.'
  }
  if ('window' in globalThis && window.isSecureContext === false) {
    return 'Microphone access requires a secure connection. Open Solus over HTTPS or localhost.'
  }

  const legacyNavigator = navigatorWithLegacyMedia()
  const hasGetUserMedia =
    !!navigator.mediaDevices?.getUserMedia ||
    !!legacyNavigator.getUserMedia ||
    !!legacyNavigator.webkitGetUserMedia ||
    !!legacyNavigator.mozGetUserMedia
  if (!hasGetUserMedia) {
    return 'Microphone input is not supported in this browser.'
  }
  return null
}

function supportsBatchTranscription(): boolean {
  return !!transcriptionHostApi()?.transcribeAudio && 'AudioWorkletNode' in globalThis
}

function navigatorWithLegacyMedia(): LegacyNavigator {
  return navigator as LegacyNavigator
}

class MicrophoneUnsupportedError extends Error {
  name = 'MicrophoneUnsupportedError'
}

interface MicrophoneErrorInfo {
  message: string
  kind: NonNullable<VoiceErrorKind>
}

const microphoneErrorSchema = z.object({
  name: z.string().optional(),
  message: z.string().optional(),
})

function microphoneErrorInfo<T>(err: T): MicrophoneErrorInfo {
  const parsed = microphoneErrorSchema.safeParse(err)
  const name = parsed.success ? parsed.data.name ?? '' : ''
  const message = parsed.success ? parsed.data.message ?? '' : ''

  switch (name) {
    case 'NotAllowedError':
    case 'PermissionDeniedError':
      return { message: 'Microphone permission denied.', kind: 'permission' }
    case 'NotFoundError':
    case 'DevicesNotFoundError':
      return { message: 'No microphone was found.', kind: 'hardware' }
    case 'NotReadableError':
    case 'TrackStartError':
      return { message: 'Microphone is already in use or unavailable.', kind: 'transient' }
    case 'SecurityError':
      return { message: 'Microphone access is blocked by browser security settings.', kind: 'unsupported' }
    case 'NotSupportedError':
    case 'MicrophoneUnsupportedError':
      return { message: message || 'Audio recording is not supported in this browser.', kind: 'unsupported' }
    default:
      if (message) return { message, kind: 'transient' }
      return { message: `Microphone error: ${String(err)}`, kind: 'transient' }
  }
}
