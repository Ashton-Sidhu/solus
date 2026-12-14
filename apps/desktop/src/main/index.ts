import { loadSummonShortcut, saveSummonShortcut } from './summon-shortcut-file'
import { ServerForwards, serverForwardRequestSchema } from './server-forwards'
import { registerFileDrag } from './file-drag'
import { registerLocalFileCopy } from './local-file-copy'
import { attachContextMenu, contextMenuItemsSchema } from './context-menu'
import { SessionWindows, sessionWindowNameSchema } from './session-windows'
import { openApplicationMenuOnAltTap } from './application-menu'
import { initialWindowBounds } from './window-platform'
import { HtmlFullscreen } from './html-fullscreen'
import { secureStorage } from './secure-storage'
import { desktopPlatform } from './platform/desktop-platform'

import { app, BrowserWindow, clipboard, ipcMain, screen, globalShortcut, Tray, Menu, nativeTheme, safeStorage, session, shell, powerSaveBlocker, protocol, type WebContents } from 'electron'
import { join } from 'path'
import { homedir } from 'os'
import { readFileSync, statSync } from 'fs'
import { importLoginShellEnv, warmCliPath } from '@solus/server/cli-env'
import { createLogger, flushLogs } from '@solus/server/logger'
import type { AppGlobalShortcuts, AppShortcutCombo } from '@solus/contracts/types'
import { isSignedAssetPath } from '@solus/contracts/signed-asset-path'
import { clampZoomFactor } from '@solus/contracts/zoom'
import { comboToAccelerator } from '@solus/workspace-ui/lib/keybindings/match'
import type { BootCore } from '@solus/server/boot-core'
import { systemAlertSchema } from '@solus/contracts/notifications'
import { showDesktopNotification } from '@solus/desktop-main/desktop-notifications'
import type { WindowDeps } from '@solus/server/transport/handlers/window-handlers'
import type { FileDeps } from '@solus/desktop-main/server/handlers/file-handlers'
import { registerBrowserHeadlessHost } from './browser/headless-window'
import { registerBrowserRecordingEncoderHost } from './browser/recording-encoder-window'
import { registerBrowserWebviewHost } from './browser/webview-driver'
import { forwardGuestShortcuts, preserveApplicationReloadShortcut } from './browser/guest-shortcuts'
import { guardBrowserPartition } from './browser/guard-browser-partition'
import { registerPhonePasskeys } from './browser/phone-passkeys'
import type { GuestShortcut, NativeContextMenuItem } from '@solus/contracts/host-api'
import { createShutdownCoordinator } from '@solus/desktop-main/shutdown-coordinator'
import { watchLauncher } from '@solus/desktop-main/launcher-watch'
import { handleLocalVideoRequest } from '@solus/desktop-main/local-video-protocol'
import { MAX_ATTACHMENT_UPLOAD_BYTES } from '@solus/contracts/rpc'
import { shareDialogLogSchema } from '@solus/contracts/sharing'
import { consumeClientAttachmentRead } from '@solus/desktop-main/client-attachment-read'
import { configurePlatformServices } from '@solus/server/platform/services'
import { registerAccountIpc } from '@solus/desktop-main/account/ipc'
import type { AccountSession } from '@solus/desktop-main/account/account-session'
import { presentAccountToLocalHost } from '@solus/desktop-main/account/local-host-client'
import { LocalOwnerToken } from '@solus/desktop-main/local-owner-token'
import { desktopServerPort } from '@solus/desktop-main/server-port'
import { readLocalHostEnabled, writeLocalHostEnabled } from '@solus/desktop-main/local-host-setting'
import { ensureScreenCaptureAccess, handlePermissionRequests } from '@solus/desktop-main/mac-permissions'
import { markStartup, traceRendererMarks } from '@solus/desktop-main/startup-trace'
import { z } from 'zod'
import { remoteEditorFileUrl } from '@solus/contracts/local-editor-links'
import { outsideAppLinkUrl } from './outside-app-links'
import { hostAddressOf, type AppWindowWorkspaceRequest } from '@solus/contracts/app-shortcuts'
import { browserWebUrl } from '@solus/contracts/browser-library'
import { parseAppLinkAction, type AppLinkAction } from '@solus/contracts/app-shortcut-links'
import { appLinkActionIn, appWindowRequestFor, queueAppLink } from '@solus/desktop-main/app-shortcuts/app-links'
import { openAppShortcutRecords } from '@solus/desktop-main/app-shortcuts/app-shortcut-records'
import { createAppWindowsRuntime, SOLUS_LOGIN_ARGUMENT } from '@solus/desktop-main/app-shortcuts/app-desktop-electron'
import { startedByOwnLoginItem } from '@solus/desktop-main/app-shortcuts/app-desktop'


markStartup('main.evaluated')

const isHeadless = process.argv.includes('--headless')
const skipOnboarding = process.argv.includes('--skip-onboarding') || process.env.SOLUS_SKIP_ONBOARDING === '1'
const isDevMode = Boolean(process.env.ELECTRON_RENDERER_URL)
const isTestMode = process.env.SOLUS_TEST_MODE === '1'

desktopPlatform.prepare(app)
if (desktopPlatform.singleInstance && !isHeadless && !isTestMode) {
  if (!app.requestSingleInstanceLock()) app.exit(0)
  app.on('second-instance', (_event, launchArguments) => {
    const appLink = appLinkActionIn(launchArguments)
    if (appLink) {
      openAppLink(appLink)
      return
    }
    hiddenUntilTrayShow = false
    if (app.isReady()) showMainWindow()
    else app.once('ready', () => showMainWindow())
  })
}

