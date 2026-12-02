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

/**
 * The one thing a browser host must be able to do.
 *
 * The registry speaks only these primitives; every product-level verb (click a
 * ref, type into a field, snapshot the page) is composed from them here rather
 * than reimplemented per host. That is what keeps a webview-hosted page and a
 * headless-hosted page from being two different products, and it is why raw CDP
 * never appears above this interface.
 */
export interface BrowserSurfaceDriver {
  readonly kind: Exclude<BrowserHostKind, 'none'>
  /** Real device emulation — metrics, touch, user agent, colour scheme. */
  applyEmulation(emulation: BrowserEmulation): Promise<void>
  navigate(op: BrowserNavigateOp): Promise<void>
  /** PNG data URL of the emulated viewport. */
  captureScreenshot(): Promise<string>
  /**
   * Begin streaming JPEG frames of the emulated viewport.
   *
   * This is what a client with no native surface — a phone, a browser — sees.
   * The driver streams the same guest an agent drives and a desktop user
   * watches, so the picture on the phone is the state everything else is acting
   * on. Calling it again replaces the caps and the listener rather than opening
   * a second stream, so a viewport change is a restart, not a leak.
   */
  startScreencast(options: BrowserScreencastOptions, onFrame: BrowserFrameListener): Promise<void>
  /** Stop streaming. Idempotent — a page nobody is watching should cost nothing,
   *  and the last unsubscribe is the only thing that knows that. */
  stopScreencast(): Promise<void>
  /** Evaluates in the guest and returns the JSON string it produced. */
  evaluate(expression: string): Promise<string>
  clickAt(x: number, y: number): Promise<void>
  /** One mouse event. Between `down` and `up` the left button is held, so a
   *  `move` drags. */
  dispatchMouse(type: 'move' | 'down' | 'up', x: number, y: number): Promise<void>
  /** Give host files to the `<input type=file>` the expression evaluates to.
   *  The guest fires `input` and `change` as for a person's choice. */
  setFileInputFiles(inputExpression: string, paths: string[]): Promise<void>
  /**
   * Answer a JavaScript dialog: the one open now, or else the next one.
   *
   * The next one is answered as it opens, so the action that opens it does not
   * stop on it. Returns the dialog it answered now, or null when it waits.
   */
  answerDialog(answer: BrowserDialogAnswer): Promise<BrowserDialog | null>
  /** The dialog open now and the last one that opened, answered or not. */
  dialogs(): BrowserDialogState
  /** Only standalone Chromium guests offer HTTP Basic Auth prompts. */
  answerBasicAuth?(answer: BrowserBasicAuthAnswer): Promise<boolean>
  /**
   * Hear what the guest asks of a person: a dialog, a file chooser, or a
   * finished download. One listener per driver; the registry sets it when it
   * takes the driver and publishes each on the page.
   */
  watchGuest(events: BrowserGuestEvents): void
  /** Give the open file chooser these host files, or cancel it with null.
   *  False when no chooser is open. */
  answerFileChooser(paths: string[] | null): Promise<boolean>
  insertText(text: string): Promise<void>
  pressKey(key: string): Promise<void>
  scrollAt(x: number, y: number, deltaY: number): Promise<void>
  /**
   * Open the browser's own DevTools on this guest, detached.
   *
   * DevTools and Solus's CDP session are exclusive — Chromium allows one
   * debugger per target — so the driver gives its session up for the duration
   * and takes it back afterwards, re-applying the emulation the guest lost with
   * it. `onClosed` is how the caller learns that happened: the user closes the
   * DevTools window, not Solus, so there is nothing to await.
   *
   * Throws on a host that has no window system to put DevTools in.
   */
  openDevTools(onClosed: () => void): Promise<void>
  /** The retroactive rings: what the page said before anyone thought to look. */
  consoleEntries(): BrowserConsoleEntry[]
  networkEntries(): BrowserNetworkEntry[]
  dispose(): Promise<void>
}

/** The `sequence` counts up per guest, so a caller sees whether its action opened one. */
export type BrowserDialog = BrowserPageDialog
export type { BrowserDialogAnswer }

/** What a guest asks of a person, as the driver hears it. */
export interface BrowserGuestEvents {
  dialog(open: BrowserDialog | null): void
  basicAuthChallenge(open: BrowserBasicAuthChallenge | null): void
  fileChooser(open: BrowserFileChooser | null): void
  /** Navigation or a lost frame/debugger invalidates the offered select. */
  selectMenuInvalidated(): void
  /** The page opened a popup window. The registry makes it a page, or
   *  disposes its driver when it cannot. */
  popup(popup: BrowserPopup): void
  /** A finished download at a temporary path. The listener copies it before it
   *  returns; the driver deletes the file afterwards. */
  downloaded(file: { fileName: string; path: string }): Promise<void>
}

