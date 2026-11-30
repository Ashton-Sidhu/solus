import { applyVoiceDictionary, type VoiceDictionary } from '@solus/contracts/voice-dictionary'
import { MAX_VOICE_SAMPLES } from '@solus/contracts/voice-audio'
import type { VoicePartial } from '@solus/contracts/voice-stream'
import { VoiceStreamSession } from './voice-stream'
import { track } from './analytics'
import { disposePcmCaptureResources, PcmCapture, warmPcmCapture, type PcmChunk } from './pcm-capture'
import { serverConnections } from '@solus/client-core/server-connections'
import { hosts } from '../contexts/hosts/hosts.svelte'
import type { HostApi } from '@solus/client-core/host-api'
import { z } from 'zod'

// The mic is the client's. The recorder is an app-global singleton with no run
// context, so the transcription host is chosen here, per call.
function transcriptionHostApi(): HostApi | null {
  const host = hosts.transcription
  return host ? serverConnections.apiFor(host.id) : null
}

// Audio is held back from the buffer until a chunk crosses this rms — leading
// mic-onset noise/breath decodes as garbage punctuation (a stray "?"). Same
// threshold the worker uses for its speech gate.
const SPEECH_RMS_THRESHOLD = 0.003
// Onset detection scans each capture chunk in short frames instead of trusting
// its whole-chunk average: the first chunk of an utterance is mostly leading
// silence, which dilutes a soft first word below the gate. Averaging would
// discard that chunk and clip the start of the sentence, so instead a single
// speech-level frame keeps the whole chunk. 20ms @ 16kHz.
const ONSET_FRAME_SAMPLES = 320
// Tail of pre-speech audio buffered once speech starts, so a word onset that
// straddles the chunk boundary isn't clipped. 0.25s @ 16kHz.
const PRE_ROLL_SAMPLES = 4_000
// Refresh the host's stream idle timer while waiting in silence for speech,
// since pre-speech silence is no longer streamed through the encoder.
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

export class VoiceRecorder {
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
  // True during the async getUserMedia gap: `state` stays 'idle' until the
  // stream resolves.  Public + reactive so the UI can bridge the visual gap
  // when auto-voice re-arms (waveform stays visible while the mic opens).
  starting = $state(false)
  #getVadSilenceMs: () => number
  #getVadMinSpeechMs: () => number

  onTranscript: ((transcript: string) => void) | null = null
  // Fired whenever the recorder settles back to 'idle' (after a stop, cancel,
  // empty capture, or error). Lets an owner serialize a queued next recording —
  // e.g. cancel the current one, then start the next once this fires.
  onIdle: ((allowAutoRearm: boolean) => void) | null = null

  constructor(getVadSilenceMs: () => number, getVadMinSpeechMs: () => number = () => 0, private getDictionary: () => VoiceDictionary = () => []) {
    this.#getVadSilenceMs = getVadSilenceMs
    this.#getVadMinSpeechMs = getVadMinSpeechMs
  }

  async start(): Promise<void> {
    if (this.#disposed || this.state !== 'idle' || this.starting) return
    this.#cancelled = false
    if (this.#pendingTranscription) {
      this.#setError(null, null)
      this.#finishing = true
      await this.#transcribe(this.#pendingTranscription)
      return
    }
    const generation = ++this.#startGeneration
    this.partialTranscript = { stable: '', tentative: '' }
    this.starting = true
    this.#setError(null, null)
    this.#cancelled = false

    track('voice_recording_started', {})

    // Pin the transcription device for this capture, independently of where
    // its agent runs or a later change to Run on.
    this.#recordingHost = transcriptionHostApi()
    this.#dictionary = this.getDictionary().map(entry => ({ term: entry.term, aliases: [...entry.aliases] }))

    // Overlap stream startup and AudioWorklet preparation with getUserMedia so
    // the first speech packet reaches an already-open stream.
    const earlyStream = this.#prepareStream(generation)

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

    if (!supportsBatchTranscription()) {
      this.#cancelEarlyStream(earlyStream)
      stream.getTracks().forEach((track) => track.stop())
      this.#setError('Voice input is not supported in this environment.', 'unsupported')
      this.starting = false
      this.#toIdle(false)
      return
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

  stop(): void {
    this.#cancelled = false
    if (this.starting) {
      this.cancel()
      return
    }
    if (this.#capture) {
      void this.#finish(false)
      return
    }
  }

  cancel(): void {
    this.#cancelled = true
    this.partialTranscript = { stable: '', tentative: '' }
    this.#stream?.cancel()
    this.#startGeneration++
    if (this.starting) this.starting = false
    if (this.#capture) {
      void this.#finish(true)
      return
    }
    if (this.state !== 'transcribing') this.#toIdle(false)
  }

  toggle(): void {
    if (this.state === 'recording') this.stop()
    else if (this.state === 'idle') void this.start()
  }

  clearError(): void {
    this.#setError(null, null)
  }

  /** Release renderer-lifetime microphone resources before reload/window close. */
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
        // Feed pre-roll and the onset chunk once speech begins so leading silence
        // never burns encoder passes or stalls the first speech packet.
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

    if (!this.#stream && hosts.transcription?.capabilityRecord?.voiceStreaming && this.#recordingHost)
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

  // Buffer a capture chunk, gating leading silence so a stray onset mark never
  // opens the transcript. Returns whether the chunk carried speech (drives VAD).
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

  async #finish(cancelled: boolean): Promise<void> {
    if (!this.#capture || this.#finishing) return
    this.#finishing = true
    const recordingStartedAtMs = this.#recordingStartedAtMs
    const recordingStartedAtIso = this.#recordingStartedAtIso
    const listeningMs = recordingStartedAtMs === null
      ? null
      : Math.round(performance.now() - recordingStartedAtMs)
    this.#recordingStartedAtMs = null
    this.#recordingStartedAtIso = null
    // stop() flushes the trailing partial chunk through onChunk (buffering it)
    // and stops the mic tracks before we read the buffer.
    this.#capture.stop()
    const hadSpeech = this.#speechDetected
    const samples = concatSamples(this.#buffer)
    const liveStream = this.#stream
    this.#capture = null
    this.rmsRef.current = 0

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
    this.state = 'transcribing'
    const transcribeStartedAt = performance.now()
    let allowAutoRearm = false
    try {
      let result
      try {
        result = liveStream ? await liveStream.finish() : null
      } catch {
        // The complete clip remains authoritative if a stream failed or lagged.
        result = null
      }
      if (this.#cancelled) return
      if (!result || result.error || !result.transcript?.trim())
        result = await pending.host.transcribeAudio(pending.samples, { vocabulary: pending.dictionary.map(entry => entry.term) })
      if (this.#cancelled) return
      this.#logDevTranscriptionSession({
        transcript: result.transcript,
        startedAtIso: pending.startedAtIso,
        listeningMs: pending.listeningMs,
        transcribeMs: Math.round(performance.now() - transcribeStartedAt),
        success: !result.error,
      })
      if (result.error) {
        this.#pendingTranscription = pending
        // Backend errors are already written for the user ("Voice model is still
        // downloading (42%)"), so prefixing them just stutters in the toast.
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
      if (this.#cancelled) return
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
      this.#cleanup()
      this.#toIdle(allowAutoRearm)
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

// True if any short frame within the chunk reaches speech level. Frame-level
// detection catches a word onset that the chunk-wide average would miss when
// most of the chunk is the silence that preceded the first word.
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
  // SAFETY: Legacy browser media methods extend Navigator without changing its existing fields.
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
