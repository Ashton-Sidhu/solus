import { app, BrowserWindow, clipboard, desktopCapturer, dialog, globalShortcut, ipcMain, Menu, nativeImage, Notification, shell, systemPreferences, Tray, webContents, type NativeImage } from 'electron'
import { existsSync } from 'fs'
import { release } from 'os'
import { z } from 'zod'
import { createLogger } from '@solus/server/logger'
import { appDesktopPermissionSchema, desktopUnavailable, parseAppDesktopCall, type AppDesktopResult } from '@solus/contracts/app-desktop'
import { isAppShortcutTarget, type AppShortcutTarget } from '@solus/contracts/app-shortcuts'
import type { DesktopPlatform, LoginItemInstall } from '@solus/desktop-main/platform/desktop-platform'
import { AppDesktop, isNativeWayland, requestedAppPermissions, systemAudioSupported, systemMediaSettingsUrl, systemMediaStep, type AppWindowHandle } from './app-desktop'
import { permissionDetail, permissionQuestion } from './app-permission-text'
import type { AppShortcutRecords } from './app-shortcut-records'
import { AppWindows, type AppWindowLifecycle, type AppWindowsOptions } from './app-windows'
import { appShortcutId } from './launcher-files'
import { forgetApp, registerAppShortcutIpc, removeAppShortcut } from './ipc'
import type { AppWindowPermissionRequest } from '@solus/desktop-main/mac-permissions'
import type { AppLaunchers } from './launchers'

const log = createLogger('main', 'app-desktop')

const LOGIN_ITEMS_SETTINGS_URL = 'x-apple.systempreferences:com.apple.LoginItems-Settings.extension'
const SCREEN_RECORDING_SETTINGS_URL = 'x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture'
const NOTIFICATIONS_KEPT = 20
const TRAY_ICON_SIZE = 16

export const SOLUS_LOGIN_ARGUMENT = '--solus-login'

interface AppDesktopElectronDeps {
  windows(): AppWindows
  records: AppShortcutRecords
  launchers: AppLaunchers
  platform: DesktopPlatform
  loginItem: LoginItemInstall
  solusTrayIcon(): NativeImage
  badgesChanged(): void
}

interface AppDesktopParts {
  desktop: AppDesktop
  lifecycle: AppWindowLifecycle
  setAppIcon(target: AppShortcutTarget, png: Buffer): void
}

export interface AppWindowsRuntimeDeps extends Omit<AppDesktopElectronDeps, 'windows' | 'loginItem'>, Omit<AppWindowsOptions, 'records' | 'launchers' | 'lifecycle'> {
  install: Omit<LoginItemInstall, 'loginArgument'>
}

export interface AppWindowsRuntime {
  windows: AppWindows
  desktop: AppDesktop
  permissionRequest: AppWindowPermissionRequest
  displayMediaRequest(request: Electron.DisplayMediaRequestHandlerHandlerRequest, callback: (streams: Electron.Streams) => void): void
  openAppsThatStartAtLogin(): void
}

function broadcastToWindows(channel: string): void {
  for (const window of BrowserWindow.getAllWindows()) if (!window.isDestroyed()) window.webContents.send(channel)
}

function launcherGoesTo(): string {
  if (process.platform === 'darwin') return 'Its launcher goes to the Trash.'
  if (process.platform === 'win32') return 'Its launcher goes to the Recycle Bin.'
  return 'Its launcher is deleted from this computer.'
}