const log = createLogger('main', 'index.ts')
const bootStartedAt = Date.now()

const localHostSettingPath = join(app.getPath('userData'), 'local-host.json')
const isLocalHostEnabled = isHeadless || readLocalHostEnabled(localHostSettingPath)

const loginShellEnv = isTestMode || !isLocalHostEnabled
  ? Promise.resolve()
  : importLoginShellEnv()
    .then((names) => { if (names.length > 0) log.info('login_shell_env_imported', { names }) })
    .catch((err) => log.warn('login_shell_env_import_failed', { error: err instanceof Error ? err.message : String(err) }))

configurePlatformServices({
  appInfo: {
    appPath: app.getAppPath(),
    isPackaged: app.isPackaged,
    logsPath: app.getPath('logs'),
    userDataPath: app.getPath('userData'),
    version: app.getVersion(),
  },
  openExternal: (url) => shell.openExternal(url),
  trashItem: (path) => shell.trashItem(path),
  safeStorage: secureStorage(safeStorage),
})


protocol.registerSchemesAsPrivileged([
  { scheme: 'solus-local-video', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } },
])

let forceQuit = false

let mainWindow: BrowserWindow | null = null
let mainWindowHtmlFullscreen = new HtmlFullscreen()
const windowBackgroundColor = () => nativeTheme.shouldUseDarkColors ? '#21201d' : '#fbfaf6'
const sessionWindows = new SessionWindows({
  windowOptions: { ...desktopPlatform.windowOptions, icon: join(app.getAppPath(), 'resources/icon.png') },
  backgroundColor: windowBackgroundColor,
  bringToFront: (window) => desktopPlatform.bringToFront(app, window),
})
let powerSaveBlockerId: number | null = null


function syncPowerSaveBlocker(): void {
  if (isHeadless || isTestMode || !core) return
  const shouldBlock = core.sessionRuntime.statuses.hasActiveWork()
  const isBlocking = powerSaveBlockerId !== null && powerSaveBlocker.isStarted(powerSaveBlockerId)
  if (shouldBlock === isBlocking) return
  if (shouldBlock) {
    powerSaveBlockerId = powerSaveBlocker.start('prevent-app-suspension')
    log.info('power_save_blocker_started', { blockerId: powerSaveBlockerId })
  } else if (powerSaveBlockerId !== null) {
    powerSaveBlocker.stop(powerSaveBlockerId)
    log.info('power_save_blocker_stopped', { blockerId: powerSaveBlockerId })
    powerSaveBlockerId = null
  }
}

let tray: Tray | null = null
let readyUpdateVersion: string | null = null
let screenshotCounter = 0
let pasteCounter = 0
let core: BootCore | null = null


let resolveBoot!: (core: BootCore | null) => void
let rejectBoot!: (error: Error) => void
const bootPromise = new Promise<BootCore | null>((resolve, reject) => {
  resolveBoot = resolve
  rejectBoot = reject
})

let quoteContextTabId: string | null = null

let contextMenuItems: NativeContextMenuItem[] = []
let guestShortcuts: GuestShortcut[] = []
let hiddenUntilTrayShow = false
let startedByAppShortcut = false
const waitingBrowserUrls: string[] = []
let browserLinksReady = false
const pendingAppLinks: AppLinkAction[] = []
let backgroundWorkTimer: ReturnType<typeof setTimeout> | null = null

let analytics: Promise<typeof import('@solus/server/analytics')> | null = null

function captureQuitEvent(uptimeMs: number): void {
  analytics ??= import('@solus/server/analytics')
  void analytics
    .then((m) => m.captureServerEvent('app_quit', { uptime_ms: uptimeMs }))
    .catch((err: Error) => log.warn('analytics_load_failed', { error: err.message }))
}

const shutdownCoordinator = createShutdownCoordinator({
  shutdown: async () => {
    forceQuit = true
    const flushAnalytics = analytics?.then((m) => m.shutdownAnalytics()) ?? Promise.resolve()
    const stopOtel = core ? import('@solus/server/otel').then((m) => m.shutdownOtel()) : undefined
    await Promise.all([core?.shutdown(), flushAnalytics, stopOtel])
  },
  quit: () => app.quit(),
  forceQuit: () => app.exit(0),
  onError: (error) => log.error('shutdown_failed', { error: error instanceof Error ? error.message : String(error) }),
})



if (isDevMode) {
  watchLauncher({
    launcherPid: process.ppid,
    readParentPid: () => process.ppid,
    onLauncherGone: () => {
      log.info('dev_launcher_gone')
      app.quit()
    },
  })
}

const LOCAL_CONNECTION_CHANNEL = 'solus:local-connection'




const DEFAULT_APP_SHORTCUTS: AppGlobalShortcuts = {
  toggle: desktopPlatform.keys.summonCombo,
}

let currentAppShortcuts: AppGlobalShortcuts = DEFAULT_APP_SHORTCUTS

function loadAppShortcuts(): AppGlobalShortcuts {
  return loadSummonShortcut(app.getPath('userData'), DEFAULT_APP_SHORTCUTS)
}

