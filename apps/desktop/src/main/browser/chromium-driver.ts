import { randomBytes } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { unlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import type {
  BrowserWindow,
  BrowserWindowConstructorOptions,
  Debugger,
  DidCreateWindowDetails,
  DownloadItem,
  Event as ElectronEvent,
  HandlerDetails,
  WebContents,
  WindowOpenHandlerResponse,
} from 'electron'
import { z } from 'zod'
import {
  BROWSER_RING_LIMIT,
  type BrowserConsoleEntry,
  type BrowserHostKind,
  type BrowserNetworkEntry,
  type BrowserNavigateOp,
} from '@solus/contracts/browser-types'
import { cutText } from '@solus/contracts/text-cut'
import {
  BrowserDialogTracker,
  BrowserFileChooserSlot,
  browserDialogType,
  emulationChanges,
  emulationRecord,
  guestMetrics,
  type AppliedEmulation,
  type BrowserDialog,
  type BrowserDialogAnswer,
  type BrowserDialogState,
  type BrowserEmulation,
  type BrowserFrameListener,
  type BrowserGuestEvents,
  type BrowserScreencastOptions,
  type BrowserSurfaceDriver,
} from '@solus/server/browser/surface-driver'
import { BROWSER_GUEST_MARK_SCRIPT } from '@solus/server/browser/guest-mark'
import { browserGuestStyleScript } from '@solus/server/browser/guest-style'
import { createLogger } from '@solus/server/logger'
import { withTimeout } from './cdp-timeout'
import { beforeGuestClick, GuestClick, restoreGuestClickFocus } from './guest-click'
import { GuestNavigation } from './guest-navigation'
import { GuestPaint } from './guest-paint'
import { captureInTurn } from './screenshot-slot'

const log = createLogger('browser', 'chromium-driver.ts')

/**
 * A popup window's guest is never shown: every client streams its page
 * (docs/plans/browser-popups.md). Not throttled, for the same
 * reason as a headless window: an agent's waits run on the user's clock.
 */
const POPUP_WINDOW_OPTIONS: BrowserWindowConstructorOptions = {
  show: false,
  width: 1280,
  height: 800,
  webPreferences: { backgroundThrottling: false },
}

/** Console and log text is rung-buffered and shipped to clients and agents, so
 *  one runaway message cannot become the whole payload. */
const MAX_ENTRY_CHARS = 2000

/**
 * No CDP command may hang its caller.
 *
 * `Debugger.sendCommand` returns a promise that a wedged guest simply never
 * settles, and an agent's tool call has no timeout of its own — so a stalled
 * command leaves the agent waiting forever with no error to react to and no line
 * in the log. That is not a hypothetical: it is what a hung `browser_snapshot`
 * turned out to be.
 */
const CDP_TIMEOUT_MS = 10_000

/** Screenshots have somewhere to fall back to, so they wait a fraction as long
 *  before taking it. */
const SCREENSHOT_TIMEOUT_MS = 3_000

/** The CDP domains this driver needs enabled. Enabled on attach, and again
 *  whenever a session is taken back — DevTools closing drops them all. */
const DOMAINS = ['Runtime.enable', 'Log.enable', 'Network.enable', 'Page.enable']

/**
 * Every CDP command payload this driver sends.
 *
 * Narrow by construction: the transport is a pipe for these shapes and nothing
 * else, so a typo in a parameter name is a compile error rather than a command
 * the guest quietly ignores.
 */
type CdpCommandParams =
  | { width: number; height: number; deviceScaleFactor: number; mobile: boolean; screenWidth: number; screenHeight: number; scale?: number }
  | { files: string[]; backendNodeId: number }
  | { enabled: boolean; maxTouchPoints?: number }
  | { userAgent: string }
  | { features: { name: string; value: string }[] }
  | { format: 'png'; captureBeyondViewport: boolean; fromSurface?: boolean; optimizeForSpeed?: boolean }
  | { format: 'png'; everyNthFrame: number }
  | { format: 'jpeg'; quality: number; maxWidth: number; maxHeight: number; everyNthFrame: number }
  | { sessionId: number }
  | { expression: string; returnByValue: boolean; awaitPromise: boolean }
  | { files: string[]; objectId: string }
  | { accept: boolean; promptText?: string }
  | { type: string; x: number; y: number; button?: string; buttons?: number; clickCount?: number; deltaX?: number; deltaY?: number }
  | { type: string; key: string; code: string; windowsVirtualKeyCode: number; nativeVirtualKeyCode: number }
  | { text: string }
  | { source: string }

/**
 * CDP payloads are I/O, not domain values: the protocol version, the guest, and
 * Electron's own bundling all decide their shape. Everything read out of the
 * wire is parsed here, so the driver below deals only in checked values.
 */
const consoleApiSchema = z.object({
  type: z.string().optional(),
  args: z.array(z.object({
    value: z.union([z.string(), z.number(), z.boolean()]).optional(),
    description: z.string().optional(),
  })).default([]),
})

const logEntrySchema = z.object({
  entry: z.object({
    level: z.string().optional(),
    text: z.string().default(''),
    url: z.string().optional(),
  }),
})

const networkResponseSchema = z.object({
  response: z.object({ url: z.string().min(1), status: z.number().default(0) }),
})

const networkFailureSchema = z.object({ errorText: z.string().default('Request failed') })

const screenshotResultSchema = z.object({ data: z.string().min(1) })

const screencastFrameSchema = z.object({
  data: z.string().min(1),
  sessionId: z.number(),
})

const evaluateResultSchema = z.object({
  result: z.object({ value: z.string().optional() }).optional(),
  exceptionDetails: z.object({ text: z.string().optional() }).optional(),
})

const remoteObjectResultSchema = z.object({
  result: z.object({ objectId: z.string().optional(), subtype: z.string().optional() }).optional(),
  exceptionDetails: z.object({ text: z.string().optional() }).optional(),
})

const dialogOpeningSchema = z.object({ type: z.string(), message: z.string().default(''), defaultPrompt: z.string().optional() })

const fileChooserOpenedSchema = z.object({ mode: z.string(), backendNodeId: z.number().optional() })

const dialogClosedSchema = z.object({ result: z.boolean().default(false) })

/** The union of every CDP event body this driver reads, before validation. */
type CdpEventParams =
  | z.input<typeof consoleApiSchema>
  | z.input<typeof logEntrySchema>
  | z.input<typeof networkResponseSchema>
  | z.input<typeof networkFailureSchema>
  | z.input<typeof screencastFrameSchema>
  | z.input<typeof dialogOpeningSchema>
  | z.input<typeof dialogClosedSchema>
  | z.input<typeof fileChooserOpenedSchema>

/**
 * Who owns the Chromium guest a page is being driven through, and therefore what
 * happens to it when the page lets go.
 *
 * The two desktop hosts differ in exactly this and nothing else: a `<webview>`
 * belongs to the renderer and must be handed back clean, while a headless window
 * exists only for the page and dies with it.
 */
export interface GuestOwnership {
  kind: Exclude<BrowserHostKind, 'none'>
  /** Runs while the debugger is still attached, so it can still send commands. */
  releaseGuest(): Promise<void>
}

/**
 * The Chromium browser driver.
 *
 * Both desktop hosts land here: the renderer's `<webview>` and the headless
 * window main opens for a page with no pane. That is deliberate — a page the
 * user is watching and a page an agent is driving unattended must behave
 * identically, and the only way to guarantee that is for them to be the same
 * code. Raw CDP never appears above this file; the registry calls typed methods.
 *
 * This is what buys real device emulation rather than a resized box: metrics,
 * touch, user agent, and colour scheme are all set on the guest, so
 * `pointer: coarse`, touch events, device pixel ratio, and `prefers-color-scheme`
 * genuinely fire.
 */
export class ChromiumBrowserDriver implements BrowserSurfaceDriver {
  readonly kind: Exclude<BrowserHostKind, 'none'>
  private readonly console: BrowserConsoleEntry[] = []
  private readonly network: BrowserNetworkEntry[] = []
  private disposed = false
  /** What this guest is already emulating, so a resize sends one command
   *  instead of four. Null until the first emulation lands. */
  private appliedEmulation: AppliedEmulation | null = null
  /** The live continuous screencast, if one client (or more) is watching. The
   *  handler is bound once here so start and stop add and remove the same
   *  reference; a leaked one would keep decoding frames for a page nobody sees. */
  private screencastFrame: BrowserFrameListener | null = null
  /** The caps of that screencast, so a one-frame capture can resume it after. */
  private screencastOptions: BrowserScreencastOptions | null = null
  /** A screencast a capture paused, resumed when the capture ends unless it was stopped meanwhile. */
  private pausedScreencast: { options: BrowserScreencastOptions; onFrame: BrowserFrameListener } | null = null
  /** True while Chromium's DevTools hold the session this driver needs. Every
   *  command refuses rather than waiting on a debugger that is not ours. */
  private devToolsOpen = false
  /** A dialog a person answers in the pane stays theirs; an agent's answer
   *  settles it through CDP. */
  private readonly dialogTracker = new BrowserDialogTracker()
  /** A headless guest's file chooser, which a person watching answers. A pane's
   *  guest shows the system picker instead. */
  private readonly fileChooser = new BrowserFileChooserSlot()
  private guestEvents: BrowserGuestEvents | null = null
  /** The left button between a `down` and an `up`. */
  private mouseButtons = 0
  private readonly guestClick: GuestClick
  private readonly guestPaint: GuestPaint

  /** Say why, rather than letting the raw debugger throw "Debugger is not
   *  attached" at a user who has an inspector open in front of them. */
  private refuseWhileInspected(method: string): void {
    if (!this.devToolsOpen) return
    throw new Error(
      `DevTools are open on this browser page, so Solus cannot ${method.split('.')[0].toLowerCase()} it. `
      + 'Close the DevTools window to drive the page from Solus again.',
    )
  }

  private constructor(
    private readonly contents: WebContents,
    private readonly cdp: Debugger,
    private readonly ownership: GuestOwnership,
  ) {
    this.kind = ownership.kind
    this.guestClick = new GuestClick(contents)
    this.guestPaint = new GuestPaint(contents)
  }

  /**
   * Attach to a guest that has already loaded something.
   *
   * The "already loaded" part is load-bearing: enabling a CDP domain on a
   * `WebContents` whose renderer has not yet committed a document never
   * resolves — the command hangs rather than failing — so a caller that creates
   * its own guest must navigate before it attaches.
   */
  static async attach(contents: WebContents, ownership: GuestOwnership): Promise<BrowserSurfaceDriver> {
    if (contents.isDestroyed()) throw new Error('No live browser surface to attach to.')
    const cdp = contents.debugger
    if (!cdp.isAttached()) cdp.attach('1.3')
    const driver = new ChromiumBrowserDriver(contents, cdp, ownership)
    contents.setWindowOpenHandler(driver.onWindowOpen)
    contents.on('did-create-window', driver.onPopupWindow)
    cdp.on('message', driver.onProtocolMessage)
    cdp.on('message', driver.guestClick.onTargetMessage)
    cdp.on('detach', driver.onDebuggerDetach)
    // Downloads land on the host and every client offers them, the pane's own
    // guest included: one place for a page's files, whoever is watching.
    contents.session.on('will-download', driver.onWillDownload)
    contents.on('did-start-navigation', driver.onNavigationStart)
    // Log and Network give the retroactive rings a snapshot reads: what the page
    // said before anyone thought to look at it.
    await driver.enableDomains()
    await driver.installGuestStyle()
    return driver
  }

  /**
   * Mark the guest as a Solus browser page, and style its own scrollbar so it
   * matches Solus.
   *
   * A plain stylesheet, installed on every document the guest commits next and
   * run once on the one already loaded — attach happens after the first page has
   * committed, and `addScriptToEvaluateOnNewDocument` only reaches future
   * documents. Best-effort throughout: a page that will not take the style is
   * still a page to look at, never a reason to fail the attach.
   */
  private async installGuestStyle(): Promise<void> {
    const source = `${BROWSER_GUEST_MARK_SCRIPT};${browserGuestStyleScript()}`
    try {
      await this.send('Page.addScriptToEvaluateOnNewDocument', { source })
      await this.evaluate(source)
    } catch {
      // Neither one gates the surface: the guest is still a page to look at.
    }
  }

  /**
   * Hand the CDP session to Chromium's own DevTools, and take it back after.
   *
   * The exclusivity is Chromium's, not Solus's: one debugger per target, so the
   * session has to be detached *before* DevTools opens or the window comes up
   * with nothing behind it. On the way back the guest has lost every emulation
   * override with the session, so the applied record is cleared — the caller
   * re-applies from the page's own state, which is the only copy that survived.
   */
  async openDevTools(onClosed: () => void): Promise<void> {
    if (this.contents.isDestroyed()) throw new Error('This browser page has no live guest.')
    if (this.contents.isDevToolsOpened()) {
      this.contents.devToolsWebContents?.focus()
      return
    }
    // Streaming and DevTools want the same session; the stream is the one that
    // can be resumed silently afterwards.
    await this.stopScreencast().catch(() => {})
    this.devToolsOpen = true
    if (this.cdp.isAttached()) this.cdp.detach()
    this.contents.once('devtools-closed', () => {
      this.devToolsOpen = false
      this.appliedEmulation = null
      if (this.disposed || this.contents.isDestroyed()) return
      try {
        if (!this.cdp.isAttached()) this.cdp.attach('1.3')
      } catch {
        // A guest that went away while DevTools was up needs no session back.
        return
      }
      // The domains went away with the session, and the rings they feed are the
      // point of holding one. Re-enable before the caller re-applies emulation,
      // so nothing is sent through a session that is attached but deaf.
      void this.enableDomains()
        .then(onClosed)
        .catch(() => {
          // A guest that cannot take the session back is one the user will
          // reload; the page keeps saying DevTools are closed either way.
          onClosed()
        })
    })
    this.contents.openDevTools({ mode: 'detach' })
  }

  private async enableDomains(): Promise<void> {
    await Promise.all(
      DOMAINS.map((method) => withTimeout(this.cdp.sendCommand(method), method, CDP_TIMEOUT_MS)),
    )
    await withTimeout(this.guestClick.attachFrames(), 'Target.setAutoAttach', SCREENSHOT_TIMEOUT_MS).catch(() => {})
    // A hidden window has no picker a person could see, so its file chooser
    // waits for the files a client sends instead.
    if (this.kind === 'headless') {
      await withTimeout(this.cdp.sendCommand('Page.setInterceptFileChooserDialog', { enabled: true }), 'Page.setInterceptFileChooserDialog', CDP_TIMEOUT_MS)
    }
  }

  /** A command whose reply nobody reads, with the one guarantee the raw debugger
   *  does not give: it settles. */
  private async send(method: string, params?: CdpCommandParams, timeoutMs = CDP_TIMEOUT_MS): Promise<void> {
    this.refuseWhileInspected(method)
    await withTimeout(this.cdp.sendCommand(method, params), method, timeoutMs)
  }

  /** A command whose reply is read, parsed at the wire rather than above it —
   *  the protocol version, the guest, and Electron all get a say in its shape.
   *  Null means the guest answered with something this driver cannot use. */
  private async ask<Schema extends z.ZodType>(
    method: string,
    params: CdpCommandParams,
    schema: Schema,
    timeoutMs = CDP_TIMEOUT_MS,
  ): Promise<z.output<Schema> | null> {
    this.refuseWhileInspected(method)
    const reply = await withTimeout(this.cdp.sendCommand(method, params), method, timeoutMs)
    const parsed = schema.safeParse(reply)
    return parsed.success ? parsed.data : null
  }

  /**
   * Emulate the page, sending only what actually changed.
   *
   * A dragged stage edge asks for a new size on every pointer frame, and each of
   * these commands makes the guest relayout. Re-asserting an unchanged user
   * agent, touch mode, and colour scheme sixty times a second is three quarters
   * of the work of a resize spent confirming things nobody moved — which is what
   * the drag felt like. CDP overrides persist for the life of the session, so
   * the last applied values are the guest's current state; a fresh driver starts
   * with an empty record and therefore sends everything.
   */
  async applyEmulation(emulation: BrowserEmulation): Promise<void> {
    const { viewport, appearance } = emulation
    // The host's own agent is what "no user agent" means, so it is resolved
    // before the comparison rather than after it.
    const next = emulationRecord(emulation, this.contents.getUserAgent())
    const changed = emulationChanges(this.appliedEmulation, next)

    if (changed.metrics) {
      const metrics = guestMetrics(emulation, this.kind)
      const override: Extract<CdpCommandParams, { deviceScaleFactor: number }> = {
        width: metrics.width,
        height: metrics.height,
        deviceScaleFactor: viewport.deviceScaleFactor,
        mobile: viewport.hasTouch,
        screenWidth: metrics.width,
        screenHeight: metrics.height,
      }
      // A pane's guest is drawn at the pane's size, so a zoomed one scales its view back up.
      if (metrics.scale !== undefined) override.scale = metrics.scale
      await this.send('Emulation.setDeviceMetricsOverride', override)
    }

    if (changed.touch) {
      // `maxTouchPoints` is validated against 1..16 before `enabled` is read, so
      // sending 0 to turn touch off is rejected outright ("Touch points must be
      // between 1 and 16") and the whole emulation call fails. Turning it off is
      // the `enabled: false` alone; the count only means something when it is on.
      await this.send('Emulation.setTouchEmulationEnabled', viewport.hasTouch
        ? { enabled: true, maxTouchPoints: 5 }
        : { enabled: false })
    }

    if (changed.userAgent) {
      await this.send('Emulation.setUserAgentOverride', { userAgent: next.userAgent })
    }

    if (changed.appearance) {
      await this.send('Emulation.setEmulatedMedia', {
        features: appearance === 'system'
          ? []
          : [{ name: 'prefers-color-scheme', value: appearance }],
      })
    }

    // Recorded only once every command has resolved: a rejected command leaves
    // the guest in the previous state, and remembering the new one would skip
    // the retry that would have fixed it.
    this.appliedEmulation = next
  }

  async navigate(op: BrowserNavigateOp): Promise<void> {
    if (op.kind === 'goto') {
      // A redirect while the page loads replaces this load, and Electron rejects
      // it with ERR_ABORTED (-3). A page that blocks its unload rejects with the
      // same code, so only that case stays an error.
      let unloadPrevented = false
      const onPreventUnload = () => { unloadPrevented = true }
      this.contents.on('will-prevent-unload', onPreventUnload)
      try {
        await this.contents.loadURL(op.url)
      } catch (error) {
        const isSuperseded = !unloadPrevented && typeof error === 'object' && error !== null && 'errno' in error && error.errno === -3
        if (!isSuperseded) throw error
      } finally {
        this.contents.off('will-prevent-unload', onPreventUnload)
      }
      return
    }
    if (op.kind === 'reload') {
      if (op.ignoreCache) this.contents.reloadIgnoringCache()
      else this.contents.reload()
      return
    }
    // `navigationHistory` is the supported form; the old goBack/goForward pair
    // is deprecated and gone in current Electron.
    const history = this.contents.navigationHistory
    if (op.kind === 'back' && history.canGoBack()) history.goBack()
    if (op.kind === 'forward' && history.canGoForward()) history.goForward()
  }

  /**
   * The emulated viewport as a PNG.
   *
   * A headless guest answers `Page.captureScreenshot` from its emulated
   * surface, including the device pixel ratio.
   *
   * A visible `<webview>` never uses `Page.captureScreenshot`. With
   * `fromSurface: true`, Chromium can replace the composited page with the
   * device-sized surface, so the page shrinks and expands in front of the
   * user. With `fromSurface: false`, Chromium copies the embedder's window
   * instead of the guest: the capture is the top-left of the Solus window at
   * the page's size, whatever the page shows. So a webview asks its own
   * surface for one fresh frame through a screencast, which disturbs neither.
   *
   * A capture is a bounded reason to wake a guest only after that read stalls.
   * Disabling background throttling on one webview makes Electron draw the
   * whole BrowserWindow. Doing that before every capture made a quick
   * annotation comment look like both the page and conversation refreshed.
   * Parked pages still get the bounded wake-up and fallbacks below.
   */
  async captureScreenshot(): Promise<string> {
    this.refuseWhileInspected('Page.captureScreenshot')
    try {
      if (this.kind === 'webview') {
        return await this.guestPaint.whileWaiting(() => this.captureScreencastFrame())
      }
      const params: CdpCommandParams = { format: 'png', captureBeyondViewport: false, fromSurface: true, optimizeForSpeed: true }
      const capture = () => captureInTurn(
        this.contents,
        'Page.captureScreenshot',
        SCREENSHOT_TIMEOUT_MS,
        () => this.cdp.sendCommand('Page.captureScreenshot', params),
      )
      // A window that is never shown can stop presenting frames, and its
      // surface then answers with the last one it drew: a snapshot showed the
      // boot splash of an app whose workspace was already in the DOM. The first
      // capture wakes the surface and is discarded; after two frames, the
      // second is the page as it is now. T3 Code captures the same way.
      await capture()
      await this.waitForPaint()
      const reply = await capture()
      const shot = screenshotResultSchema.safeParse(reply)
      if (shot.success) return `data:image/png;base64,${shot.data.data}`
    } catch {
      // A parked webview can have no compositor frame to read. Only that slow
      // path is allowed to wake the BrowserWindow and ask for a fresh one.
    }

    const wasBackgroundThrottled = this.contents.getBackgroundThrottling()
    if (wasBackgroundThrottled) this.contents.setBackgroundThrottling(false)

    try {
      if (wasBackgroundThrottled) {
        // Wait for the wake-up to produce a frame before asking either capture
        // path for it. The timeout is shorter than the verb deadline, so a dead
        // guest still fails instead of holding the agent turn open.
        await this.ask(
          'Runtime.evaluate',
          {
            expression: 'new Promise(resolve => requestAnimationFrame(() => resolve("painted")))',
            returnByValue: true,
            awaitPromise: true,
          },
          evaluateResultSchema,
          SCREENSHOT_TIMEOUT_MS,
        )
      }

      try {
        return await this.captureScreencastFrame()
      } catch {
        // A guest that cannot start a screencast still gets Electron's capture.
      }
      // Timed as well. `capturePage` is Electron's own call rather than a CDP
      // command, but it is answered by the same guest — so it can stall for the
      // same reasons, and an untimed fallback would only move the hang.
      // It copies the same surface, so it takes the same turn.
      const image = await captureInTurn(this.contents, 'capturePage', SCREENSHOT_TIMEOUT_MS, () => this.contents.capturePage())
      if (image.isEmpty()) throw new Error('The browser surface returned no image.')
      return image.toDataURL()
    } finally {
      if (wasBackgroundThrottled && !this.contents.isDestroyed()) {
        this.contents.setBackgroundThrottling(true)
      }
    }
  }

  /**
   * Wait until the page has drawn two frames, or for a second at most. Best
   * effort: a page that does not answer still gets captured, as it was before.
   */
  private async waitForPaint(): Promise<void> {
    await this.ask(
      'Runtime.evaluate',
      {
        expression: 'new Promise(resolve => { const timer = setTimeout(() => resolve("late"), 1000); '
          + 'requestAnimationFrame(() => requestAnimationFrame(() => { clearTimeout(timer); resolve("painted"); })); })',
        returnByValue: true,
        awaitPromise: true,
      },
      evaluateResultSchema,
      SCREENSHOT_TIMEOUT_MS,
    ).catch(() => {})
  }

  /**
   * Ask Chromium to produce one fresh frame instead of reading the last frame.
   *
   * The live failure was specific to a `<webview>`: Runtime evaluation answered,
   * but both screenshot readers waited forever for a compositor swap. Starting a
   * screencast creates a frame subscription and therefore supplies the missing
   * demand. The listener is installed before the command so the first frame
   * cannot race past it, and every exit removes the subscription again.
   */
  private async captureScreencastFrame(): Promise<string> {
    // A watched or recorded page is already streaming. The capture borrows the
    // screencast: its frames are not the stream's, and the stream resumes after.
    if (this.screencastFrame && this.screencastOptions) {
      this.pausedScreencast = { options: this.screencastOptions, onFrame: this.screencastFrame }
      this.screencastFrame = null
    }
    let onFrame: ((_event: Electron.Event, method: string, params: CdpEventParams) => void) | undefined
    const frame = new Promise<z.output<typeof screencastFrameSchema>>((resolve) => {
      onFrame = (_event: Electron.Event, method: string, params: CdpEventParams): void => {
        if (method !== 'Page.screencastFrame') return
        const parsed = screencastFrameSchema.safeParse(params)
        if (!parsed.success) return
        resolve(parsed.data)
      }
      this.cdp.on('message', onFrame)
    })

    try {
      await this.send(
        'Page.startScreencast',
        { format: 'png', everyNthFrame: 1 },
        SCREENSHOT_TIMEOUT_MS,
      )
      const shot = await withTimeout(frame, 'Page.screencastFrame', SCREENSHOT_TIMEOUT_MS)
      await this.send(
        'Page.screencastFrameAck',
        { sessionId: shot.sessionId },
        SCREENSHOT_TIMEOUT_MS,
      )
      return `data:image/png;base64,${shot.data}`
    } finally {
      if (onFrame) this.cdp.off('message', onFrame)
      const paused = this.pausedScreencast
      this.pausedScreencast = null
      if (this.screencastFrame) {
        // A stream started during the capture owns the screencast now.
      } else if (paused && !this.contents.isDestroyed()) {
        await this.startScreencast(paused.options, paused.onFrame).catch(() => {})
      } else {
        await this.send('Page.stopScreencast', undefined, SCREENSHOT_TIMEOUT_MS).catch(() => {})
      }
    }
  }

  /**
   * Stream JPEG frames continuously until stopped.
   *
   * The frames arrive as `Page.screencastFrame` events on the shared protocol
   * message handler, so the only state this keeps is the listener to forward
   * them to. Calling it again while streaming replaces caps and listener — a
   * viewport change restarts the stream at the new size rather than opening a
   * second one.
   */
  async startScreencast(options: BrowserScreencastOptions, onFrame: BrowserFrameListener): Promise<void> {
    this.screencastFrame = onFrame
    this.screencastOptions = options
    await this.send('Page.startScreencast', {
      format: 'jpeg',
      quality: options.quality,
      maxWidth: options.maxWidth,
      maxHeight: options.maxHeight,
      everyNthFrame: 1,
    })
  }

  async stopScreencast(): Promise<void> {
    // A stream a capture paused is stopped as well: it must not resume after.
    this.pausedScreencast = null
    if (!this.screencastFrame) return
    this.screencastFrame = null
    this.screencastOptions = null
    if (this.contents.isDestroyed()) return
    await this.send('Page.stopScreencast').catch(() => {})
  }

  /** Forward one streamed frame and acknowledge it. The ack is not optional:
   *  Chromium sends the next frame only once the current one is acknowledged, so
   *  a missed ack turns a stream into a single still. */
  private forwardScreencastFrame(params: CdpEventParams): void {
    const listener = this.screencastFrame
    if (!listener) return
    const parsed = screencastFrameSchema.safeParse(params)
    if (!parsed.success) return
    void this.send('Page.screencastFrameAck', { sessionId: parsed.data.sessionId }).catch(() => {})
    listener(Buffer.from(parsed.data.data, 'base64'))
  }

  async evaluate(expression: string): Promise<string> {
    const outcome = await this.ask(
      'Runtime.evaluate',
      { expression, returnByValue: true, awaitPromise: true },
      evaluateResultSchema,
    )
    if (!outcome) return 'null'
    if (outcome.exceptionDetails) {
      throw new Error(outcome.exceptionDetails.text ?? 'The browser page threw while evaluating.')
    }
    // Every expression this driver is handed returns a JSON string by
    // construction; anything else is a page that redefined a global.
    return outcome.result?.value ?? 'null'
  }

  async clickAt(x: number, y: number): Promise<void> {
    const method = 'Input.dispatchMouseEvent'
    this.refuseWhileInspected(method)
    const host = this.kind === 'webview' ? this.contents.hostWebContents : null
    try {
      const isForeground = host && !host.isDestroyed()
        ? await withTimeout(beforeGuestClick(host, this.contents.id), 'read browser pane focus', 1_000).catch(() => false)
        : false
      await this.guestPaint.whileWaiting(async () => {
        const point = await this.guestClick.locate({ x, y }, isForeground)
        for (const type of ['mousePressed', 'mouseReleased'] as const) {
          this.refuseWhileInspected(method)
          const detached = point.frame?.detached.signal
          if (detached?.aborted) {
            throw new Error('The frame under the pointer went away during the click.')
          }
          await withTimeout(this.cdp.sendCommand(method, {
            type,
            x: point.x,
            y: point.y,
            button: 'left',
            buttons: type === 'mousePressed' ? 1 : 0,
            clickCount: 1,
          }, point.frame?.sessionId), method, CDP_TIMEOUT_MS, detached)
        }
      })
    } finally {
      if (host && !host.isDestroyed()) {
        await withTimeout(restoreGuestClickFocus(host, this.contents.id), 'restore browser pane focus', 1_000).catch(() => {})
      }
    }
  }

  async dispatchMouse(type: 'move' | 'down' | 'up', x: number, y: number): Promise<void> {
    const buttons = type === 'down' ? 1 : type === 'up' ? 0 : this.mouseButtons
    this.mouseButtons = buttons
    await this.send('Input.dispatchMouseEvent', {
      type: MOUSE_EVENT_TYPES[type],
      x,
      y,
      button: type === 'move' && !buttons ? 'none' : 'left',
      buttons,
      clickCount: type === 'move' ? 0 : 1,
    })
  }

  async setFileInputFiles(inputExpression: string, paths: string[]): Promise<void> {
    const outcome = await this.ask(
      'Runtime.evaluate',
      { expression: inputExpression, returnByValue: false, awaitPromise: false },
      remoteObjectResultSchema,
    )
    if (outcome?.exceptionDetails) {
      throw new Error(outcome.exceptionDetails.text ?? 'The browser page threw while finding the file input.')
    }
    const objectId = outcome?.result?.subtype === 'node' ? outcome.result.objectId : undefined
    if (!objectId) throw new Error('No file input matches that element.')
    await this.send('DOM.setFileInputFiles', { files: paths, objectId })
  }

  answerDialog(answer: BrowserDialogAnswer): Promise<BrowserDialog | null> {
    return this.dialogTracker.answer(answer)
  }

  dialogs(): BrowserDialogState {
    return this.dialogTracker.state()
  }

  watchGuest(events: BrowserGuestEvents): void {
    this.guestEvents = events
    this.dialogTracker.listener = events.dialog
    this.fileChooser.listener = events.fileChooser
  }

  answerFileChooser(paths: string[] | null): Promise<boolean> {
    return this.fileChooser.answer(paths)
  }

  /**
   * A popup window (`window.open` with window features, blank or not) gets its
   * own guest, because only that guest has `window.opener`. The registry makes
   * it a page that every client streams. A `target="_blank"` link instead
   * loads in this guest, and the toolbar's Back returns: one page, one surface.
   * A link that turns out to be a download aborts that navigation and keeps the
   * current page, which is why the rejection is ignored.
   */
  private onWindowOpen = ({ url, disposition }: HandlerDetails): WindowOpenHandlerResponse => {
    if (disposition === 'new-window' && this.guestEvents && !this.disposed) {
      return { action: 'allow', overrideBrowserWindowOptions: POPUP_WINDOW_OPTIONS }
    }
    // A blank tab names no page to follow. Loading it would replace the opener
    // with an empty document, so it is only refused.
    if (url !== '' && url !== 'about:blank') this.contents.loadURL(url).catch(() => {})
    return { action: 'deny' }
  }

  private onPopupWindow = (window: BrowserWindow, _details: DidCreateWindowDetails): void => {
    void this.adoptPopup(window)
  }

  private async adoptPopup(window: BrowserWindow): Promise<void> {
    const events = this.guestEvents
    if (!events || this.disposed) {
      window.destroy()
      return
    }
    const contents = window.webContents
    try {
      const driver = await ChromiumBrowserDriver.attach(contents, {
        kind: 'headless',
        // Nothing else owns this window: it exists for the popup page.
        releaseGuest: async () => { if (!window.isDestroyed()) window.destroy() },
      })
      events.popup({
        driver,
        follow: (listener) => {
          window.once('closed', listener.closed)
          new GuestNavigation(contents, listener.report, contents.isLoading() ? 'loading' : 'ready').publish()
        },
      })
    } catch (error) {
      log.warn('browser_popup_attach_failed', { message: error instanceof Error ? error.message : String(error) })
      if (!window.isDestroyed()) window.destroy()
    }
  }

  async insertText(text: string): Promise<void> {
    await this.send('Input.insertText', { text })
  }

  async pressKey(key: string): Promise<void> {
    const descriptor = KEY_DESCRIPTORS.get(key) ?? { key, code: key, keyCode: 0 }
    for (const type of ['keyDown', 'keyUp'] as const) {
      await this.send('Input.dispatchKeyEvent', {
        type,
        key: descriptor.key,
        code: descriptor.code,
        windowsVirtualKeyCode: descriptor.keyCode,
        nativeVirtualKeyCode: descriptor.keyCode,
      })
    }
  }

  async scrollAt(x: number, y: number, deltaY: number): Promise<void> {
    await this.send('Input.dispatchMouseEvent', {
      type: 'mouseWheel',
      x,
      y,
      deltaX: 0,
      deltaY,
    })
  }

  consoleEntries(): BrowserConsoleEntry[] {
    return this.console
  }

  networkEntries(): BrowserNetworkEntry[] {
    return this.network
  }

  async dispose(): Promise<void> {
    if (this.disposed) return
    this.disposed = true
    // A watched page can be disposed mid-stream (its pane closed, its guest
    // migrated). Drop the listener before the debugger detaches so no frame is
    // forwarded to a page that is going away.
    this.screencastFrame = null
    this.guestEvents = null
    this.dialogTracker.listener = null
    this.fileChooser.listener = null
    this.onDebuggerDetach()
    this.cdp.off('message', this.onProtocolMessage)
    this.cdp.off('message', this.guestClick.onTargetMessage)
    this.cdp.off('detach', this.onDebuggerDetach)
    if (this.contents.isDestroyed()) return
    this.contents.session.off('will-download', this.onWillDownload)
    this.contents.off('did-start-navigation', this.onNavigationStart)
    this.contents.off('did-create-window', this.onPopupWindow)
    try {
      await this.ownership.releaseGuest()
      this.appliedEmulation = null
    } catch {
      // A guest that went away mid-teardown needs no cleanup.
    }
    if (!this.contents.isDestroyed() && this.cdp.isAttached()) this.cdp.detach()
  }

  /** Bound so `off` can remove it — a leaked listener per attach would keep
   *  every closed page's ring alive for the life of the app. */
  private onProtocolMessage = (_event: Electron.Event, method: string, params: CdpEventParams, sessionId?: string): void => {
    if (method === 'Page.frameDetached') this.guestEvents?.selectMenuInvalidated()
    // Electron sends an empty session id for the root debugger.
    if (sessionId) return
    if (method === 'Runtime.consoleAPICalled') this.recordConsoleApi(params)
    else if (method === 'Log.entryAdded') this.recordLogEntry(params)
    else if (method === 'Network.responseReceived') this.recordResponse(params)
    else if (method === 'Network.loadingFailed') this.recordFailure(params)
    else if (method === 'Page.screencastFrame') this.forwardScreencastFrame(params)
    else if (method === 'Page.javascriptDialogOpening') this.recordDialogOpening(params)
    else if (method === 'Page.javascriptDialogClosed') this.recordDialogClosed(params)
    else if (method === 'Page.fileChooserOpened') this.recordFileChooser(params)
  }

  private onDebuggerDetach = (): void => {
    this.guestEvents?.selectMenuInvalidated()
    this.guestClick.clear()
    this.guestPaint.stop()
  }

  private recordFileChooser(params: CdpEventParams): void {
    const parsed = fileChooserOpenedSchema.safeParse(params)
    if (!parsed.success || parsed.data.backendNodeId === undefined) return
    const { mode, backendNodeId } = parsed.data
    this.fileChooser.opened(mode === 'selectMultiple', (files) => this.send('DOM.setFileInputFiles', { files, backendNodeId }))
  }

  /** A new document has no chooser open. */
  private onNavigationStart = (_event: ElectronEvent, _url: string, isInPlace: boolean, isMainFrame: boolean): void => {
    this.guestEvents?.selectMenuInvalidated()
    if (isMainFrame && !isInPlace) this.fileChooser.forget()
  }

  /** The session is the profile's, shared by its pages, so only this guest's downloads are taken. */
  private onWillDownload = (_event: ElectronEvent, item: DownloadItem, source: WebContents): void => {
    if (source !== this.contents) return
    const directory = join(tmpdir(), 'solus-browser-downloads')
    // Made before the path is set: Chromium writes to it as soon as it is set.
    mkdirSync(directory, { recursive: true })
    const path = join(directory, `${randomBytes(8).toString('hex')}-${basename(item.getFilename()) || 'download'}`)
    item.setSavePath(path)
    item.once('done', (_done, state) => {
      if (state !== 'completed' || !this.guestEvents) {
        void unlink(path).catch(() => {})
        return
      }
      void this.guestEvents.downloaded({ fileName: item.getFilename(), path })
        .catch(() => {})
        .finally(() => { void unlink(path).catch(() => {}) })
    })
  }

  private recordDialogOpening(params: CdpEventParams): void {
    const parsed = dialogOpeningSchema.safeParse(params)
    if (!parsed.success) return
    void this.dialogTracker.opened(
      browserDialogType(parsed.data.type),
      parsed.data.message,
      (answer) => this.send(
        'Page.handleJavaScriptDialog',
        answer.promptText === undefined ? { accept: answer.accept } : { accept: answer.accept, promptText: answer.promptText },
      ),
      null,
      parsed.data.defaultPrompt,
    ).catch(() => {})
  }

  private recordDialogClosed(params: CdpEventParams): void {
    const parsed = dialogClosedSchema.safeParse(params)
    this.dialogTracker.closed(parsed.success && parsed.data.result)
  }

  private recordConsoleApi(params: CdpEventParams): void {
    const parsed = consoleApiSchema.safeParse(params)
    if (!parsed.success) return
    const text = cutText(
      parsed.data.args
        .map((arg) => (arg.value === undefined ? arg.description ?? '' : String(arg.value)))
        .join(' '),
      MAX_ENTRY_CHARS,
    )
    if (!text) return
    this.pushConsole({ at: Date.now(), level: consoleLevel(parsed.data.type), text })
  }

  private recordLogEntry(params: CdpEventParams): void {
    const parsed = logEntrySchema.safeParse(params)
    if (!parsed.success || !parsed.data.entry.text) return
    const { entry } = parsed.data
    const record: BrowserConsoleEntry = {
      at: Date.now(),
      level: consoleLevel(entry.level),
      text: cutText(entry.text, MAX_ENTRY_CHARS),
    }
    if (entry.url) record.source = entry.url
    this.pushConsole(record)
  }

  private recordResponse(params: CdpEventParams): void {
    const parsed = networkResponseSchema.safeParse(params)
    if (!parsed.success) return
    this.pushNetwork({
      at: Date.now(),
      method: 'GET',
      url: parsed.data.response.url,
      status: parsed.data.response.status,
    })
  }

  private recordFailure(params: CdpEventParams): void {
    const parsed = networkFailureSchema.safeParse(params)
    this.pushNetwork({
      at: Date.now(),
      method: 'GET',
      url: '',
      status: 0,
      failure: parsed.success ? parsed.data.errorText : 'Request failed',
    })
  }

  private pushConsole(entry: BrowserConsoleEntry): void {
    this.console.push(entry)
    if (this.console.length > BROWSER_RING_LIMIT) this.console.splice(0, this.console.length - BROWSER_RING_LIMIT)
  }

  private pushNetwork(entry: BrowserNetworkEntry): void {
    this.network.push(entry)
    if (this.network.length > BROWSER_RING_LIMIT) this.network.splice(0, this.network.length - BROWSER_RING_LIMIT)
  }
}

function consoleLevel(raw: string | undefined): BrowserConsoleEntry['level'] {
  switch (raw) {
    case 'error':
    case 'assert':
      return 'error'
    case 'warning':
    case 'warn':
      return 'warn'
    case 'debug':
    case 'verbose':
      return 'debug'
    case 'info':
      return 'info'
    default:
      return 'log'
  }
}

/** The keys a QA pass actually presses. Anything else is sent verbatim, which
 *  works for single printable characters. */
const MOUSE_EVENT_TYPES = { move: 'mouseMoved', down: 'mousePressed', up: 'mouseReleased' } as const

const KEY_DESCRIPTORS = new Map([
  ['Enter', { key: 'Enter', code: 'Enter', keyCode: 13 }],
  ['Tab', { key: 'Tab', code: 'Tab', keyCode: 9 }],
  ['Escape', { key: 'Escape', code: 'Escape', keyCode: 27 }],
  ['Backspace', { key: 'Backspace', code: 'Backspace', keyCode: 8 }],
  ['Delete', { key: 'Delete', code: 'Delete', keyCode: 46 }],
  ['ArrowUp', { key: 'ArrowUp', code: 'ArrowUp', keyCode: 38 }],
  ['ArrowDown', { key: 'ArrowDown', code: 'ArrowDown', keyCode: 40 }],
  ['ArrowLeft', { key: 'ArrowLeft', code: 'ArrowLeft', keyCode: 37 }],
  ['ArrowRight', { key: 'ArrowRight', code: 'ArrowRight', keyCode: 39 }],
])