export function createAppWindowsRuntime(deps: AppWindowsRuntimeDeps): AppWindowsRuntime {
  const { records, launchers } = deps
  let windows: AppWindows | null = null
  const windowsOf = (): AppWindows => {
    if (!windows) throw new Error('The app windows are not ready yet.')
    return windows
  }
  const parts = createAppDesktop({ ...deps, windows: windowsOf, loginItem: { ...deps.install, loginArgument: SOLUS_LOGIN_ARGUMENT } })
  const created = new AppWindows({
    records,
    launchers,
    preloadPath: deps.preloadPath,
    loadRenderer: deps.loadRenderer,
    bringToFront: deps.bringToFront,
    isQuitting: deps.isQuitting,
    lifecycle: parts.lifecycle,
  })
  windows = created
  registerAppShortcutIpc({ records, launchers, windows: created })
  registerAppDesktopIpc(parts, created)
  ipcMain.handle('solus:app-forget', (_event, rawTarget) => forgetApp({
    records,
    launchers,
    forgetAnswers: (target) => parts.desktop.forget(target),
    shortcutsChanged: () => broadcastToWindows('solus:app-shortcuts-changed'),
  }, targetSchema.parse(rawTarget)))
  return {
    windows: created,
    desktop: parts.desktop,
    permissionRequest: appWindowPermissionRequest(parts.desktop, created),
    displayMediaRequest: appDisplayMediaRequest(parts.desktop, created),
    openAppsThatStartAtLogin() {
      for (const { target, name } of parts.desktop.appsThatStartAtLogin()) created.open({ ...target, name }, { isHidden: true })
    },
  }
}