function saveAppShortcuts(shortcuts: AppGlobalShortcuts): void {
  try {
    saveSummonShortcut(app.getPath('userData'), shortcuts)
  } catch (err: any) {
    log.warn('app_shortcuts_persist_failed', { error: String(err?.message ?? err) })
  }
}

interface AppliedAppGlobalShortcuts {
  failed: string[]
}

function applyAppGlobalShortcuts(shortcuts: AppGlobalShortcuts): AppliedAppGlobalShortcuts {
  const prevAccels = [comboToAccelerator(currentAppShortcuts.toggle, desktopPlatform.keys)]
  for (const accel of prevAccels) {
    if (accel && globalShortcut.isRegistered(accel)) globalShortcut.unregister(accel)
  }

  const failed: string[] = []
  const bindings: Array<[AppShortcutCombo, (accel: string) => void]> = [
    [shortcuts.toggle, () => toggleMainWindow()],
  ]
  for (const [combo, handler] of bindings) {
    const accel = comboToAccelerator(combo, desktopPlatform.keys)
    if (!accel) { failed.push(combo.code); continue }
    try {
      const ok = globalShortcut.register(accel, () => handler(accel))
      if (!ok) {
        log.warn('global_shortcut_registration_failed', { accelerator: accel })
        failed.push(accel)
      }
    } catch (err: any) {
      log.warn('global_shortcut_registration_threw', { accelerator: accel, error: String(err?.message ?? err) })
      failed.push(accel)
    }
  }

  currentAppShortcuts = shortcuts
  return { failed }
}


function isLive(win: BrowserWindow | null): win is BrowserWindow {
  return !!win && !win.isDestroyed()
}

function sendNativeEvent(channel: string, ...payload: unknown[]): void {
  if (isLive(mainWindow)) mainWindow.webContents.send(channel, ...payload)
}

function buildTrayMenu(restartToUpdate: () => void): Menu {
  const template: Electron.MenuItemConstructorOptions[] = [
    { label: 'Show Solus', click: () => showMainWindow({ fromTrayShow: true }) },
  ]
  if (isDevMode) {
    template.push({ label: 'Hide Solus Until Shown', click: hideUntilTrayShow })
  }
  if (readyUpdateVersion) {
    template.push({ type: 'separator' })
    template.push({ label: `Restart to update Solus ${readyUpdateVersion}`, click: restartToUpdate })
  }
  template.push({ label: 'Quit', click: () => { app.quit() } })
  return Menu.buildFromTemplate(template)
}

function createTray(menu: Menu): Tray {
  const created = new Tray(desktopPlatform.trayIcon(app.getAppPath()))
  if (desktopPlatform.trayShowsOnClick) created.on('click', () => showMainWindow({ fromTrayShow: true }))
  created.setToolTip('Solus')
  created.setContextMenu(menu)
  return created
}

let needsYouCount = 0

function setNeedsYouBadge(count: number): void {
  needsYouCount = count
  const appCounts = desktopPlatform.appBadgesOnOwnWindow ? 0 : appRuntime?.desktop.badgeTotal() ?? 0
  desktopPlatform.setBadge(app, workspaceWindow(), count + appCounts)
}

function workspaceWindow(): BrowserWindow | null {
  return isLive(mainWindow) ? mainWindow : null
}

function isAppVisible(): boolean {
  return (isLive(mainWindow) && mainWindow.isVisible()) || sessionWindows.isAnyVisible
}

function focusMainWindow(): void {
  if (!isLive(mainWindow)) return
  desktopPlatform.bringToFront(app, mainWindow)
  mainWindow.focus()
  mainWindow.webContents.focus()
  sendNativeEvent('solus:window-shown')
}


function loadRenderer(win: BrowserWindow, search = new URLSearchParams()): void {
  if (skipOnboarding) search.set('skip-onboarding', '')
  if (process.env.ELECTRON_RENDERER_URL) {
    const url = new URL(process.env.ELECTRON_RENDERER_URL)
    for (const [name, value] of search) url.searchParams.set(name, value)
    win.loadURL(url.toString())
  } else {
    win.loadFile(join(__dirname, '../renderer/index.html'), { search: search.toString() })
  }
}

