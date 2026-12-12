import { fillForm, loginReply } from '@solus/server/browser/login-form'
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

const POPUP_WINDOW_OPTIONS: BrowserWindowConstructorOptions = {
  show: false,
  width: 1280,
  height: 800,
  webPreferences: { backgroundThrottling: false },
}

const MAX_ENTRY_CHARS = 2000

const CDP_TIMEOUT_MS = 10_000

const SCREENSHOT_TIMEOUT_MS = 3_000

const DOMAINS = ['Runtime.enable', 'Log.enable', 'Network.enable', 'Page.enable']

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

type CdpEventParams =
  | z.input<typeof consoleApiSchema>
  | z.input<typeof logEntrySchema>
  | z.input<typeof networkResponseSchema>
  | z.input<typeof networkFailureSchema>
  | z.input<typeof screencastFrameSchema>
  | z.input<typeof dialogOpeningSchema>
  | z.input<typeof dialogClosedSchema>
  | z.input<typeof fileChooserOpenedSchema>

export interface GuestOwnership {
  kind: Exclude<BrowserHostKind, 'none'>
  releaseGuest(): Promise<void>
}

export class ChromiumBrowserDriver implements BrowserSurfaceDriver {
  readonly kind: Exclude<BrowserHostKind, 'none'>
  private readonly console: BrowserConsoleEntry[] = []
  private readonly network: BrowserNetworkEntry[] = []
  private disposed = false
  private appliedEmulation: AppliedEmulation | null = null
  private screencastFrame: BrowserFrameListener | null = null
  private screencastOptions: BrowserScreencastOptions | null = null
  private pausedScreencast: { options: BrowserScreencastOptions; onFrame: BrowserFrameListener } | null = null
  private devToolsOpen = false
  private readonly dialogTracker = new BrowserDialogTracker()
  private readonly fileChooser = new BrowserFileChooserSlot()
  private guestEvents: BrowserGuestEvents | null = null
  private mouseButtons = 0
  private readonly guestClick: GuestClick
  private readonly guestPaint: GuestPaint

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
    contents.session.on('will-download', driver.onWillDownload)
    contents.on('did-start-navigation', driver.onNavigationStart)
    await driver.enableDomains()
    await driver.installGuestStyle()
    return driver
  }

  private async installGuestStyle(): Promise<void> {
    const source = `${BROWSER_GUEST_MARK_SCRIPT};${browserGuestStyleScript()}`
    try {
      await this.send('Page.addScriptToEvaluateOnNewDocument', { source })
      await this.evaluate(source)
    } catch {
    }
  }

  async openDevTools(onClosed: () => void): Promise<void> {
    if (this.contents.isDestroyed()) throw new Error('This browser page has no live guest.')
    if (this.contents.isDevToolsOpened()) {
      this.contents.devToolsWebContents?.focus()
      return
    }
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
        return
      }
      void this.enableDomains()
        .then(onClosed)
        .catch(() => {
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
    if (this.kind === 'headless') {
      await withTimeout(this.cdp.sendCommand('Page.setInterceptFileChooserDialog', { enabled: true }), 'Page.setInterceptFileChooserDialog', CDP_TIMEOUT_MS)
    }
  }

  private async send(method: string, params?: CdpCommandParams, timeoutMs = CDP_TIMEOUT_MS): Promise<void> {
    this.refuseWhileInspected(method)
    await withTimeout(this.cdp.sendCommand(method, params), method, timeoutMs)
  }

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

  async applyEmulation(emulation: BrowserEmulation): Promise<void> {
    const { viewport, appearance } = emulation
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
      if (metrics.scale !== undefined) override.scale = metrics.scale
      await this.send('Emulation.setDeviceMetricsOverride', override)
    }

    if (changed.touch) {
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

    this.appliedEmulation = next
  }

  async navigate(op: BrowserNavigateOp): Promise<void> {
    if (op.kind === 'goto') {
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
    const history = this.contents.navigationHistory
    if (op.kind === 'back' && history.canGoBack()) history.goBack()
    if (op.kind === 'forward' && history.canGoForward()) history.goForward()
  }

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
      await capture()
      await this.waitForPaint()
      const reply = await capture()
      const shot = screenshotResultSchema.safeParse(reply)
      if (shot.success) return `data:image/png;base64,${shot.data.data}`
    } catch {
    }

    const wasBackgroundThrottled = this.contents.getBackgroundThrottling()
    if (wasBackgroundThrottled) this.contents.setBackgroundThrottling(false)

    try {
      if (wasBackgroundThrottled) {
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
      }
      const image = await captureInTurn(this.contents, 'capturePage', SCREENSHOT_TIMEOUT_MS, () => this.contents.capturePage())
      if (image.isEmpty()) throw new Error('The browser surface returned no image.')
      return image.toDataURL()
    } finally {
      if (wasBackgroundThrottled && !this.contents.isDestroyed()) {
        this.contents.setBackgroundThrottling(true)
      }
    }
  }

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

  private async captureScreencastFrame(): Promise<string> {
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
      } else if (paused && !this.contents.isDestroyed()) {
        await this.startScreencast(paused.options, paused.onFrame).catch(() => {})
      } else {
        await this.send('Page.stopScreencast', undefined, SCREENSHOT_TIMEOUT_MS).catch(() => {})
      }
    }
  }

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
    this.pausedScreencast = null
    if (!this.screencastFrame) return
    this.screencastFrame = null
    this.screencastOptions = null
    if (this.contents.isDestroyed()) return
    await this.send('Page.stopScreencast').catch(() => {})
  }

  private forwardScreencastFrame(params: CdpEventParams): void {
    const listener = this.screencastFrame
    if (!listener) return
    const parsed = screencastFrameSchema.safeParse(params)
    if (!parsed.success) return
    void this.send('Page.screencastFrameAck', { sessionId: parsed.data.sessionId }).catch(() => {})
    listener(Buffer.from(parsed.data.data, 'base64'))
  }

  fillLogin(origin: string, account: string, password: string, signup: boolean): Promise<string> {
    return fillForm(async (method, params) => {
      this.refuseWhileInspected(method)
      return loginReply.parse(await withTimeout(this.cdp.sendCommand(method, params), method, CDP_TIMEOUT_MS))
    }, origin, account, password, signup)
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

  private onWindowOpen = ({ url, disposition }: HandlerDetails): WindowOpenHandlerResponse => {
    if (disposition === 'new-window' && this.guestEvents && !this.disposed) {
      return { action: 'allow', overrideBrowserWindowOptions: POPUP_WINDOW_OPTIONS }
    }
    const opensTab = disposition === 'foreground-tab' || disposition === 'background-tab'
    if (opensTab && /^https?:\/\//i.test(url) && this.guestEvents && !this.disposed) {
      this.guestEvents.linkOpened({ url, isBackground: disposition === 'background-tab' })
      return { action: 'deny' }
    }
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
    }
    if (!this.contents.isDestroyed() && this.cdp.isAttached()) this.cdp.detach()
  }

  private onProtocolMessage = (_event: Electron.Event, method: string, params: CdpEventParams, sessionId?: string): void => {
    if (method === 'Page.frameDetached') this.guestEvents?.selectMenuInvalidated()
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

  private onNavigationStart = (_event: ElectronEvent, _url: string, isInPlace: boolean, isMainFrame: boolean): void => {
    this.guestEvents?.selectMenuInvalidated()
    if (isMainFrame && !isInPlace) this.fileChooser.forget()
  }

  private onWillDownload = (_event: ElectronEvent, item: DownloadItem, source: WebContents): void => {
    if (source !== this.contents) return
    const directory = join(tmpdir(), 'solus-browser-downloads')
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