function createAppDesktop(deps: AppDesktopElectronDeps): AppDesktopParts {
  const { records, launchers, platform } = deps
  const isMac = platform.id === 'darwin'
  const notifications: Notification[] = []
  let solusMenu: Menu | null = null
  let isAppMenuShown = false
  const windowMenus = new Map<BrowserWindow, Menu>()

  function handleOf(target: AppShortcutTarget): AppWindowHandle | null {
    const windows = deps.windows()
    const window = windows.windowOf(target)
    if (!window) return null
    return {
      isVisible: () => window.isVisible(),
      isFocused: () => window.isFocused(),
      show: () => window.show(),
      hide: () => window.hide(),
      reveal: () => windows.reveal(window),
      setAlwaysOnTop: (isOn) => window.setAlwaysOnTop(isOn, 'floating'),
      reload: () => window.webContents.reload(),
      title: () => window.getTitle(),
      send: (event) => windows.send(target, event),
    }
  }

  function restoreSolusMenu(): void {
    if (!isAppMenuShown) return
    Menu.setApplicationMenu(solusMenu)
    isAppMenuShown = false
  }

  function showAppMenu(menu: Menu): void {
    if (!isAppMenuShown) solusMenu = Menu.getApplicationMenu()
    Menu.setApplicationMenu(menu)
    isAppMenuShown = true
  }

  const trays = new Map<string, Tray>()
  const appIcons = new Map<string, NativeImage>()

  function trayIcon(target: AppShortcutTarget): NativeImage {
    const own = appIcons.get(appShortcutId(target))
    if (own) return own.resize({ width: TRAY_ICON_SIZE, height: TRAY_ICON_SIZE, quality: 'best' })
    const iconPath = launchers.windowIdentity(target, '').iconPath
    if (iconPath && existsSync(iconPath)) return nativeImage.createFromPath(iconPath).resize({ width: TRAY_ICON_SIZE, height: TRAY_ICON_SIZE, quality: 'best' })
    return isMac ? nativeImage.createEmpty() : deps.solusTrayIcon()
  }

  const broadcast = broadcastToWindows

  const desktop = new AppDesktop({
    os: platform.id,
    records,
    windowOf: handleOf,
    openWindow: (target, name, { isHidden }) => deps.windows().open({ ...target, name }, { isHidden }),
    closeWindow: (target) => deps.windows().close(target),
    async ask({ target, name, permission, isOnWindow }) {
      const window = isOnWindow ? deps.windows().windowOf(target) : null
      const options: Electron.MessageBoxOptions = {
        type: 'none',
        title: `${name} permission`,
        message: `${name} ${permissionQuestion(permission, platform.id)}`,
        detail: permissionDetail(permission),
        buttons: ['Allow', 'Don\'t Allow'],
        defaultId: 0,
        cancelId: 1,
        noLink: true,
      }
      const { response } = window ? await dialog.showMessageBox(window, options) : await dialog.showMessageBox(options)
      log.info('app_permission_answered', { appId: target.appId, permission, isAllowed: response === 0 })
      return response === 0
    },
    async mediaAccess(permission) {
      if (platform.id === 'linux') return true
      const step = systemMediaStep(platform.id, systemPreferences.getMediaAccessStatus(permission))
      if (step === 'allowed') return true
      if (step === 'ask') return systemPreferences.askForMediaAccess(permission)
      const device = permission === 'microphone' ? 'Microphone' : 'Camera'
      const place = isMac ? 'System Settings > Privacy & Security' : 'Settings > Privacy & security'
      const { response } = await dialog.showMessageBox({
        type: 'none',
        message: `Turn on ${device} access for Solus.`,
        detail: `An app asked for the ${device.toLowerCase()}. In ${place} > ${device}, turn on access for Solus, then try again.`,
        buttons: [isMac ? 'Open System Settings' : 'Open Settings', 'Not Now'],
        defaultId: 0,
        cancelId: 1,
        noLink: true,
      })
      if (response === 0) await shell.openExternal(systemMediaSettingsUrl(platform.id, permission))
      return false
    },
    systemAudioSupported: systemAudioSupported(platform.id, Number(release().split('.')[0])),
    floatingSupported: !isNativeWayland(platform.id, process.env, app.commandLine.getSwitchValue('ozone-platform')),
    async systemAudioAccess() {
      if (!isMac || systemPreferences.getMediaAccessStatus('screen') === 'granted') return true
      const { response } = await dialog.showMessageBox({
        type: 'none',
        message: 'Allow Solus to record system audio.',
        detail: 'An app asked for the audio that this computer plays. Turn on Solus in System Settings > Privacy & Security > Screen & System Audio Recording, then quit and reopen Solus, and try again.',
        buttons: ['Open System Settings', 'Not Now'],
        defaultId: 0,
        cancelId: 1,
        noLink: true,
      })
      if (response === 0) {
        await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 0, height: 0 } }).catch(() => [])
        await shell.openExternal(SCREEN_RECORDING_SETTINGS_URL)
      }
      return false
    },
    globalShortcuts: {
      isRegistered: (accelerator) => globalShortcut.isRegistered(accelerator),
      register: (accelerator, onPress) => globalShortcut.register(accelerator, onPress),
      unregister: (accelerator) => globalShortcut.unregister(accelerator),
    },
    createTray(target, onClick) {
      const key = appShortcutId(target)
      const tray = new Tray(trayIcon(target))
      trays.set(key, tray)
      let menu: Menu | null = null
      let hasPopover = false
      tray.on('click', () => {
        if (hasPopover || platform.trayShowsOnClick) onClick()
      })
      tray.on('right-click', () => {
        if (isMac && hasPopover && menu) tray.popUpContextMenu(menu)
      })
      return {
        setTitle(text) {
          if (isMac) tray.setTitle(text)
          tray.setToolTip(text)
        },
        setMenu(template, isPopover) {
          menu = Menu.buildFromTemplate(template)
          hasPopover = isPopover
          tray.setContextMenu(isMac && isPopover ? null : menu)
        },
        destroy() {
          if (trays.get(key) === tray) trays.delete(key)
          tray.destroy()
        },
      }
    },
    togglePopover(target, name, page) {
      const tray = trays.get(appShortcutId(target))
      deps.windows().togglePopover({ ...target, name }, page, tray && !tray.isDestroyed() ? tray.getBounds() : null)
    },
    closePopover: (target) => deps.windows().closePopover(target),
    notify({ title, body, onClick }) {
      if (!Notification.isSupported()) return
      const notification = new Notification({ title, body })
      notification.on('click', onClick)
      notifications.push(notification)
      if (notifications.length > NOTIFICATIONS_KEPT) notifications.shift()
      notification.show()
    },
    readClipboard: () => clipboard.readText(),
    async setOpenAtLogin(isOn) {
      const outcome = await platform.setOpenAtLogin(app, isOn, deps.loginItem)
      log.info('app_login_item_changed', { isOn, outcome })
      if (outcome !== 'requires-approval') return
      const { response } = await dialog.showMessageBox({
        type: 'none',
        message: 'Allow Solus to open at login',
        detail: 'An app you allowed to start at login needs Solus to open at login. Turn on Solus in System Settings → General → Login Items.',
        buttons: ['Open System Settings', 'Not Now'],
        defaultId: 0,
        cancelId: 1,
        noLink: true,
      })
      if (response === 0) await shell.openExternal(LOGIN_ITEMS_SETTINGS_URL)
    },
    personOpensAtLogin: () => isMac && app.getLoginItemSettings().openAtLogin,
    applyWindowMenu(target, template) {
      const window = deps.windows().windowOf(target)
      if (!window) return
      const menu = Menu.buildFromTemplate(template)
      if (!isMac) {
        window.setMenu(menu)
        return
      }
      windowMenus.set(window, menu)
      if (window.isFocused()) showAppMenu(menu)
    },
    async removeShortcut(target, name) {
      const window = deps.windows().windowOf(target)
      const options: Electron.MessageBoxOptions = {
        type: 'none',
        message: `Remove the ${name} shortcut?`,
        detail: `${launcherGoesTo()} The app stays on its host, and opens from Solus.`,
        buttons: ['Remove', 'Cancel'],
        defaultId: 1,
        cancelId: 1,
        noLink: true,
      }
      const { response } = window ? await dialog.showMessageBox(window, options) : await dialog.showMessageBox(options)
      if (response !== 0) return
      const removal = await removeAppShortcut({ records, launchers }, target)
      broadcast('solus:app-shortcuts-changed')
      if (removal.launcher === 'kept') {
        const notice: Electron.MessageBoxOptions = {
          type: 'none',
          message: `The ${name} shortcut is removed, but its launcher stays.`,
          detail: `Solus could not move it to the ${isMac ? 'Trash' : 'Recycle Bin'}. It is at ${removal.launcherPath}.`,
          buttons: ['OK'],
          noLink: true,
        }
        if (window) await dialog.showMessageBox(window, notice)
        else await dialog.showMessageBox(notice)
      }
    },
    badgeChanged(target, count) {
      if (!platform.appBadgesOnOwnWindow) {
        deps.badgesChanged()
        return
      }
      const window = deps.windows().windowOf(target)
      if (window) platform.setActivityBadge(app, window, count ?? 0, count ? `${window.getTitle()}: ${count}` : '')
    },
    grantsChanged: () => broadcast('solus:app-permissions-changed'),
  })

  if (isMac) {
    app.on('browser-window-focus', (_event, window) => {
      if (deps.windows().targetOf(window.webContents)) {
        const menu = windowMenus.get(window)
        if (menu) showAppMenu(menu)
      } else {
        restoreSolusMenu()
      }
    })
  }

  const lifecycle: AppWindowLifecycle = {
    opened: (target) => desktop.opened(target),
    reloaded: (target) => desktop.reloaded(target),
    renamed: (target) => desktop.renamed(target),
    focusChanged: (target, type) => desktop.focusChanged(target, type),
    keepsRunning: (target) => desktop.keepsRunning(target),
    ended(target) {
      desktop.ended(target)
      appIcons.delete(appShortcutId(target))
      for (const window of windowMenus.keys()) if (window.isDestroyed()) windowMenus.delete(window)
      if (isMac && !BrowserWindow.getFocusedWindow()) restoreSolusMenu()
    },
  }
  function setAppIcon(target: AppShortcutTarget, png: Buffer): void {
    const image = nativeImage.createFromBuffer(png)
    if (image.isEmpty()) return
    appIcons.set(appShortcutId(target), image)
    trays.get(appShortcutId(target))?.setImage(trayIcon(target))
  }

  return { desktop, lifecycle, setAppIcon }
}