function createMainWindow(): BrowserWindow {
  const windowOptions: Electron.BrowserWindowConstructorOptions = {
    ...initialWindowBounds(screen),
    minWidth: 640,
    minHeight: 480,
    backgroundColor: windowBackgroundColor(),
    show: false,
    icon: join(app.getAppPath(), 'resources/icon.png'),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      webviewTag: true,
      disableHtmlFullscreenWindowResize: true,
    },
    ...desktopPlatform.windowOptions,
  }
  mainWindow = new BrowserWindow(windowOptions)
  const mainContents = mainWindow.webContents
  mainContents.on('did-start-loading', () => { browserLinksReady = false })
  mainContents.once('dom-ready', () => markStartup('renderer.domReady'))
  mainContents.once('did-finish-load', () => markStartup('renderer.didFinishLoad'))
  mainContents.on('render-process-gone', (_event, details) => {
    log.error('renderer_process_gone', { reason: details.reason, exitCode: details.exitCode })
  })
  mainContents.on('input-event', (_event, input) => {
    if (input.type === 'gestureScrollBegin') sendNativeEvent('solus:trackpad-scroll', 'begin')
    else if (input.type === 'gestureScrollEnd') sendNativeEvent('solus:trackpad-scroll', 'end')
  })
  mainWindow.on('unresponsive', () => log.warn('renderer_unresponsive'))
  mainWindow.on('responsive', () => log.info('renderer_responsive'))

  const reloadMain = (): void => {
    if (mainContents.isDestroyed()) return
    log.info('application_reload_shortcut')
    mainContents.reload()
  }

  preserveApplicationReloadShortcut(mainContents, reloadMain)

  mainContents.on('will-navigate', (event) => {
    if (event.url.startsWith(new URL(mainContents.getURL()).origin)) return
    event.preventDefault()
    if (/^https?:\/\//i.test(event.url)) void shell.openExternal(event.url)
  })

  mainContents.on('will-attach-webview', (_event, webPreferences, params) => {
    guardBrowserPartition(params.partition)
    delete webPreferences.preload
    webPreferences.nodeIntegration = false
    webPreferences.contextIsolation = true
    webPreferences.disableHtmlFullscreenWindowResize = true
  })
  registerPhonePasskeys(mainContents)
  mainContents.on('did-attach-webview', (_event, browserContents) => {
    preserveApplicationReloadShortcut(browserContents, () => browserContents.reload())
    forwardGuestShortcuts(browserContents, () => guestShortcuts, (shortcut) => {
      sendNativeEvent('solus:guest-shortcut', shortcut)
    })
  })

  if (desktopPlatform.opensApplicationMenuWithAlt) openApplicationMenuOnAltTap(mainWindow)

  mainWindow.on('close', (e) => {
    if (!forceQuit) {
      e.preventDefault()
      mainWindow?.hide()
    }
  })
  mainWindow.on('hide', () => {
    sendNativeEvent('solus:window-hidden')
  })
  const htmlFullscreen = new HtmlFullscreen()
  mainWindowHtmlFullscreen = htmlFullscreen
  mainWindow.on('leave-full-screen', () => htmlFullscreen.windowLeftFullScreen())

  const takeContextMenuItems = () => {
    const items = contextMenuItems
    contextMenuItems = []
    return items
  }
  attachContextMenu(mainWindow, () => quoteContextTabId, takeContextMenuItems)
  sessionWindows.attach(mainWindow, (sessionWindow) => {
    preserveApplicationReloadShortcut(sessionWindow.webContents, reloadMain)
    attachContextMenu(sessionWindow, () => quoteContextTabId, takeContextMenuItems, mainContents)
  })

  mainWindow.once('ready-to-show', () => {
    if (!isTestMode && process.env.ELECTRON_RENDERER_URL) {
      mainWindow?.webContents.openDevTools({ mode: 'detach' })
    }
  })

  loadRenderer(mainWindow)
  armBootShellDeadline()
  return mainWindow
}

const BOOT_SHELL_DEADLINE_MS = 2_000
let bootShellDeadline: ReturnType<typeof setTimeout> | null = null

function armBootShellDeadline(): void {
  if (isTestMode || startedByAppShortcut) return
  clearBootShellDeadline()
  bootShellDeadline = setTimeout(() => {
    bootShellDeadline = null
    if (!isLive(mainWindow) || mainWindow.isVisible()) return
    log.info('boot_shell_deadline_reached', { deadlineMs: BOOT_SHELL_DEADLINE_MS })
    markStartup('window.shownOnDeadline')
    mainWindow.show()
    focusMainWindow()
  }, BOOT_SHELL_DEADLINE_MS)
  bootShellDeadline.unref?.()
}

function clearBootShellDeadline(): void {
  if (!bootShellDeadline) return
  clearTimeout(bootShellDeadline)
  bootShellDeadline = null
}

function showMainWindow(options: { fromTrayShow?: boolean } = {}): void {
  if (isTestMode) return
  if (hiddenUntilTrayShow && !options.fromTrayShow) return
  if (options.fromTrayShow) hiddenUntilTrayShow = false
  startedByAppShortcut = false
  if (!isLive(mainWindow)) {
    createMainWindow()
    return
  }
  if (mainWindow.isMinimized()) mainWindow.restore()
  mainWindow.show()
  focusMainWindow()
}

function hideMainWindow(): void {
  if (!isLive(mainWindow)) return
  mainWindow.hide()
  desktopPlatform.hideApp(app)
}

function toggleMainWindow(): void {
  if (hiddenUntilTrayShow || isTestMode) return
  if (!isLive(mainWindow)) {
    createMainWindow()
    return
  }
  const shouldHide =
    mainWindow.isVisible() && (mainWindow.isFocused() || mainWindow.webContents.isFocused())
  if (shouldHide) hideMainWindow()
  else showMainWindow()
}

function hideAppWindow(): void {
  mainWindow?.hide()
  desktopPlatform.hideApp(app)
}

function hideUntilTrayShow(): void {
  hiddenUntilTrayShow = desktopPlatform.holdsHiddenUntilTrayShow
  hideMainWindow()
}

function showAndFocusWindow(window: BrowserWindow): void {
  if (isTestMode) return
  if (isLive(window) && sessionWindows.has(window)) {
    sessionWindows.reveal(window)
    return
  }
  if (!isLive(mainWindow)) return
  if (mainWindow.isMinimized()) mainWindow.restore()
  mainWindow.show()
  focusMainWindow()
}