/**
 * A popup window a guest opened, with the guest Chromium made for it. Only
 * that guest has the opener relationship (`window.opener`, `postMessage`,
 * `popup.closed`), so the popup page keeps it for its whole life.
 */
export interface BrowserPopup {
  driver: BrowserSurfaceDriver
  /** Start to report the popup's navigation and its own close. Called once,
   *  after the registry made its page. */
  follow(listener: BrowserPopupListener): void
}

export interface BrowserPopupListener {
  report(report: BrowserSurfaceReport): void
  /** The popup closed itself (`window.close()`) or its guest went away. */
  closed(): void
}

const DIALOG_TYPES: readonly BrowserDialog['type'][] = ['alert', 'confirm', 'prompt', 'beforeunload']

/** A dialog type as the guest named it. An unknown name reads as an alert. */
export function browserDialogType(raw: string): BrowserDialog['type'] {
  return DIALOG_TYPES.find((type) => type === raw) ?? 'alert'
}

export interface BrowserDialogState {
  open: BrowserDialog | null
  last: (BrowserDialog & { answer: 'accepted' | 'dismissed' | null }) | null
}

/**
 * The dialog bookkeeping both drivers share. A driver reports what its guest
 * does (`opened`, `closed`); how it answers a dialog is the driver's own
 * `respond`.
 */
export class BrowserDialogTracker {
  private sequence = 0
  private waiting: BrowserDialogAnswer | null = null
  private current: { dialog: BrowserDialog; respond: (answer: BrowserDialogAnswer) => Promise<void> } | null = null
  private last: BrowserDialogState['last'] = null
  /** Told when the open dialog changes, so a person can be asked. */
  listener: ((open: BrowserDialog | null) => void) | null = null

  /** A dialog opened. A waiting answer settles it at once; else `fallback`
   *  does, when the driver has one; else it stays open for `answer`. */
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

  /** The guest closed the open dialog, for example because a person answered it. */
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
    return { open: this.current?.dialog ?? null, last: this.last }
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

/**
 * The file chooser a guest opened, which waits for files. Both drivers keep
 * one: a new chooser replaces the last, and a navigation forgets it.
 */
export class BrowserFileChooserSlot {
  private sequence = 0
  private current: { chooser: BrowserFileChooser; respond: (paths: string[]) => Promise<void> } | null = null
  listener: ((open: BrowserFileChooser | null) => void) | null = null

  opened(multiple: boolean, respond: (paths: string[]) => Promise<void>): void {
    this.current = { chooser: { multiple, sequence: ++this.sequence }, respond }
    this.listener?.(this.current.chooser)
  }