const menuBarPageSchema = z.object({ width: z.number().int().min(200).max(640), height: z.number().int().min(120).max(720) }).nullable()
const iconSchema = z.instanceof(Uint8Array).refine((bytes) => bytes.byteLength > 0 && bytes.byteLength <= 2 * 1024 * 1024)
const callSchema = z.object({ operation: z.string().max(100), args: z.json() })
const targetSchema = z.object({ host: z.string(), appId: z.string() }).refine(isAppShortcutTarget)
const changeSchema = z.object({
  host: z.string(),
  appId: z.string(),
  permission: appDesktopPermissionSchema,
  state: z.enum(['granted', 'denied', 'prompt']),
}).refine(isAppShortcutTarget)

function registerAppDesktopIpc({ desktop, setAppIcon }: AppDesktopParts, windows: AppWindows): void {
  ipcMain.on('solus:app-menu-bar-page', (event, rawPage) => {
    const target = windows.targetOf(event.sender)
    const page = menuBarPageSchema.safeParse(rawPage)
    if (!target || windows.isPopover(event.sender) || !page.success) return
    void desktop.menuBarPageChanged(target, page.data)
  })
  ipcMain.on('solus:app-window-icon', (event, rawPng) => {
    const target = windows.targetOf(event.sender)
    const png = iconSchema.safeParse(rawPng)
    if (!target || windows.isPopover(event.sender) || !png.success) return
    setAppIcon(target, Buffer.from(png.data))
  })
  ipcMain.handle('solus:app-desktop-call', (event, operation, args): Promise<AppDesktopResult> | AppDesktopResult => {
    const target = windows.targetOf(event.sender)
    if (!target) return { ok: false, failure: desktopUnavailable() }
    const raw = callSchema.safeParse({ operation, args })
    if (!raw.success) return { ok: false, failure: { code: 'DesktopInvalidInput', message: 'The call is not a desktop call.' } }
    const parsed = parseAppDesktopCall(raw.data.operation, raw.data.args)
    return parsed.ok ? desktop.call(target, parsed.call) : parsed
  })
  ipcMain.handle('solus:app-permissions', () => desktop.list())
  ipcMain.handle('solus:app-permission-set', (_event, rawChange) => desktop.change(changeSchema.parse(rawChange)))
}

function appDisplayMediaRequest(desktop: AppDesktop, windows: AppWindows): AppWindowsRuntime['displayMediaRequest'] {
  return (request, callback) => {
    const frame = request.frame
    const contents = frame ? webContents.fromFrame(frame) : undefined
    const target = contents ? windows.targetOf(contents) : null
    const isAppFrame = frame !== null && frame.parent !== null
    if (!frame || !target || !isAppFrame || !request.audioRequested || !desktop.allowsSystemAudio(target)
      || (process.platform === 'darwin' && systemPreferences.getMediaAccessStatus('screen') !== 'granted')) {
      log.info('app_system_audio_refused', { appId: target?.appId ?? null })
      callback({})
      return
    }
    log.info('app_system_audio_given', { appId: target.appId, host: target.host })
    callback({ video: frame, audio: 'loopback' })
  }
}

function appWindowPermissionRequest(desktop: AppDesktop, windows: AppWindows): AppWindowPermissionRequest {
  return (contents, permission, details) => {
    const target = windows.targetOf(contents)
    if (!target) return null
    const permissions = requestedAppPermissions(permission, details.mediaTypes)
    if (permissions === null) return details.isMainFrame ? null : Promise.resolve(false)
    return desktop.allows(target, permissions)
  }
}