interface LocalHostRuntimeModules {
  getHostId: typeof import('@solus/server/admission/auth').getHostId
  issueSessionToken: typeof import('@solus/server/admission/auth').issueSessionToken
  refreshSessionToken: typeof import('@solus/server/admission/auth').refreshSessionToken
  verifySessionToken: typeof import('@solus/server/admission/auth').verifySessionToken
  localDeviceLabel: string
  closeDb: typeof import('@solus/server/db').closeDb
  closeDatabase: typeof import('@solus/server/db/database').closeDatabase
  destroyAllFinders: typeof import('@solus/server/files/file-finder').destroyAllFinders
}

let localHostModules: LocalHostRuntimeModules | null = null
let localOwnerToken: LocalOwnerToken | null = null

function getLocalSessionToken(): string {
  const modules = localHostModules
  if (!modules) throw new Error('Local host auth modules are not loaded.')
  localOwnerToken ??= new LocalOwnerToken({
    file: join(app.getPath('userData'), 'local-session-token.bin'),
    legacyFile: join(app.getPath('userData'), 'local-session-token.json'),
    cipher: safeStorage,
    issue: () => modules.issueSessionToken(modules.localDeviceLabel).token,
    issuedAt: (token) => {
      const session = modules.verifySessionToken(token)
      return session?.deviceLabel === modules.localDeviceLabel ? session.lastSeenAt : null
    },
    refresh: modules.refreshSessionToken,
    now: () => Date.now(),
  })
  return localOwnerToken.current()
}


let accountSession: AccountSession | null = null
if (!isHeadless) {
  accountSession = registerAccountIpc(sendNativeEvent)
  app.on('browser-window-focus', () => void accountSession?.verify('focus'))
}

ipcMain.handle(LOCAL_CONNECTION_CHANNEL, async () => {
  const booted = await bootPromise
  if (!booted || !localHostModules) return null
  return {
    port: booted.booted.port,
    token: getLocalSessionToken(),
    hostId: localHostModules.getHostId(),
  }
})


ipcMain.handle('solus:set-local-host-enabled', (_event, rawEnabled) => {
  const enabled = z.boolean().parse(rawEnabled)
  if (enabled === isLocalHostEnabled) return
  writeLocalHostEnabled(localHostSettingPath, enabled)
  log.info('local_host_setting_changed', { enabled })
  app.relaunch()
  app.quit()
})

const externalUrlSchema = z.string()
const serverForwards = new ServerForwards()
ipcMain.handle('solus:server-forward-start', (_event, request) => serverForwards.start(serverForwardRequestSchema.parse(request)))
ipcMain.handle('solus:server-forward-stop', (_event, forwardId) => serverForwards.stop(z.string().uuid().parse(forwardId)))
ipcMain.handle('solus:server-forward-list', () => serverForwards.list())
app.on('will-quit', () => serverForwards.close())
const attachmentReadSchema = z.tuple([z.string(), z.string()])

ipcMain.handle('solus:download-host-asset', (event, input) => {
  const parsed = externalUrlSchema.safeParse(input)
  const url = parsed.success ? URL.parse(parsed.data) : null
  if (!url || !/^https?:$/.test(url.protocol) || url.username || url.password ||
      url.search || url.hash || !isSignedAssetPath(url.pathname)) return false
  event.sender.downloadURL(url.href)
  return true
})

ipcMain.handle('solus:open-external', async (_event, input, options?: { hideAppAfterOpen?: boolean }) => {
  const parsedUrl = externalUrlSchema.safeParse(input)
  if (!parsedUrl.success) return false
  const target = /^https?:\/\//i.test(parsedUrl.data) ? parsedUrl.data : remoteEditorFileUrl(parsedUrl.data) ?? outsideAppLinkUrl(parsedUrl.data)
  if (!target) return false
  try {
    await shell.openExternal(target)
    if (options?.hideAppAfterOpen) hideAppWindow()
    return true
  } catch {
    return false
  }
})

function isMainRenderer(sender: WebContents): boolean {
  return isLive(mainWindow) && sender === mainWindow.webContents
}

ipcMain.handle('solus:set-needs-you-badge', (event, input) => {
  const count = z.number().int().min(0).safeParse(input)
  if (count.success && isMainRenderer(event.sender)) setNeedsYouBadge(count.data)
})

ipcMain.handle('solus:show-system-alert', (event, input) => {
  const alert = systemAlertSchema.safeParse(input)
  if (!alert.success || !isMainRenderer(event.sender)) return false
  const { sourceId, eventId } = alert.data
  return showDesktopNotification(alert.data, () => {
    showMainWindow({ fromTrayShow: true })
    sendNativeEvent('solus:system-alert-clicked', { sourceId, eventId })
  })
})

ipcMain.on('solus:log-share-dialog', (_event, row) => {
  const parsed = shareDialogLogSchema.safeParse(row)
  if (!parsed.success) return
  log.info(parsed.data.event, parsed.data)
})

const isWorkspaceMainFrame: Parameters<typeof registerFileDrag>[0] = (event) =>
  isLive(mainWindow) && mainWindow.webContents === event.sender && event.senderFrame === event.sender.mainFrame
registerFileDrag(isWorkspaceMainFrame, () => sessionWindows.focused?.webContents ?? null)
registerLocalFileCopy(isWorkspaceMainFrame)

ipcMain.handle('solus:write-clipboard-text', (event, rawText) => {
  const text = z.string().safeParse(rawText)
  if (!isWorkspaceMainFrame(event) || !text.success) return false
  clipboard.writeText(text.data)
  return true
})

ipcMain.handle('solus:allow-session-window', (event, rawName) => {
  const name = sessionWindowNameSchema.safeParse(rawName)
  if (!isWorkspaceMainFrame(event) || !name.success) return false
  sessionWindows.allow(name.data)
  return true
})

