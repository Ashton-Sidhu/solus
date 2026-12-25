import type { Page } from 'playwright-core'
import type {
  BrowserAppearance,
  BrowserBasicAuthAnswer,
  BrowserBasicAuthChallenge,
  BrowserConsoleEntry,
  BrowserDialogAnswer,
  BrowserFileChooser,
  BrowserHostKind,
  BrowserPageDialog,
  BrowserNavigateOp,
  BrowserNetworkEntry,
  BrowserSurfaceReport,
  BrowserViewport,
} from '@solus/contracts/browser-types'

export interface BrowserSurfaceDriver {
  readonly kind: Exclude<BrowserHostKind, 'none'>
  applyEmulation(emulation: BrowserEmulation): Promise<void>
  navigate(op: BrowserNavigateOp): Promise<void>
  automationPage(): Promise<Page>
  captureScreenshot(): Promise<string>
  startScreencast(options: BrowserScreencastOptions, onFrame: BrowserFrameListener): Promise<void>
  stopScreencast(): Promise<void>
  fillLogin?(origin: string, account: string, password: string, signup: boolean): Promise<string>
  evaluate(expression: string): Promise<string>
  clickAt(x: number, y: number): Promise<void>
  dispatchMouse(type: 'move' | 'down' | 'up', x: number, y: number): Promise<void>
  setFileInputFiles(inputExpression: string, paths: string[]): Promise<void>
  answerDialog(answer: BrowserDialogAnswer): Promise<BrowserDialog | null>
  dialogs(): BrowserDialogState
  answerBasicAuth?(answer: BrowserBasicAuthAnswer): Promise<boolean>
  watchGuest(events: BrowserGuestEvents): void
  answerFileChooser(paths: string[] | null): Promise<boolean>
  insertText(text: string): Promise<void>
  pressKey(key: string): Promise<void>
  scrollAt(x: number, y: number, deltaY: number): Promise<void>
  openDevTools(onClosed: () => void): Promise<void>
  consoleEntries(): BrowserConsoleEntry[]
  networkEntries(): BrowserNetworkEntry[]
  dispose(): Promise<void>
}

export type BrowserDialog = BrowserPageDialog
export type { BrowserDialogAnswer }

export interface BrowserGuestEvents {
  dialog(open: BrowserDialog | null): void
  basicAuthChallenge(open: BrowserBasicAuthChallenge | null): void
  fileChooser(open: BrowserFileChooser | null): void
  selectMenuInvalidated(): void
  popup(popup: BrowserPopup): void
  linkOpened(link: BrowserOpenedLink): void
  downloaded(file: { fileName: string; path: string }): Promise<void>
}

export interface BrowserOpenedLink {
  url: string
  isBackground: boolean
}

export interface BrowserPopup {
  driver: BrowserSurfaceDriver
  follow(listener: BrowserPopupListener): void
}

export interface BrowserPopupListener {
  report(report: BrowserSurfaceReport): void
  closed(): void
}

const DIALOG_TYPES: readonly BrowserDialog['type'][] = ['alert', 'confirm', 'prompt', 'beforeunload']

export function browserDialogType(raw: string): BrowserDialog['type'] {
  return DIALOG_TYPES.find((type) => type === raw) ?? 'alert'
}

export interface BrowserDialogState {
  cancelPending?: () => void
  open: BrowserDialog | null
  last: (BrowserDialog & { answer: 'accepted' | 'dismissed' | null }) | null
}

export class BrowserDialogTracker {
  private sequence = 0
  private waiting: BrowserDialogAnswer | null = null
  private current: { dialog: BrowserDialog; respond: (answer: BrowserDialogAnswer) => Promise<void> } | null = null
  private last: BrowserDialogState['last'] = null
  listener: ((open: BrowserDialog | null) => void) | null = null

  async opened(
    type: BrowserDialog['type'],
    message: string,
    respond: (answer: BrowserDialogAnswer) => Promise<void>,
    fallback: BrowserDialogAnswer | null,
    defaultPrompt?: string,
  ): Promise<void> {
    const dialog: BrowserDialog = { type, message, sequence: ++this.sequence }
    if (type === 'prompt' && defaultPrompt) dialog.defaultPrompt = defaultPrompt
    this.last = { ...dialog, answer: null }
    const answer = this.waiting ?? fallback
    this.waiting = null
    if (answer) {
      await this.settle(dialog, respond, answer)
      return
    }
    this.current = { dialog, respond }
    this.listener?.(dialog)
  }

  closed(accepted: boolean): void {
    if (!this.current) return
    if (this.last?.sequence === this.current.dialog.sequence) this.last.answer = accepted ? 'accepted' : 'dismissed'
    this.current = null
    this.listener?.(null)
  }

  async answer(answer: BrowserDialogAnswer): Promise<BrowserDialog | null> {
    const current = this.current
    if (!current) {
      this.waiting = answer
      return null
    }
    this.current = null
    this.listener?.(null)
    await this.settle(current.dialog, current.respond, answer)
    return current.dialog
  }

  state(): BrowserDialogState {
    const state: BrowserDialogState = { open: this.current?.dialog ?? null, last: this.last }
    if (this.waiting) state.cancelPending = () => { this.waiting = null }
    return state
  }

  private async settle(
    dialog: BrowserDialog,
    respond: (answer: BrowserDialogAnswer) => Promise<void>,
    answer: BrowserDialogAnswer,
  ): Promise<void> {
    await respond(answer)
    if (this.last?.sequence === dialog.sequence) this.last.answer = answer.accept ? 'accepted' : 'dismissed'
  }
}

