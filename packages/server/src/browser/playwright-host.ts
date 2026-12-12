import { fillForm, loginReply, type LoginCommand } from './login-form'
import { rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { release } from 'node:os'
import { join } from 'path'
import { z } from 'zod'
import {
  BROWSER_PARTITION_PREFIX,
  BROWSER_RING_LIMIT,
  BROWSER_UNSAVED_PARTITION_PREFIX,
  type BrowserBasicAuthAnswer,
  type BrowserConsoleEntry,
  type BrowserHostKind,
  type BrowserNavigateOp,
  type BrowserNetworkEntry,
  type BrowserSurfaceReport,
} from '@solus/contracts/browser-types'
import { cutText } from '@solus/contracts/text-cut'
import { BrowserBasicAuth, authFrameTreeSchema, playwrightLogsProtocol, type BasicAuthCdpEvent, type BasicAuthCommandParams, type BasicAuthEventParams } from './basic-auth'
import { createLogger } from '../logger'
import { dataDir } from '../platform/paths'
import { BROWSER_GUEST_MARK_SCRIPT } from './guest-mark'
import { browserGuestStyleScript } from './guest-style'
import { chromeIdentity, type ChromeIdentity } from './chrome-identity'
import { chromiumExecutable } from './pinned-chromium'
import {
  BrowserDialogTracker,
  BrowserFileChooserSlot,
  browserDialogType,
  emulationChanges,
  emulationRecord,
  guestMetrics,
  setBrowserHeadlessHost,
  setBrowserProfileHost,
  type AppliedEmulation,
  type BrowserEmulation,
  type BrowserFrameListener,
  type BrowserDialog,
  type BrowserDialogAnswer,
  type BrowserDialogState,
  type BrowserGuestEvents,
  type BrowserHeadlessOpenRequest,
  type BrowserProfileCookie,
  type BrowserScreencastOptions,
  type BrowserSurfaceDriver,
} from './surface-driver'


const log = createLogger('browser', 'playwright-host.ts')

const CDP_TIMEOUT_MS = 10_000
const SCREENSHOT_TIMEOUT_MS = 5_000
const MAX_ENTRY_CHARS = 2000

interface PlaywrightCdpSession {
  send(method: string, params?: CdpCommandParams): Promise<CdpCommandReply>
  on(event: BasicAuthCdpEvent, handler: (params: BasicAuthEventParams) => void): void
  on(event: string, handler: (params: CdpEventParams) => void): void
  off(event: BasicAuthCdpEvent, handler: (params: BasicAuthEventParams) => void): void
  off(event: string, handler: (params: CdpEventParams) => void): void
  detach(): Promise<void>
}

interface PlaywrightPage {
  goto(url: string): Promise<void>
  goBack(): Promise<void>
  goForward(): Promise<void>
  reload(): Promise<void>
  url(): string
  title(): Promise<string>
  close(): Promise<void>
  isClosed(): boolean
  on(event: 'dialog', handler: (dialog: PlaywrightDialog) => void): void
  on(event: 'filechooser', handler: (chooser: PlaywrightFileChooser) => void): void
  on(event: 'download', handler: (download: PlaywrightDownload) => void): void
  on(event: 'popup', handler: (popup: PlaywrightPage) => void): void
  on(event: string, handler: () => void): void
  off(event: 'popup', handler: (popup: PlaywrightPage) => void): void
  off(event: string, handler: () => void): void
}

interface PlaywrightDialog {
  type(): string
  message(): string
  defaultValue(): string
  accept(promptText?: string): Promise<void>
  dismiss(): Promise<void>
}

interface PlaywrightFileChooser {
  isMultiple(): boolean
  setFiles(paths: string[]): Promise<void>
}

interface PlaywrightDownload {
  suggestedFilename(): string
  path(): Promise<string | null>
  delete(): Promise<void>
}

interface PlaywrightContext {
  newPage(): Promise<PlaywrightPage>
  pages(): PlaywrightPage[]
  newCDPSession(page: PlaywrightPage): Promise<PlaywrightCdpSession>
  addCookies(cookies: PlaywrightCookie[]): Promise<void>
  clearCookies(): Promise<void>
  close(): Promise<void>
}

interface PlaywrightCookie {
  name: string
  value: string
  domain: string
  path: string
  expires: number
  httpOnly: boolean
  secure: boolean
  sameSite: 'Strict' | 'Lax' | 'None'
}

interface PlaywrightChromium {
  launchPersistentContext(
    userDataDir: string,
    options: { executablePath?: string; headless: boolean; viewport: null; args: string[]; ignoreDefaultArgs: string[] },
  ): Promise<PlaywrightContext>
}

type CdpCommandParams =
  | LoginCommand
  | BasicAuthCommandParams
  | { width: number; height: number; deviceScaleFactor: number; mobile: boolean; screenWidth: number; screenHeight: number }
  | { enabled: boolean; maxTouchPoints?: number }
  | { userAgent: string }
  | ChromeIdentity
  | { features: { name: string; value: string }[] }
  | { format: 'png'; captureBeyondViewport: boolean }
  | { format: 'jpeg'; quality: number; maxWidth: number; maxHeight: number; everyNthFrame: number }
  | { sessionId: number }
  | { expression: string; returnByValue: boolean; awaitPromise: boolean }
  | { files: string[]; objectId: string }
  | { ignoreCache: boolean }
  | { type: string; x: number; y: number; button?: string; buttons?: number; clickCount?: number; deltaX?: number; deltaY?: number }
  | { type: string; key: string; code: string; windowsVirtualKeyCode: number; nativeVirtualKeyCode: number }
  | { text: string }
  | { source: string }
  | { origin: string; storageTypes: string }

const consoleApiSchema = z.object({
  type: z.string().optional(),
  args: z.array(z.object({
    value: z.union([z.string(), z.number(), z.boolean()]).optional(),
    description: z.string().optional(),
  })).default([]),
})

const networkResponseSchema = z.object({
  response: z.object({ url: z.string().min(1), status: z.number().default(0) }),
})

const networkFailureSchema = z.object({ requestId: z.string().optional(), errorText: z.string().default('Request failed') })

const screenshotResultSchema = z.object({ data: z.string().min(1) })

const browserVersionSchema = z.object({ userAgent: z.string().min(1) })

const screencastFrameSchema = z.object({ data: z.string().min(1), sessionId: z.number() })

const evaluateResultSchema = z.object({
  result: z.object({ value: z.string().optional() }).optional(),
  exceptionDetails: z.object({ text: z.string().optional() }).optional(),
})

const remoteObjectResultSchema = z.object({
  result: z.object({ objectId: z.string().optional(), subtype: z.string().optional() }).optional(),
  exceptionDetails: z.object({ text: z.string().optional() }).optional(),
})

type CdpCommandReply =
  | z.input<typeof authFrameTreeSchema>
  | z.input<typeof screenshotResultSchema>
  | z.input<typeof browserVersionSchema>
  | z.input<typeof evaluateResultSchema>
  | z.input<typeof remoteObjectResultSchema>
  | null

type CdpEventParams =
  | z.input<typeof consoleApiSchema>
  | z.input<typeof networkResponseSchema>
  | z.input<typeof networkFailureSchema>
  | z.input<typeof screencastFrameSchema>

export async function registerPlaywrightBrowserHost(
  executable: () => Promise<string | undefined> = chromiumExecutable,
): Promise<(() => Promise<void>) | null> {
  if (!hasPlaywrightCore()) {
    log.info('browser_playwright_absent', {
      reason: 'playwright-core is not installed on this host; browser pages cannot be hosted here.',
    })
    return null
  }
  let loading: Promise<PlaywrightChromium | null> | null = null
  const chromium: PlaywrightChromium = {
    launchPersistentContext: async (directory, options) => {
      loading ??= loadChromium()
      const loaded = await loading
      if (!loaded) throw new Error('playwright-core is not installed on this host.')
      return loaded.launchPersistentContext(directory, { ...options, executablePath: await executable() })
    },
  }
  const contexts = new Map<string, Promise<PlaywrightContext>>()
  setBrowserHeadlessHost({
    open: (request) => openPlaywrightGuest(chromium, contexts, request),
  })
  setBrowserProfileHost({
    discardTemporary: async partition => {
      if (!partition.startsWith(BROWSER_UNSAVED_PARTITION_PREFIX)) return
      const pending = contexts.get(partition)
      contexts.delete(partition)
      const context = await pending?.catch(() => null)
      await context?.close()
    },
    clearProfile: async (partition) => {
      const directory = profileDirectory(partition)
      const pending = contexts.get(partition)
      const context = pending ? await pending.catch(() => null) : null
      const [page] = context?.pages() ?? []
      if (!context || !page) {
        if (pending) {
          contexts.delete(partition)
          await context?.close().catch(() => {})
        }
        rmSync(directory, { recursive: true, force: true })
        log.info('browser_profile_cleared', { partition })
        return
      }
      await context.clearCookies()
      const cdp = await context.newCDPSession(page)
      try {
        await withTimeout(
          cdp.send('Storage.clearDataForOrigin', { origin: '*', storageTypes: 'all' }),
          'Storage.clearDataForOrigin',
          CDP_TIMEOUT_MS,
        )
      } finally {
        await cdp.detach().catch(() => {})
      }
      log.info('browser_profile_cleared', { partition })
    },
    importCookies: async (partition, cookies) => {
      profileDirectory(partition)
      const context = await contextFor(chromium, contexts, partition)
      const converted = cookies.map(playwrightCookie)
      try {
        await context.addCookies(converted)
        return { imported: converted.length, failed: 0 }
      } catch {
        let imported = 0
        let failed = 0
        for (const cookie of converted) {
          try {
            await context.addCookies([cookie])
            imported += 1
          } catch {
            failed += 1
          }
        }
        return { imported, failed }
      }
    },
  })
  log.info('browser_playwright_registered', {})
  return async () => {
    setBrowserHeadlessHost(null)
    setBrowserProfileHost(null)
    for (const pending of contexts.values()) {
      await pending.then((context) => context.close()).catch(() => {})
    }
    contexts.clear()
  }
}

function profileDirectory(partition: string): string {
  if (!partition.startsWith(BROWSER_PARTITION_PREFIX) || /[\\/]/.test(partition)) {
    throw new Error(`Refusing to touch a profile outside the browser profiles: ${partition}`)
  }
  return join(dataDir(), 'browser-profiles', process.platform === 'win32' ? partition.replaceAll(':', '-') : partition)
}

function playwrightCookie(cookie: BrowserProfileCookie): PlaywrightCookie {
  const sameSite = cookie.sameSite === 'no_restriction'
    ? (cookie.secure ? 'None' : 'Lax')
    : cookie.sameSite === 'strict' ? 'Strict' : 'Lax'
  return {
    name: cookie.name,
    value: cookie.value,
    domain: cookie.domain,
    path: cookie.path,
    expires: cookie.expiresAt ?? -1,
    httpOnly: cookie.httpOnly,
    secure: cookie.secure,
    sameSite,
  }
}

function hasPlaywrightCore(): boolean {
  const specifier = ['playwright', 'core'].join('-')
  try {
    createRequire(import.meta.url).resolve(`${specifier}/package.json`)
    return true
  } catch {
    return false
  }
}

async function loadChromium(): Promise<PlaywrightChromium | null> {
  const specifier = ['playwright', 'core'].join('-')
  try {
    const loaded: { chromium?: PlaywrightChromium } = await import(specifier)
    return loaded.chromium ?? null
  } catch {
    return null
  }
}

function contextFor(
  chromium: PlaywrightChromium,
  contexts: Map<string, Promise<PlaywrightContext>>,
  partition: string,
): Promise<PlaywrightContext> {
  const existing = contexts.get(partition)
  if (existing) return existing
  const directory = partition.startsWith(BROWSER_UNSAVED_PARTITION_PREFIX) ? '' : profileDirectory(partition)
  const opening = chromium.launchPersistentContext(directory, {
    headless: true,
    viewport: null,
    args: [
      '--disable-background-timer-throttling',
      '--disable-renderer-backgrounding',
      '--disable-blink-features=AutomationControlled',
    ],
    ignoreDefaultArgs: ['--enable-automation'],
  }).catch((error) => {
    contexts.delete(partition)
    throw launchFailure(error)
  })
  contexts.set(partition, opening)
  return opening
}

function launchFailure(error: unknown): unknown {
  if (!(error instanceof Error) || !error.message.includes("Executable doesn't exist")) return error
  return new Error('Chromium is not installed on this host. Select Install browser in Settings → Hosts → this host → Environment, then retry.')
}

async function openPlaywrightGuest(
  chromium: PlaywrightChromium,
  contexts: Map<string, Promise<PlaywrightContext>>,
  request: BrowserHeadlessOpenRequest,
): Promise<BrowserSurfaceDriver> {
  const context = await contextFor(chromium, contexts, request.partition)
  const page = await context.newPage()
  const driver = await preparePlaywrightDriver(context, page)

  try {
    await driver.applyEmulation(request.emulation)
  } catch (error) {
    await driver.dispose().catch(() => {})
    throw error
  }

  const report = (): void => {
    if (page.isClosed()) return
    void driver.report().then(request.report).catch(() => {})
  }
  page.on('load', report)
  page.on('framenavigated', report)

  try {
    await driver.navigate({ kind: 'goto', url: request.url })
  } catch {
  }
  if (!driver.basicAuth.challenge) report()

  log.info('browser_playwright_opened', { partition: request.partition })
  return driver
}

async function preparePlaywrightDriver(context: PlaywrightContext, page: PlaywrightPage): Promise<PlaywrightBrowserDriver> {
  const cdp = await context.newCDPSession(page).catch(async (error) => {
    await page.close().catch(() => {})
    throw error
  })
  const driver = new PlaywrightBrowserDriver(context, page, cdp)
  try {
    await driver.enableDomains()
    await driver.readChromeIdentity()
    await driver.installGuestStyle()
  } catch (error) {
    await driver.dispose().catch(() => {})
    throw error
  }
  return driver
}

class PlaywrightBrowserDriver implements BrowserSurfaceDriver {
  readonly kind: Exclude<BrowserHostKind, 'none'> = 'headless'
  private readonly console: BrowserConsoleEntry[] = []
  private readonly network: BrowserNetworkEntry[] = []
  private appliedEmulation: AppliedEmulation | null = null
  private chromeIdentity: ChromeIdentity | null = null
  private screencastFrame: BrowserFrameListener | null = null
  private disposed = false
  private readonly dialogTracker = new BrowserDialogTracker()
  readonly basicAuth = new BrowserBasicAuth((method, params) => this.send(method, params))
  private readonly fileChooser = new BrowserFileChooserSlot()
  private guestEvents: BrowserGuestEvents | null = null
  private mouseButtons = 0

  constructor(
    private readonly context: PlaywrightContext,
    private readonly page: PlaywrightPage,
    private readonly cdp: PlaywrightCdpSession,
  ) {}

  async enableDomains(): Promise<void> {
    this.cdp.on('Runtime.consoleAPICalled', this.onConsoleApi)
    this.cdp.on('Network.responseReceived', this.onResponse)
    this.cdp.on('Network.loadingFailed', this.onFailure)
    this.cdp.on('Fetch.requestPaused', this.basicAuth.requestPaused)
    this.cdp.on('Fetch.authRequired', this.basicAuth.authRequired)
    this.cdp.on('Page.frameStartedNavigating', this.basicAuth.navigationStarted)
    this.cdp.on('Page.screencastFrame', this.onScreencastFrame)
    this.page.on('dialog', this.onDialog)
    this.page.on('filechooser', this.onFileChooser)
    this.page.on('download', this.onDownload)
    this.page.on('popup', this.onPopup)
    this.page.on('domcontentloaded', this.onDocument)
    this.page.on('framenavigated', this.onSelectMenuInvalidated)
    this.page.on('framedetached', this.onSelectMenuInvalidated)
    this.page.on('crash', this.onCrash)
    this.page.on('close', this.onCrash)
    await Promise.all(
      ['Runtime.enable', 'Network.enable', 'Page.enable'].map((method) => this.send(method)),
    )
    if (playwrightLogsProtocol(process.env.DEBUG ?? '')) return
    const tree = await this.ask('Page.getFrameTree', undefined, authFrameTreeSchema)
    if (tree) {
      this.basicAuth.frameId = tree.frameTree.frame.id
      await this.send('Fetch.enable', { patterns: [{ resourceType: 'Document' }], handleAuthRequests: true })
    }
  }

  async installGuestStyle(): Promise<void> {
    try {
      await this.send('Page.addScriptToEvaluateOnNewDocument', {
        source: `${BROWSER_GUEST_MARK_SCRIPT};${browserGuestStyleScript()}`,
      })
    } catch {
    }
  }

  async readChromeIdentity(): Promise<void> {
    const version = await this.ask('Browser.getVersion', undefined, browserVersionSchema).catch(() => null)
    this.chromeIdentity = version
      ? chromeIdentity(version.userAgent, { platform: process.platform, arch: process.arch, release: release() })
      : null
  }

  async applyEmulation(emulation: BrowserEmulation): Promise<void> {
    const { viewport, appearance } = emulation
    const next = emulationRecord(emulation, this.chromeIdentity?.userAgent ?? '')
    const changed = emulationChanges(this.appliedEmulation, next)

    if (changed.metrics) {
      const { width, height } = guestMetrics(emulation, this.kind)
      await this.send('Emulation.setDeviceMetricsOverride', {
        width,
        height,
        deviceScaleFactor: viewport.deviceScaleFactor,
        mobile: viewport.hasTouch,
        screenWidth: width,
        screenHeight: height,
      })
    }
    if (changed.touch) {
      await this.send('Emulation.setTouchEmulationEnabled', viewport.hasTouch
        ? { enabled: true, maxTouchPoints: 5 }
        : { enabled: false })
    }
    if (changed.userAgent && next.userAgent) {
      await this.send('Emulation.setUserAgentOverride', emulation.userAgent || !this.chromeIdentity
        ? { userAgent: next.userAgent }
        : this.chromeIdentity)
    }
    if (changed.appearance) {
      await this.send('Emulation.setEmulatedMedia', {
        features: appearance === 'system' ? [] : [{ name: 'prefers-color-scheme', value: appearance }],
      })
    }
    this.appliedEmulation = next
  }

  async navigate(op: BrowserNavigateOp): Promise<void> {
    if (this.basicAuth.challenge) {
      this.basicAuth.invalidateNavigation()
      await this.send('Page.stopLoading')
    }
    await this.basicAuth.duringNavigation(() => this.navigatePage(op))
  }

  private async navigatePage(op: BrowserNavigateOp): Promise<void> {
    if (op.kind === 'goto') {
      await this.page.goto(op.url)
      return
    }
    if (op.kind === 'reload') {
      if (op.ignoreCache) await this.send('Page.reload', { ignoreCache: true })
      else await this.page.reload()
      return
    }
    if (op.kind === 'back') await this.page.goBack()
    else await this.page.goForward()
  }

  async captureScreenshot(): Promise<string> {
    const shot = await this.ask(
      'Page.captureScreenshot',
      { format: 'png', captureBeyondViewport: false },
      screenshotResultSchema,
      SCREENSHOT_TIMEOUT_MS,
    )
    if (!shot) throw new Error('The browser guest returned no image.')
    return `data:image/png;base64,${shot.data}`
  }

  async startScreencast(options: BrowserScreencastOptions, onFrame: BrowserFrameListener): Promise<void> {
    await this.stopScreencast()
    this.screencastFrame = onFrame
    await this.send('Page.startScreencast', {
      format: 'jpeg',
      quality: options.quality,
      maxWidth: options.maxWidth,
      maxHeight: options.maxHeight,
      everyNthFrame: 1,
    })
  }

  async stopScreencast(): Promise<void> {
    if (!this.screencastFrame) return
    this.screencastFrame = null
    if (this.page.isClosed()) return
    await this.send('Page.stopScreencast').catch(() => {})
  }

  fillLogin(origin: string, account: string, password: string, signup: boolean): Promise<string> {
    return fillForm(async (method, params) => loginReply.parse(await withTimeout(this.cdp.send(method, params), method, CDP_TIMEOUT_MS)), origin, account, password, signup)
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
    for (const type of ['mousePressed', 'mouseReleased'] as const) {
      await this.send('Input.dispatchMouseEvent', {
        type,
        x,
        y,
        button: 'left',
        buttons: type === 'mousePressed' ? 1 : 0,
        clickCount: 1,
      })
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

  answerBasicAuth(answer: BrowserBasicAuthAnswer): Promise<boolean> {
    return this.basicAuth.answer(answer)
  }

  watchGuest(events: BrowserGuestEvents): void {
    this.basicAuth.listener = events.basicAuthChallenge
    if (this.basicAuth.challenge) events.basicAuthChallenge(this.basicAuth.challenge)
    this.guestEvents = events
    this.dialogTracker.listener = events.dialog
    this.fileChooser.listener = events.fileChooser
  }

  answerFileChooser(paths: string[] | null): Promise<boolean> {
    return this.fileChooser.answer(paths)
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
    await this.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x, y, deltaX: 0, deltaY })
  }

  async openDevTools(): Promise<void> {
    throw new Error(
      'DevTools need a desktop Solus app: this page is rendered by a headless browser on the server.',
    )
  }

  consoleEntries(): BrowserConsoleEntry[] {
    return this.console
  }

  networkEntries(): BrowserNetworkEntry[] {
    return this.network
  }

  async report(): Promise<BrowserSurfaceReport> {
    return {
      url: this.page.url(),
      title: await this.page.title().catch(() => ''),
      loadState: 'ready',
      canGoBack: true,
      canGoForward: true,
    }
  }

  async dispose(): Promise<void> {
    if (this.disposed) return
    this.disposed = true
    this.screencastFrame = null
    this.guestEvents = null
    this.dialogTracker.listener = null
    this.fileChooser.listener = null
    this.page.off('framenavigated', this.onSelectMenuInvalidated)
    this.page.off('framedetached', this.onSelectMenuInvalidated)
    this.basicAuth.listener = undefined
    this.basicAuth.frameId = undefined
    await this.basicAuth.cancel()
    this.page.off('crash', this.onCrash)
    this.page.off('close', this.onCrash)
    this.page.off('popup', this.onPopup)
    this.cdp.off('Fetch.requestPaused', this.basicAuth.requestPaused)
    this.cdp.off('Fetch.authRequired', this.basicAuth.authRequired)
    this.cdp.off('Page.frameStartedNavigating', this.basicAuth.navigationStarted)
    this.cdp.off('Runtime.consoleAPICalled', this.onConsoleApi)
    this.cdp.off('Network.responseReceived', this.onResponse)
    this.cdp.off('Network.loadingFailed', this.onFailure)
    this.cdp.off('Page.screencastFrame', this.onScreencastFrame)
    await this.cdp.detach().catch(() => {})
    await this.page.close().catch(() => {})
  }

  private async send(method: string, params?: CdpCommandParams, timeoutMs = CDP_TIMEOUT_MS): Promise<void> {
    await withTimeout(this.cdp.send(method, params), method, timeoutMs)
  }

  private async ask<Schema extends z.ZodType>(
    method: string,
    params: CdpCommandParams | undefined,
    schema: Schema,
    timeoutMs = CDP_TIMEOUT_MS,
  ): Promise<z.output<Schema> | null> {
    const reply = await withTimeout(this.cdp.send(method, params), method, timeoutMs)
    const parsed = schema.safeParse(reply)
    return parsed.success ? parsed.data : null
  }

  private onDialog = (dialog: PlaywrightDialog): void => {
    void this.dialogTracker.opened(
      browserDialogType(dialog.type()),
      dialog.message(),
      (answer) => (answer.accept ? dialog.accept(answer.promptText) : dialog.dismiss()),
      this.screencastFrame ? null : { accept: false },
      dialog.defaultValue(),
    ).catch(() => {})
  }

  private onFileChooser = (chooser: PlaywrightFileChooser): void => {
    this.fileChooser.opened(chooser.isMultiple(), (paths) => chooser.setFiles(paths))
  }

  private onDocument = (): void => {
    this.fileChooser.forget()
  }

  private onPopup = (popup: PlaywrightPage): void => {
    void this.adoptPopup(popup)
  }

  private async adoptPopup(popup: PlaywrightPage): Promise<void> {
    const events = this.guestEvents
    if (!events || this.disposed) {
      await popup.close().catch(() => {})
      return
    }
    try {
      const driver = await preparePlaywrightDriver(this.context, popup)
      events.popup({
        driver,
        follow: (listener) => {
          const report = (): void => {
            if (popup.isClosed()) return
            void driver.report().then(listener.report).catch(() => {})
          }
          popup.on('load', report)
          popup.on('framenavigated', report)
          popup.on('close', listener.closed)
          report()
        },
      })
    } catch (error) {
      log.warn('browser_popup_attach_failed', { message: error instanceof Error ? error.message : String(error) })
    }
  }

  private onCrash = (): void => {
    this.basicAuth.invalidateNavigation()
    this.onSelectMenuInvalidated()
  }

  private onSelectMenuInvalidated = (): void => {
    this.guestEvents?.selectMenuInvalidated()
  }

  private onDownload = (download: PlaywrightDownload): void => {
    void (async () => {
      const path = await download.path()
      if (!path || !this.guestEvents) return
      await this.guestEvents.downloaded({ fileName: download.suggestedFilename(), path })
      await download.delete()
    })().catch((error: Error) => {
      log.warn('browser_download_failed', { message: error.message })
    })
  }

  private onConsoleApi = (params: CdpEventParams): void => {
    const parsed = consoleApiSchema.safeParse(params)
    if (!parsed.success) return
    const text = cutText(
      parsed.data.args
        .map((arg) => (arg.value === undefined ? arg.description ?? '' : String(arg.value)))
        .join(' '),
      MAX_ENTRY_CHARS,
    )
    if (!text) return
    this.push(this.console, { at: Date.now(), level: consoleLevel(parsed.data.type), text })
  }

  private onResponse = (params: CdpEventParams): void => {
    const parsed = networkResponseSchema.safeParse(params)
    if (!parsed.success) return
    this.push(this.network, {
      at: Date.now(),
      method: 'GET',
      url: parsed.data.response.url,
      status: parsed.data.response.status,
    })
  }

  private onFailure = (params: CdpEventParams): void => {
    const parsed = networkFailureSchema.safeParse(params)
    if (parsed.success) this.basicAuth.loadingFailed(parsed.data.requestId)
    this.push(this.network, {
      at: Date.now(),
      method: 'GET',
      url: '',
      status: 0,
      failure: parsed.success ? parsed.data.errorText : 'Request failed',
    })
  }

  private onScreencastFrame = (params: CdpEventParams): void => {
    const listener = this.screencastFrame
    if (!listener) return
    const parsed = screencastFrameSchema.safeParse(params)
    if (!parsed.success) return
    void this.send('Page.screencastFrameAck', { sessionId: parsed.data.sessionId }).catch(() => {})
    listener(Buffer.from(parsed.data.data, 'base64'))
  }

  private push<Entry>(ring: Entry[], entry: Entry): void {
    ring.push(entry)
    if (ring.length > BROWSER_RING_LIMIT) ring.splice(0, ring.length - BROWSER_RING_LIMIT)
  }
}

async function withTimeout<T>(work: Promise<T>, method: string, timeoutMs: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      work,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(
          () => reject(new Error(`The browser guest did not answer ${method} within ${timeoutMs}ms.`)),
          timeoutMs,
        )
      }),
    ])
  } finally {
    clearTimeout(timer)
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