ipcMain.handle('solus:reveal-session-window', (event, rawName) => {
  const name = sessionWindowNameSchema.nullable().safeParse(rawName)
  if (!isWorkspaceMainFrame(event) || !name.success) return
  const window = name.data === null ? mainWindow : sessionWindows.named(name.data)
  if (window) showAndFocusWindow(window)
})

ipcMain.handle('solus:read-attachment-bytes', async (_event, rawPath, rawMime) => {
  const request = attachmentReadSchema.safeParse([rawPath, rawMime])
  if (!request.success) throw new Error('Invalid attachment read request.')
  const [path, mime] = request.data
  if (!/^[a-z0-9][a-z0-9!#$&^_.+/-]{0,126}$/i.test(mime)) {
    throw new Error('Invalid attachment MIME type.')
  }
  const allowedPath = consumeClientAttachmentRead(path)
  if (!allowedPath) throw new Error('The attachment was not selected in the file dialog.')
  const file = statSync(allowedPath)
  if (!file.isFile()) throw new Error('Only files can be attached.')
  if (file.size > MAX_ATTACHMENT_UPLOAD_BYTES) {
    throw new Error('Attachment exceeds the 10 MB limit.')
  }
  const buffer = readFileSync(allowedPath)
  return {
    dataUrl: `data:${mime};base64,${buffer.toString('base64')}`,
    size: buffer.length,
  }
})

const BACKGROUND_WORK_AFTER_MOUNT_MS = 750
const BACKGROUND_WORK_DEADLINE_MS = 10_000

function scheduleBackgroundWork(delayMs: number): void {
  if (backgroundWorkTimer) clearTimeout(backgroundWorkTimer)
  backgroundWorkTimer = setTimeout(() => {
    backgroundWorkTimer = null
    core?.startBackgroundWork()
  }, delayMs)
  backgroundWorkTimer.unref?.()
}

ipcMain.on('solus:renderer-mounted', () => {
  markStartup('renderer.mounted')
  scheduleBackgroundWork(BACKGROUND_WORK_AFTER_MOUNT_MS)
})

ipcMain.on('solus:renderer-ready', (event) => {
  if (!isLive(mainWindow) || mainWindow.webContents !== event.sender) return
  markStartup('renderer.ready')
  browserLinksReady = true
  for (const url of waitingBrowserUrls.splice(0)) sendNativeEvent('solus:workspace-request', { kind: 'browser', url })
  traceRendererMarks(mainWindow.webContents)
  clearBootShellDeadline()
  if (!isTestMode && !startedByAppShortcut && !mainWindow.isVisible()) {
    mainWindow.show()
    focusMainWindow()
  }
})

ipcMain.on('solus:html-fullscreen', (event, rawFullscreen) => {
  if (!isLive(mainWindow) || mainWindow.webContents !== event.sender) return
  const fullscreen = z.boolean().safeParse(rawFullscreen)
  if (!fullscreen.success) return
  const next = mainWindowHtmlFullscreen.request(fullscreen.data, mainWindow.isFullScreen())
  if (next !== null) mainWindow.setFullScreen(next)
})

ipcMain.on('solus:set-quote-context', (_event, tabId: string | null) => {
  quoteContextTabId = tabId || null
})

ipcMain.on('solus:set-context-menu-items', (event, rawItems) => {
  if (!isLive(mainWindow) || mainWindow.webContents !== event.sender) return
  const items = contextMenuItemsSchema.safeParse(rawItems)
  contextMenuItems = items.success ? items.data : []
})

const guestShortcutsSchema = z.array(z.object({
  code: z.string(),
  alt: z.boolean(),
  shift: z.boolean(),
  meta: z.boolean(),
  ctrl: z.boolean(),
}))

ipcMain.on('solus:set-guest-shortcuts', (_event, rawShortcuts) => {
  const shortcuts = guestShortcutsSchema.safeParse(rawShortcuts)
  if (shortcuts.success) guestShortcuts = shortcuts.data
})

ipcMain.on('solus:set-zoom-factor', (event, rawFactor) => {
  const factor = z.number().safeParse(rawFactor)
  if (!factor.success) return
  const zoomFactor = clampZoomFactor(factor.data)
  event.sender.setZoomFactor(zoomFactor)
  if (isLive(mainWindow) && mainWindow.webContents === event.sender) sessionWindows.setZoomFactor(zoomFactor)
})


const appShortcutRecords = openAppShortcutRecords(app.getPath('userData'))
const solusInstall = {
  isPackaged: app.isPackaged,
  executablePath: process.execPath,
  launchArguments: app.isPackaged ? [] : [app.getAppPath()],
  filesDirectory: join(app.getPath('userData'), 'app-shortcuts'),
  homeDirectory: homedir(),
  appDataDirectory: app.getPath('appData'),
  env: process.env,
}
const appLaunchers = desktopPlatform.appLaunchers(solusInstall)
const appRuntime = isHeadless ? null : createAppWindowsRuntime({
  records: appShortcutRecords,
  launchers: appLaunchers,
  install: solusInstall,
  platform: desktopPlatform,
  preloadPath: join(__dirname, '../preload/index.js'),
  loadRenderer,
  bringToFront: (window) => desktopPlatform.bringToFront(app, window),
  isQuitting: () => forceQuit,
  solusTrayIcon: () => desktopPlatform.trayIcon(app.getAppPath()),
  badgesChanged: () => setNeedsYouBadge(needsYouCount),
})
const appWindows = appRuntime?.windows ?? null
if (appWindows && startedByOwnLoginItem({
  os: desktopPlatform.id,
  argv: process.argv,
  loginArgument: SOLUS_LOGIN_ARGUMENT,
  wasOpenedAtLogin: process.platform === 'darwin' && app.getLoginItemSettings().wasOpenedAtLogin,
  loginItemForApps: appShortcutRecords.loginItemForApps,
})) startedByAppShortcut = true

function openAppLink(action: AppLinkAction): void {
  if (!appWindows) return
  if (!app.isReady()) {
    if (!queueAppLink(pendingAppLinks, action)) log.info('app_link_dropped', { appId: action.target.appId })
    return
  }
  log.info('app_link_opened', { kind: action.kind, appId: action.target.appId, host: action.target.host })
  appWindows.open(appWindowRequestFor(action, appShortcutRecords))
}

const launchAppLink = appLinkActionIn(process.argv.slice(1))
if (launchAppLink && !isHeadless) {
  startedByAppShortcut = true
  queueAppLink(pendingAppLinks, launchAppLink)
}

app.on('open-url', (event, url) => {
  const address = browserWebUrl(url)
  if (address && !isHeadless) {
    event.preventDefault()
    if (isLive(mainWindow)) showMainWindow({ fromTrayShow: true })
    if (browserLinksReady && isLive(mainWindow)) sendNativeEvent('solus:workspace-request', { kind: 'browser', url: address })
    else if (waitingBrowserUrls.length < 16) waitingBrowserUrls.push(address)
    return
  }
  const action = parseAppLinkAction(url)
  if (!action) return
  event.preventDefault()
  if (!app.isReady()) startedByAppShortcut = true
  openAppLink(action)
})

const workspaceRequestSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('add-host'), address: z.string().nullable() }),
  z.object({ kind: z.literal('account') }),
])
ipcMain.on('solus:app-window-workspace-request', (_event, rawRequest) => {
  const parsed = workspaceRequestSchema.safeParse(rawRequest)
  if (!parsed.success) return
  const request: AppWindowWorkspaceRequest = parsed.data.kind === 'add-host'
    ? { kind: 'add-host', address: parsed.data.address === null ? null : hostAddressOf(parsed.data.address) }
    : { kind: 'account' }
  showMainWindow({ fromTrayShow: true })
  sendNativeEvent('solus:workspace-request', request)
})