export class BrowserFileChooserSlot {
  private sequence = 0
  private current: { chooser: BrowserFileChooser; respond: (paths: string[]) => Promise<void> } | null = null
  listener: ((open: BrowserFileChooser | null) => void) | null = null

  opened(multiple: boolean, respond: (paths: string[]) => Promise<void>): void {
    this.current = { chooser: { multiple, sequence: ++this.sequence }, respond }
    this.listener?.(this.current.chooser)
  }

  async answer(paths: string[] | null): Promise<boolean> {
    const current = this.current
    if (!current) return false
    this.forget()
    if (paths) await current.respond(current.chooser.multiple ? paths : paths.slice(0, 1))
    return true
  }

  forget(): void {
    if (!this.current) return
    this.current = null
    this.listener?.(null)
  }
}

export interface BrowserEmulation {
  viewport: BrowserViewport
  appearance: BrowserAppearance
  userAgent?: string
  zoom?: number
}

export function guestMetrics(emulation: BrowserEmulation, kind: Exclude<BrowserHostKind, 'none'>): {
  width: number
  height: number
  scale?: number
} {
  const zoom = emulation.zoom ?? 1
  const width = Math.max(1, Math.round(emulation.viewport.width / zoom))
  const height = Math.max(1, Math.round(emulation.viewport.height / zoom))
  return zoom !== 1 && kind === 'webview' ? { width, height, scale: zoom } : { width, height }
}

export interface BrowserScreencastOptions {
  maxWidth: number
  maxHeight: number
  quality: number
}

export type BrowserFrameListener = (frame: Uint8Array) => void

export interface AppliedEmulation {
  metrics: string
  hasTouch: boolean
  userAgent: string
  appearance: BrowserAppearance
}

export function emulationRecord(emulation: BrowserEmulation, hostUserAgent: string): AppliedEmulation {
  const { viewport } = emulation
  return {
    metrics: `${viewport.width}x${viewport.height}@${viewport.deviceScaleFactor}${viewport.hasTouch ? 'm' : ''}*${emulation.zoom ?? 1}`,
    hasTouch: viewport.hasTouch,
    userAgent: emulation.userAgent ?? hostUserAgent,
    appearance: emulation.appearance,
  }
}

export interface EmulationChanges {
  metrics: boolean
  touch: boolean
  userAgent: boolean
  appearance: boolean
}

export function emulationChanges(applied: AppliedEmulation | null, next: AppliedEmulation): EmulationChanges {
  return {
    metrics: applied?.metrics !== next.metrics,
    touch: applied?.hasTouch !== next.hasTouch,
    userAgent: applied?.userAgent !== next.userAgent,
    appearance: applied?.appearance !== next.appearance,
  }
}

export interface BrowserWebviewHost {
  readonly platformPasskeys?: boolean
  attach(webContentsId: number): Promise<BrowserSurfaceDriver>
}

export interface BrowserProfileHost {
  sitePermissions?(partition: string, origin: string, change?: import('@solus/contracts/browser-types').SiteChange): import('@solus/contracts/browser-types').SitePermissions | null
  discardTemporary?(partition: string): Promise<void>
  clearProfile(partition: string): Promise<void>
  importCookies(partition: string, cookies: BrowserProfileCookie[]): Promise<{ imported: number; failed: number }>
}

export interface BrowserProfileCookie {
  name: string
  value: string
  domain: string
  path: string
  secure: boolean
  httpOnly: boolean
  sameSite: 'no_restriction' | 'lax' | 'strict'
  expiresAt?: number
}

export interface BrowserHeadlessHost {
  open(request: BrowserHeadlessOpenRequest): Promise<BrowserSurfaceDriver>
}

export interface BrowserHeadlessOpenRequest {
  url: string
  partition: string
  emulation: BrowserEmulation
  report(report: BrowserSurfaceReport): void
}

export interface BrowserRecordingEncoderHost {
  open(size: BrowserRecordingSize): Promise<BrowserRecordingEncoder>
}

export interface BrowserRecordingSize {
  width: number
  height: number
}

export interface BrowserRecordingEncoder {
  frame(jpeg: Uint8Array): Promise<{ recordedBytes: number }>
  finish(): Promise<{ bytes: Uint8Array; sizeLimited: boolean }>
  dispose(): Promise<void>
}

let webviewHost: BrowserWebviewHost | null = null
let headlessHost: BrowserHeadlessHost | null = null
let profileHost: BrowserProfileHost | null = null
let recordingEncoderHost: BrowserRecordingEncoderHost | null = null

export function setBrowserWebviewHost(host: BrowserWebviewHost | null): void {
  webviewHost = host
}

export function browserWebviewHost(): BrowserWebviewHost | null {
  return webviewHost
}

export function setBrowserHeadlessHost(host: BrowserHeadlessHost | null): void {
  headlessHost = host
}

export function browserHeadlessHost(): BrowserHeadlessHost | null {
  return headlessHost
}

export function setBrowserProfileHost(host: BrowserProfileHost | null): void {
  profileHost = host
}

export function browserProfileHost(): BrowserProfileHost | null {
  return profileHost
}

export function setBrowserRecordingEncoderHost(host: BrowserRecordingEncoderHost | null): void {
  recordingEncoderHost = host
}

export function browserRecordingEncoderHost(): BrowserRecordingEncoderHost | null {
  return recordingEncoderHost
}

export function browserUrlForLog(url: string): string {
  if (url.startsWith('data:')) return `${url.slice(0, url.indexOf(',') + 1)}…`
  try {
    const parsed = new URL(url)
    parsed.username = ''
    parsed.password = ''
    parsed.search = ''
    parsed.hash = ''
    return parsed.href
  } catch {
    return '(invalid url)'
  }
}