  /** Give the chooser files, or cancel it with null: the page then gets no change. */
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
  /** Absent keeps the host browser's own agent — correct for desktop presets. */
  userAgent?: string
  /** The page's zoom. Absent is 1. */
  zoom?: number
}

/**
 * The metrics a guest emulates for a zoomed page: its viewport divided by the
 * zoom, as a browser's own zoom lays a page out. A headless screencast is the
 * size of that CSS viewport, so the frame a client fits into its pane already
 * shows the page zoomed. A guest a person sees in a pane is drawn at the
 * pane's size, so its view is scaled back up by the zoom (`scale`).
 */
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

/** The caps a stream is started with. Device-pixel bounds and a JPEG quality:
 *  a browser is a moving picture on someone else's screen, not an asset. */
export interface BrowserScreencastOptions {
  maxWidth: number
  maxHeight: number
  quality: number
}

/** One JPEG frame's bytes. Raw, not a data URL: the point of the side-channel is
 *  that the bytes cross as bytes rather than base64 in a JSON envelope. */
export type BrowserFrameListener = (frame: Uint8Array) => void

/**
 * What a guest is already emulating.
 *
 * Emulation overrides persist for the life of a browser session, so the last
 * values applied *are* the guest's current state. Recording them is what lets a
 * host send only the difference — which matters because a dragged stage edge
 * asks for a new size on every pointer frame, and each command makes the guest
 * relayout. Shared rather than per-host: the headless host has the same rule.
 */
export interface AppliedEmulation {
  /** The metrics as one comparable value: nothing reads the parts back. */
  metrics: string
  hasTouch: boolean
  /** Resolved, never optional — the host's own agent is a value, not an absence. */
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

/** Which emulation commands a host still has to send. Nothing applied yet means
 *  all of them; a pure resize means one. */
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

/**
 * Desktop main registers this once it can turn a renderer's `<webview>` id into
 * a driver. The server package never imports Electron: on a headless host the
 * factory is simply absent, and pages there report `no-surface` instead of
 * pretending to drive something.
 */
export interface BrowserWebviewHost {
  attach(webContentsId: number): Promise<BrowserSurfaceDriver>
}

/**
 * Whoever owns the cookie jars on this host: Electron sessions on the desktop,
 * Playwright user-data directories on a standalone server. Separate from the
 * surface hosts because a profile is storage that outlives every page. Absent on
 * a host that holds no profiles, where both operations say so.
 */
export interface BrowserProfileHost {
  /** Forget one browser profile. Pages open on it stay open; the registry
   *  reloads them afterwards so they show the signed-out state. */
  clearProfile(partition: string): Promise<void>
  /** Put cookies into one profile's jar. Rows the browser refuses are counted
   *  rather than thrown: one malformed cookie is not a failed import. */
  importCookies(partition: string, cookies: BrowserProfileCookie[]): Promise<{ imported: number; failed: number }>
}

/**
 * One cookie on its way into a profile. Deliberately absent from
 * `@solus/contracts`, so no RPC can be declared that carries a value to a
 * renderer even by accident.
 */
export interface BrowserProfileCookie {
  name: string
  value: string
  /** As the source stored it, leading dot included when it was host-only=false. */
  domain: string
  path: string
  secure: boolean
  httpOnly: boolean
  sameSite: 'no_restriction' | 'lax' | 'strict'
  /** Unix seconds. Absent is a session cookie, which is kept as one. */
  expiresAt?: number
}

/**
 * The host that renders a page nobody is looking at.
 *
 * This is what makes a browser page addressable without a client: an agent in a
 * worktree, an automation, or a phone can drive a page while no pane on any
 * machine is showing it. Registered by whichever process can supply a browser —
 * absent on a host that cannot, where drive verbs keep failing loudly rather
 * than pretending.
 */
export interface BrowserHeadlessHost {
  open(request: BrowserHeadlessOpenRequest): Promise<BrowserSurfaceDriver>
}

export interface BrowserHeadlessOpenRequest {
  url: string
  /** The project's persistent profile, so a headless page shares the login the
   *  user obtained in a pane. */
  partition: string
  /**
   * Applied before the guest navigates, not after.
   *
   * The host has to commit some document before CDP can attach at all, so it is
   * the only side that can put emulation ahead of the real navigation — which is
   * what keeps the page from laying out at the wrong size and relaying out, and
   * what lets the console and network rings cover the page's own load.
   */
  emulation: BrowserEmulation
  /** No client is watching a headless guest, so it reports its own navigation
   *  the way a pane does — same shape, same publishing path. */
  report(report: BrowserSurfaceReport): void
}

/**
 * The Chromium page that turns a recording's JPEG frames into MP4.
 *
 * A host capability like the two surface hosts: the desktop registers a hidden
 * window, a standalone server a Playwright browser. Absent on a host with no
 * Chromium, where recording says so instead of pretending.
 */
export interface BrowserRecordingEncoderHost {
  open(size: BrowserRecordingSize): Promise<BrowserRecordingEncoder>
}

/** Canvas size in device pixels. Even, because H.264 needs even dimensions. */
export interface BrowserRecordingSize {
  width: number
  height: number
}

export interface BrowserRecordingEncoder {
  /** Draw one JPEG frame. Answers how many MP4 bytes the encoder has produced
   *  so far, which is how the recorder enforces the size limit. */
  frame(jpeg: Uint8Array): Promise<{ recordedBytes: number }>
  /** Stop recording and return the MP4. */
  finish(): Promise<{ bytes: Uint8Array; sizeLimited: boolean }>
  dispose(): Promise<void>
}

let webviewHost: BrowserWebviewHost | null = null
let headlessHost: BrowserHeadlessHost | null = null
let profileHost: BrowserProfileHost | null = null
let recordingEncoderHost: BrowserRecordingEncoderHost | null = null

/** Null is the way back out: a host that cannot render is a real state, and the
 *  registry answers differently for it rather than pretending. */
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

/** Registered by whichever process owns this host's cookie jars — Electron
 *  sessions on the desktop, Playwright user-data directories on a server. */
export function setBrowserProfileHost(host: BrowserProfileHost | null): void {
  profileHost = host
}

export function browserProfileHost(): BrowserProfileHost | null {
  return profileHost
}

/** Registered by whichever process has a Chromium that can record: a hidden
 *  window on the desktop, Playwright on a standalone server. */
export function setBrowserRecordingEncoderHost(host: BrowserRecordingEncoderHost | null): void {
  recordingEncoderHost = host
}

export function browserRecordingEncoderHost(): BrowserRecordingEncoderHost | null {
  return recordingEncoderHost
}

/** A page address safe to write to a log. The query and fragment can carry a
 *  site's OAuth `code` and `state`, and a data: URL is the whole page, inlined
 *  images included, so neither is written. */
export function browserUrlForLog(url: string): string {
  if (url.startsWith('data:')) return `${url.slice(0, url.indexOf(',') + 1)}…`
  try {
    const parsed = new URL(url)
    parsed.search = ''
    parsed.hash = ''
    return parsed.href
  } catch {
    return '(invalid url)'
  }
}