function loadLocalHostGraph() {
  return Promise.all([
    import('@solus/server/boot-core'),
    import('@solus/desktop-main/transcription'),
    import('@solus/desktop-main/server/handlers/file-handlers'),
    import('@solus/server/host/policy/mdm-policy'),
    import('@solus/server/admission/auth'),
    import('@solus/server/db'),
    import('@solus/server/db/database'),
    import('@solus/server/transport/server'),
    import('@solus/server/files/file-finder'),
  ])
}

async function bootLocalHost(
  windowDeps: WindowDeps | undefined,
  fileDeps: FileDeps | undefined,
  graphPromise: ReturnType<typeof loadLocalHostGraph> = loadLocalHostGraph(),
): Promise<boolean> {
  const serverGraphLoadStartedAt = performance.now()
  const [
    { bootCore },
    { prepareTranscriptionModel, transcribeAudio },
    { registerFileHandlers },
    { loadMachinePolicy },
    authModule,
    dbModule,
    databaseModule,
    serverModule,
    finderModule,
  ] = await graphPromise
  localHostModules = {
    getHostId: authModule.getHostId,
    issueSessionToken: authModule.issueSessionToken,
    refreshSessionToken: authModule.refreshSessionToken,
    verifySessionToken: authModule.verifySessionToken,
    localDeviceLabel: serverModule.LOCAL_DEVICE_LABEL,
    closeDb: dbModule.closeDb,
    closeDatabase: databaseModule.closeDatabase,
    destroyAllFinders: finderModule.destroyAllFinders,
  }
  log.info('server_graph_loaded', { elapsedMs: Math.round(performance.now() - serverGraphLoadStartedAt) })

  let bootedCore: BootCore
  try {
    await loadMachinePolicy()
    bootedCore = await bootCore({
      windowDeps,
      registerHostHandlers: fileDeps
        ? (server, { forwardedHosts }) => registerFileHandlers(server, { ...fileDeps, forwardedHosts })
        : undefined,
      requireAuth: process.env.SOLUS_REQUIRE_AUTH === '1',
      port: desktopServerPort(),
      staticDir: join(__dirname, '../client'),
      transcribeAudio,
      deferBackgroundWork: !isHeadless,
    })
  } catch (err) {
    rejectBoot(err instanceof Error ? err : new Error(String(err)))
    log.error('core_boot_failed', { error: err instanceof Error ? err.message : String(err) })
    return false
  }
  core = bootedCore
  if (accountSession) presentAccountToLocalHost(accountSession, bootedCore.booted.localClient)
  markStartup('core.booted')
  resolveBoot(bootedCore)
  if (!isHeadless) scheduleBackgroundWork(BACKGROUND_WORK_DEADLINE_MS)
  bootedCore.sessionRuntime.on('active-work-changed', syncPowerSaveBlocker)
  syncPowerSaveBlocker()
  if (!isTestMode) void prepareTranscriptionModel()
  return true
}

