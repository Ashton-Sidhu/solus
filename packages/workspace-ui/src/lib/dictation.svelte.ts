import type { VoiceDictionary } from '@solus/contracts/voice-dictionary'
import { VoiceRecorder, type SaveRecording, type VoiceErrorKind, type VoiceState } from './voice-recorder.svelte'
import { dictationInsertion } from '../components/input/lib/dictation-text'

export type DictationTarget = HTMLInputElement | HTMLTextAreaElement

export function isDictationTarget(el: Element | null): el is DictationTarget {
  if (!el) return false
  if (el instanceof HTMLElement && el.dataset.dictation === 'false') return false
  if (el instanceof HTMLTextAreaElement) {
    return !el.disabled && !el.readOnly
  }
  if (el instanceof HTMLInputElement) {
    if (el.disabled || el.readOnly) return false
    return ['text', 'search', 'url', 'email', ''].includes(el.type)
  }
  return false
}

class Dictation {
  target = $state<DictationTarget | null>(null)
  focusedTarget = $state<DictationTarget | null>(null)
  mode = $state<'insert' | 'message'>('insert')
  messageOwner = $state<string | null>(null)
  focusedMessageOwner = $state<string | null>(null)
  #onMessage: ((transcript: string) => void) | null = null
  #pendingMessageConsumer: {
    owner: string
    onMessage: (transcript: string) => void
    autoRearm: () => boolean
  } | null = null
  #pendingStart: DictationTarget | 'message' | null = null
  #submitHandlers = new WeakMap<DictationTarget, () => void>()
  #vadMinSpeechMsMap = new WeakMap<DictationTarget, number>()
  #getVadSilenceMs = () => 1500
  #getAutoEnabled = () => false
  #getVoiceReady = () => true
  getDictionary: () => VoiceDictionary = () => []
  #justInserted = false
  #autoRearmFn: (() => boolean) | null = null
  #voice = new VoiceRecorder(
    () => this.#getVadSilenceMs(),
    () => this.#vadMinSpeechMsMap.get(this.target!) ?? 0,
    () => this.getDictionary(),
  )

  constructor() {
    this.#voice.onTranscript = (t) => {
      if (this.mode === 'message') this.#onMessage?.(t)
      else this.#insert(t)
    }
    this.#voice.onIdle = (allowAutoRearm) => {
      const nextConsumer = this.#pendingMessageConsumer
      this.#pendingMessageConsumer = null
      if (nextConsumer) this.#applyMessageConsumer(nextConsumer)
      const pending = this.#pendingStart
      this.#pendingStart = null
      if (pending) {
        this.#applyStart(pending)
      } else if (allowAutoRearm && this.mode === 'message' && this.#autoRearmFn?.()) {
        void this.#voice.start()
      }
    }
  }

  configure(getVadSilenceMs: () => number, getAutoEnabled: () => boolean, getVoiceReady: () => boolean = () => true): void {
    this.#getVadSilenceMs = getVadSilenceMs
    this.#getAutoEnabled = getAutoEnabled
    this.#getVoiceReady = getVoiceReady
  }

  get autoEnabled(): boolean {
    return this.#getAutoEnabled()
  }

  get state(): VoiceState {
    return this.#voice.state
  }

  get rawAudio(): boolean {
    return this.#voice.rawAudio
  }

  startRecording(owner: string, save: SaveRecording): void {
    if (this.#voice.state !== 'idle' || this.#voice.starting || this.messageOwner !== owner) return
    this.mode = 'message'
    this.target = null
    void this.#voice.start(save)
  }

  get starting(): boolean {
    return this.#voice.starting
  }

  get error(): string | null {
    return this.#voice.error
  }

  get errorKind(): VoiceErrorKind {
    return this.#voice.errorKind
  }

  get rmsRef() {
    return this.#voice.rmsRef
  }

  get partialTranscript() {
    return this.#voice.partialTranscript
  }

  setAutoRearm(fn: (() => boolean) | null): void {
    this.#autoRearmFn = fn
  }

  registerVadMinSpeechMs(el: DictationTarget, ms: number): void {
    if (ms > 0) this.#vadMinSpeechMsMap.set(el, ms)
    else this.#vadMinSpeechMsMap.delete(el)
  }

  registerSubmit(el: DictationTarget, onSubmit: (() => void) | undefined): void {
    if (onSubmit) this.#submitHandlers.set(el, onSubmit)
    else this.#submitHandlers.delete(el)
  }

  unregisterSubmit(el: DictationTarget): void {
    this.#submitHandlers.delete(el)
  }

  toggleInto(el: DictationTarget): void {
    if ((this.#voice.state === 'recording' || this.#voice.starting) && this.mode === 'insert' && this.target === el) {
      this.#voice.stop()
    } else {
      this.#requestStart(el)
    }
  }

  startInto(el: DictationTarget): void {
    if ((this.#voice.state === 'recording' || this.#voice.starting) && this.mode === 'insert' && this.target === el) return
    this.#requestStart(el)
  }

  setMessageHandler(fn: ((transcript: string) => void) | null): void {
    this.#onMessage = fn
  }

  claimMessageConsumer(
    owner: string,
    onMessage: (transcript: string) => void,
    autoRearm: () => boolean,
  ): boolean {
    const consumer = { owner, onMessage, autoRearm }
    const messageInFlight =
      this.mode === 'message' &&
      (this.#voice.state !== 'idle' || this.#voice.starting)
    if (messageInFlight && this.messageOwner !== null && this.messageOwner !== owner) {
      this.#pendingMessageConsumer = consumer
      return false
    }
    this.#pendingMessageConsumer = null
    this.#applyMessageConsumer(consumer)
    return true
  }

  isMessageInFlight(owner: string): boolean {
    return this.messageOwner === owner && this.mode === 'message' &&
      (this.#voice.state !== 'idle' || this.#voice.starting)
  }

  focusMessageConsumer(
    owner: string,
    onMessage: (transcript: string) => void,
    autoRearm: () => boolean,
  ): boolean {
    this.focusedMessageOwner = owner
    return this.claimMessageConsumer(owner, onMessage, autoRearm)
  }

  blurMessageConsumer(owner: string): void {
    if (this.focusedMessageOwner === owner) this.focusedMessageOwner = null
  }

  releaseMessageConsumer(owner: string): void {
    this.blurMessageConsumer(owner)
    if (this.#pendingMessageConsumer?.owner === owner) this.#pendingMessageConsumer = null
    if (this.messageOwner !== owner) return
    const isInFlight = this.isMessageInFlight(owner)
    this.messageOwner = null
    this.#onMessage = null
    this.#autoRearmFn = null
    if (isInFlight) this.#voice.cancel()
  }

  toggleFocusedRecorder(activeElement: Element | null): boolean {
    if (isDictationTarget(activeElement) && this.focusedTarget === activeElement) {
      this.toggleInto(activeElement)
      return true
    }
    if (
      this.focusedMessageOwner !== null &&
      this.messageOwner === this.focusedMessageOwner
    ) {
      this.toggleConversational()
      return true
    }
    return false
  }

  toggleConversationalFor(
    owner: string,
    onMessage: (transcript: string) => void,
    autoRearm: () => boolean,
  ): void {
    const sameOwner = this.messageOwner === owner
    const consumer = { owner, onMessage, autoRearm }
    const recordingMessage =
      this.mode === 'message' &&
      (this.#voice.state === 'recording' || this.#voice.starting)
    if (sameOwner && recordingMessage) {
      this.#voice.stop()
      return
    }
    if (!sameOwner && this.mode === 'message' && this.#voice.state === 'transcribing') {
      this.#pendingMessageConsumer = consumer
      this.#pendingStart = 'message'
      return
    }
    if (!sameOwner && recordingMessage) this.#voice.cancel()
    this.#pendingMessageConsumer = null
    this.#applyMessageConsumer(consumer)
    this.#requestStart('message')
  }

  #applyMessageConsumer(consumer: {
    owner: string
    onMessage: (transcript: string) => void
    autoRearm: () => boolean
  }): void {
    if (this.messageOwner !== consumer.owner) this.#voice.discardRetry()
    this.messageOwner = consumer.owner
    this.#onMessage = consumer.onMessage
    this.#autoRearmFn = consumer.autoRearm
  }

  startConversational(): void {
    if ((this.#voice.state === 'recording' || this.#voice.starting) && this.mode === 'message') return
    this.#requestStart('message')
  }

  toggleConversational(): void {
    if ((this.#voice.state === 'recording' || this.#voice.starting) && this.mode === 'message') this.#voice.stop()
    else this.startConversational()
  }

  #applyStart(next: DictationTarget | 'message'): void {
    if (next !== (this.mode === 'message' ? 'message' : this.target)) this.#voice.discardRetry()
    if (next === 'message') {
      this.mode = 'message'
      this.target = null
    } else {
      this.mode = 'insert'
      this.target = next
    }
    void this.#voice.start()
  }

  #requestStart(next: DictationTarget | 'message'): void {
    if (this.#voice.state === 'idle' && !this.#voice.starting) {
      this.#pendingStart = null
      this.#applyStart(next)
    } else {
      this.#pendingStart = next
      if (this.#voice.state === 'recording' || this.#voice.starting) this.#voice.cancel()
    }
  }

  focusGained(el: DictationTarget): void {
    this.focusedTarget = el
    if (this.#justInserted) {
      this.#justInserted = false
      return
    }
    if (!this.autoEnabled || !this.#getVoiceReady() || !isDictationTarget(el) || this.#voice.error) return
    if (this.#voice.state === 'idle' && !this.#voice.starting) this.startInto(el)
  }

  focusLost(el: DictationTarget): void {
    if (this.#voice.state === 'recording' && this.target === el) return
    this.#clearFocusedTarget(el)
  }

  #clearFocusedTarget(el: DictationTarget): void {
    queueMicrotask(() => {
      if (this.focusedTarget === el) this.focusedTarget = null
    })
  }

  stop(send = false): void {
    this.#voice.stop(send)
  }

  cancel(): void {
    this.#voice.cancel()
  }

  clearError(): void {
    this.#voice.clearError()
  }

  dispose(): void {
    this.#pendingStart = null
    this.#pendingMessageConsumer = null
    this.messageOwner = null
    this.#autoRearmFn = null
    this.#onMessage = null
    this.#voice.dispose()
  }

  releaseTarget(el: DictationTarget): void {
    if (this.target === el) this.#voice.cancel()
    if (this.focusedTarget === el) this.focusedTarget = null
  }

  #insert(transcript: string): void {
    const el = this.target
    if (!el || !el.isConnected || el.disabled || el.readOnly) return
    let selectionStart: number | null
    let selectionEnd: number | null
    try {
      selectionStart = el.selectionStart
      selectionEnd = el.selectionEnd
    } catch {
      selectionStart = selectionEnd = null
    }
    const from = selectionStart ?? el.value.length
    const to = selectionEnd ?? from
    const textBefore = el.value.slice(0, from)
    const textAfter = el.value.slice(to)
    const insertion = dictationInsertion(transcript, textBefore, textAfter)
    if (!insertion) return
    el.value = `${textBefore}${insertion}${textAfter}`
    const caret = from + insertion.length
    if (selectionStart !== null) el.setSelectionRange(caret, caret)
    el.dispatchEvent(new Event('input', { bubbles: true }))
    this.#justInserted = true
    el.focus({ preventScroll: true })
    this.#submitHandlers.get(el)?.()
  }
}

export const dictation = new Dictation()