function registerLinkScheme(): void {
  if (isHeadless || isTestMode) return
  void desktopPlatform.registerLinkScheme(app, solusInstall)
    .catch((err) => log.warn('link_scheme_register_failed', { error: err instanceof Error ? err.message : String(err) }))
}

function handleSessionRequests(): void {
  handlePermissionRequests(appRuntime?.permissionRequest ?? null)
  if (appRuntime) session.defaultSession.setDisplayMediaRequestHandler(appRuntime.displayMediaRequest)
}


app.whenReady().then(async () => {
    markStartup('app.ready')
    protocol.handle('solus-local-video', handleLocalVideoRequest)
    if (isLocalHostEnabled) {
      registerBrowserWebviewHost()
      registerBrowserHeadlessHost()
      registerBrowserRecordingEncoderHost()

      if (isTestMode) {
        void warmCliPath()
          .catch((err) => log.warn('cli_path_warmup_failed', { error: err instanceof Error ? err.message : String(err) }))
      }
    }

    desktopPlatform.ready(app)
    registerLinkScheme()

    const windowDeps: WindowDeps | undefined = isHeadless ? undefined : {
      isAppVisible,
      getAppGlobalShortcuts: () => currentAppShortcuts,
      setAppGlobalShortcuts: (shortcuts) => {
        const result = applyAppGlobalShortcuts(shortcuts)
        saveAppShortcuts(shortcuts)
        return result
      },
      restartApp: () => {
        app.relaunch()
        app.exit(0)
      },
    }

    const fileDeps: FileDeps | undefined = isHeadless ? undefined : {
      getWorkspaceWindow: workspaceWindow,
      getDialogWindow: () => sessionWindows.focused ?? workspaceWindow(),
      hideAppWindow,
      showAndFocusWindow,
      bumpScreenshotCounter: () => ++screenshotCounter,
      bumpPasteCounter: () => ++pasteCounter,
      ensureScreenCaptureAccess: isTestMode ? async () => true : ensureScreenCaptureAccess,
    }

    if (!isHeadless) {
      createMainWindow()
      markStartup('window.created')
      for (const action of pendingAppLinks.splice(0)) openAppLink(action)
    }

    const localHostGraph = isLocalHostEnabled ? loadLocalHostGraph() : null
    const policyStoreImport = import('@solus/server/host/policy/host-policy-store')
    const [, { hostPolicyStore, HostPolicyStore, useHostPolicyStore }] = await Promise.all([loginShellEnv, policyStoreImport])

    if (isLocalHostEnabled) {
      if (!await bootLocalHost(windowDeps, fileDeps, localHostGraph!)) return
    } else {
      try {
        const { readMdmPolicy } = await import('@solus/server/host/policy/mdm-policy')
        useHostPolicyStore(new HostPolicyStore({ mdm: await readMdmPolicy(), standing: () => null }))
      } catch (err) {
        rejectBoot(err instanceof Error ? err : new Error(String(err)))
        log.error('machine_policy_read_failed', { error: err instanceof Error ? err.message : String(err) })
        return
      }
      log.info('local_host_off')
      resolveBoot(null)
    }

    if (!isHeadless) {
      nativeTheme.on('updated', () => {
        sendNativeEvent('solus:theme-changed', nativeTheme.shouldUseDarkColors)
      })

      const { registerUpdateIpc } = await import('@solus/desktop-main/updates/ipc')
      const updates = registerUpdateIpc({
        broadcast: sendNativeEvent,
        policy: {
          current: () => hostPolicyStore().current(),
          onChanged: (listener) => hostPolicyStore().onChanged(listener),
        },
        onBeforeQuitAndInstall: () => {
          forceQuit = true
          void core?.shutdown()
        },
        onStatusChange: (status) => {
          const version = status.state.kind === 'ready' ? status.state.release.version : null
          if (version === readyUpdateVersion) return
          readyUpdateVersion = version
          tray?.setContextMenu(buildTrayMenu(updates.restartToUpdate))
        },
      })

      if (!isTestMode) handleSessionRequests()

      if (!isTestMode) {
        currentAppShortcuts = loadAppShortcuts()
        applyAppGlobalShortcuts(currentAppShortcuts)

        tray = createTray(buildTrayMenu(updates.restartToUpdate))
        appRuntime?.openAppsThatStartAtLogin()

        app.on('activate', () => {
          showMainWindow()
        })
      }
    }
  })

app.on('before-quit', (event) => {
  if (forceQuit || shutdownCoordinator.isQuitting) return
  event.preventDefault()
  if (core) captureQuitEvent(Math.max(0, Date.now() - bootStartedAt))
  shutdownCoordinator.requestQuit()
})

app.on('will-quit', () => {
  if (backgroundWorkTimer) {
    clearTimeout(backgroundWorkTimer)
    backgroundWorkTimer = null
  }
  if (localHostModules) {
    void localHostModules.closeDatabase()
    localHostModules.closeDb()
  }
  if (powerSaveBlockerId !== null && powerSaveBlocker.isStarted(powerSaveBlockerId)) {
    powerSaveBlocker.stop(powerSaveBlockerId)
  }
  globalShortcut.unregisterAll()
  tray?.destroy()
  tray = null
  localHostModules?.destroyAllFinders()
  flushLogs()
})

app.on('window-all-closed', () => {
  if (desktopPlatform.quitsWhenWindowsClose) app.quit()
})
