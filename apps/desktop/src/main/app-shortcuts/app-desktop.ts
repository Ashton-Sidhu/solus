import { randomUUID } from 'crypto'
import type { MenuItemConstructorOptions } from 'electron'
import {
  APP_SHORTCUTS_MAX,
  desktopPermissionDenied,
  desktopUnavailable,
  type AppDesktopCall,
  type AppDesktopEvent,
  type AppDesktopFailure,
  type AppDesktopPermission,
  type AppDesktopPermissionState,
  type AppDesktopResult,
  type AppDesktopValue,
  type AppPermissionChange,
  type AppPermissionsView,
  type DesktopOs,
} from '@solus/contracts/app-desktop'
import type { AppShortcutTarget } from '@solus/contracts/app-shortcuts'
import type { AppMenuBarPage } from '@solus/contracts/apps'
import type { AppShortcutRecords } from './app-shortcut-records'
import { appTrayMenuTemplate, appWindowMenuTemplate, type AppMenuModel } from './app-menus'
import { shortcutProblem } from './app-permission-text'
import { appShortcutId } from './launcher-files'

export interface AppWindowHandle {
  isVisible(): boolean
  isFocused(): boolean
  show(): void
  hide(): void
  reveal(): void
  setAlwaysOnTop(isOn: boolean): void
  reload(): void
  title(): string
  send(event: AppDesktopEvent): void
}

export interface AppTrayHandle {
  setTitle(text: string): void
  setMenu(template: MenuItemConstructorOptions[], hasPopover: boolean): void
  destroy(): void
}

export interface AppDesktopPorts {
  os: DesktopOs
  records: Pick<AppShortcutRecords, 'grantOf' | 'setGrant' | 'forgetGrants' | 'grantsList' | 'find' | 'loginItemForApps'>
  windowOf(target: AppShortcutTarget): AppWindowHandle | null
  openWindow(target: AppShortcutTarget, name: string, options: { isHidden: boolean }): void
  closeWindow(target: AppShortcutTarget): void
  ask(request: { target: AppShortcutTarget; name: string; permission: AppDesktopPermission; isOnWindow: boolean }): Promise<boolean>
  mediaAccess(permission: 'microphone' | 'camera'): Promise<boolean>
  systemAudioSupported: boolean
  floatingSupported: boolean
  systemAudioAccess(): Promise<boolean>
  globalShortcuts: {
    isRegistered(accelerator: string): boolean
    register(accelerator: string, onPress: () => void): boolean
    unregister(accelerator: string): void
  }
  createTray(target: AppShortcutTarget, onClick: () => void): AppTrayHandle
  togglePopover(target: AppShortcutTarget, name: string, page: AppMenuBarPage): void
  closePopover(target: AppShortcutTarget): void
  notify(notification: { title: string; body: string; onClick: () => void }): void
  readClipboard(): Promise<string>
  setOpenAtLogin(isOn: boolean): Promise<void>
  personOpensAtLogin(): boolean
  applyWindowMenu(target: AppShortcutTarget, template: MenuItemConstructorOptions[]): void
  removeShortcut(target: AppShortcutTarget, name: string): Promise<void>
  badgeChanged(target: AppShortcutTarget, count: number | null): void
  grantsChanged(): void
}

interface RunningApp {
  target: AppShortcutTarget
  shortcuts: Map<string, string>
  menuBarTitle: string | null
  tray: AppTrayHandle | null
  menuBarPage: AppMenuBarPage | null
  isFloating: boolean
  badge: number | null
}

export function requestedAppPermissions(permission: string, mediaTypes: readonly string[] | undefined): AppDesktopPermission[] | null {
  if (permission === 'notifications') return ['notifications']
  if (permission === 'clipboard-read') return ['clipboardRead']
  if (permission === 'display-capture') return ['systemAudio']
  if (permission !== 'media') return null
  const types = mediaTypes ?? []
  if (types.length === 0) return ['systemAudio']
  const devices = types.flatMap((type): AppDesktopPermission[] => (type === 'audio' ? ['microphone'] : type === 'video' ? ['camera'] : []))
  return types.length > 0 && devices.length === types.length ? devices : []
}

export function startedByOwnLoginItem(start: {
  os: DesktopOs
  argv: readonly string[]
  loginArgument: string
  wasOpenedAtLogin: boolean
  loginItemForApps: boolean
}): boolean {
  if (!start.loginItemForApps) return false
  return start.os === 'darwin' ? start.wasOpenedAtLogin : start.argv.includes(start.loginArgument)
}

export type SystemMediaStatus = 'not-determined' | 'granted' | 'denied' | 'restricted' | 'unknown'



export function systemAudioSupported(os: DesktopOs, darwinMajor: number): boolean {
  return os !== 'darwin' || darwinMajor >= 22
}

export function isNativeWayland(os: DesktopOs, env: { WAYLAND_DISPLAY?: string; XDG_SESSION_TYPE?: string; ELECTRON_OZONE_PLATFORM_HINT?: string }, ozonePlatform: string): boolean {
  if (os !== 'linux' || ozonePlatform === 'x11' || env.ELECTRON_OZONE_PLATFORM_HINT === 'x11') return false
  return Boolean(env.WAYLAND_DISPLAY) || env.XDG_SESSION_TYPE === 'wayland'
}

export function systemMediaStep(os: DesktopOs, status: SystemMediaStatus): 'allowed' | 'ask' | 'settings' {
  if (os === 'linux' || status === 'granted') return 'allowed'
  if (os === 'darwin') return status === 'not-determined' ? 'ask' : 'settings'
  return status === 'denied' ? 'settings' : 'allowed'
}

export function systemMediaSettingsUrl(os: 'darwin' | 'win32', device: 'microphone' | 'camera'): string {
  if (os === 'win32') return device === 'microphone' ? 'ms-settings:privacy-microphone' : 'ms-settings:privacy-webcam'
  return `x-apple.systempreferences:com.apple.preference.security?${device === 'microphone' ? 'Privacy_Microphone' : 'Privacy_Camera'}`
}

function windowAction(window: AppWindowHandle, action: 'show' | 'hide' | 'focus' | 'toggle'): null {
  if (action === 'show') window.show()
  else if (action === 'hide') window.hide()
  else if (action === 'focus' || !(window.isVisible() && window.isFocused())) window.reveal()
  else window.hide()
  return null
}

class DesktopFailure extends Error {
  constructor(readonly failure: AppDesktopFailure) {
    super(failure.message)
  }
}

function invalidInput(message: string): DesktopFailure {
  return new DesktopFailure({ code: 'DesktopInvalidInput', message })
}

export class AppDesktop {
  private readonly running = new Map<string, RunningApp>()
  private asking: Promise<unknown> = Promise.resolve()

  constructor(private readonly ports: AppDesktopPorts) {}


  permissionState(target: AppShortcutTarget, permission: AppDesktopPermission): AppDesktopPermissionState {
    if (permission === 'systemAudio' && !this.ports.systemAudioSupported) return 'unavailable'
    if (permission === 'floating' && !this.ports.floatingSupported) return 'unavailable'
    return this.ports.records.grantOf(target, permission) ?? 'prompt'
  }

  private permissionsOf(target: AppShortcutTarget): AppPermissionsView['permissions'] {
    const state = (permission: AppDesktopPermission) => this.permissionState(target, permission)
    return {
      menuBar: state('menuBar'),
      shortcuts: state('shortcuts'),
      floating: state('floating'),
      startAtLogin: state('startAtLogin'),
      microphone: state('microphone'),
      camera: state('camera'),
      systemAudio: state('systemAudio'),
      clipboardRead: state('clipboardRead'),
      notifications: state('notifications'),
    }
  }

  private async request(target: AppShortcutTarget, permission: AppDesktopPermission): Promise<AppDesktopPermissionState> {
    const turn = this.asking.then(async () => {
      if (this.permissionState(target, permission) !== 'prompt') return
      const name = this.nameOf(target)
      const isAllowed = await this.ports.ask({ target, name, permission, isOnWindow: this.ports.windowOf(target)?.isVisible() ?? false })
      this.ports.records.setGrant(target, name, permission, isAllowed ? 'granted' : 'denied')
      await this.applied(target, permission, 'prompt')
    })
    this.asking = turn.catch(() => undefined)
    await turn
    return this.permissionState(target, permission)
  }

  private async ensure(target: AppShortcutTarget, permission: AppDesktopPermission): Promise<void> {
    if (await this.request(target, permission) !== 'granted') throw new DesktopFailure(desktopPermissionDenied(permission))
  }

  async allows(target: AppShortcutTarget, permissions: readonly AppDesktopPermission[]): Promise<boolean> {
    for (const permission of permissions) {
      if (await this.request(target, permission) !== 'granted') return false
      if ((permission === 'microphone' || permission === 'camera') && !await this.ports.mediaAccess(permission)) return false
    }
    return permissions.length > 0
  }

  list(): AppPermissionsView[] {
    return this.ports.records.grantsList().map(({ host, appId, name }) => ({
      host,
      appId,
      name: this.runningName({ host, appId }) ?? name,
      permissions: this.permissionsOf({ host, appId }),
    }))
  }

  async change({ host, appId, permission, state }: AppPermissionChange): Promise<void> {
    const target = { host, appId }
    const before = this.permissionState(target, permission)
    this.ports.records.setGrant(target, this.nameOf(target), permission, state === 'prompt' ? null : state)
    await this.applied(target, permission, before)
  }

  async forget(target: AppShortcutTarget): Promise<void> {
    const hadStartAtLogin = this.permissionState(target, 'startAtLogin') === 'granted'
    this.ports.records.forgetGrants(target)
    const running = this.running.get(appShortcutId(target))
    if (running) {
      this.releaseShortcuts(running)
      this.setFloating(running, false)
      this.removeTray(running)
      this.refreshMenus(running)
    }
    if (hadStartAtLogin) await this.syncLoginItem()
    this.ports.grantsChanged()
  }

  private async applied(target: AppShortcutTarget, permission: AppDesktopPermission, before: AppDesktopPermissionState): Promise<void> {
    const running = this.running.get(appShortcutId(target))
    const isGranted = this.permissionState(target, permission) === 'granted'
    if (permission === 'startAtLogin') await this.syncLoginItem()
    if (running && !isGranted) {
      if (permission === 'menuBar') this.removeTray(running)
      if (permission === 'shortcuts') this.releaseShortcuts(running)
      if (permission === 'floating') this.setFloating(running, false)
      const isDevice = permission === 'microphone' || permission === 'camera' || permission === 'systemAudio'
      if (isDevice && before === 'granted') this.ports.windowOf(target)?.reload()
    }
    if (running) this.refreshMenus(running)
    this.ports.grantsChanged()
  }


  appsThatStartAtLogin(): { target: AppShortcutTarget; name: string }[] {
    return this.ports.records.grantsList()
      .filter((record) => record.grants.startAtLogin === 'granted')
      .map(({ host, appId, name }) => ({ target: { host, appId }, name }))
  }

  private async syncLoginItem(): Promise<void> {
    const isWanted = this.appsThatStartAtLogin().length > 0
    const records = this.ports.records
    if (isWanted === records.loginItemForApps) return
    if (isWanted && this.ports.personOpensAtLogin()) return
    await this.ports.setOpenAtLogin(isWanted)
    records.loginItemForApps = isWanted
  }


  async call(target: AppShortcutTarget, request: AppDesktopCall): Promise<AppDesktopResult> {
    try {
      return { ok: true, value: await this.run(target, request) }
    } catch (error) {
      if (error instanceof DesktopFailure) return { ok: false, failure: error.failure }
      return { ok: false, failure: { code: 'DesktopInvalidInput', message: error instanceof Error ? error.message : String(error) } }
    }
  }

  private run(target: AppShortcutTarget, request: AppDesktopCall): Promise<AppDesktopValue> {
    const window = this.ports.windowOf(target)
    if (!window) throw new DesktopFailure(desktopUnavailable())
    const running = this.runningOf(target)
    switch (request.operation) {
      case 'permission': return Promise.resolve(this.permissionState(target, request.args.name))
      case 'request-permission': return this.allows(target, [request.args.name]).then(() => this.permissionState(target, request.args.name))
      case 'menu-bar-title': return this.setMenuBarTitle(running, request.args.text)
      case 'shortcut-register': return this.registerShortcut(running, request.args.accelerator).then((id) => ({ id }))
      case 'shortcut-unregister': return Promise.resolve(this.unregisterShortcut(running, request.args.id))
      case 'floating': return this.floating(running, request.args.on)
      case 'window': return Promise.resolve(windowAction(window, request.args.action))
      case 'badge': return Promise.resolve(this.setBadge(running, request.args.count))
      case 'notify': return this.notify(target, request.args)
      case 'clipboard-read': return this.ensure(target, 'clipboardRead').then(() => this.ports.readClipboard())
      case 'system-audio': return this.systemAudio(target)
    }
  }

  private async systemAudio(target: AppShortcutTarget): Promise<null> {
    if (!this.ports.systemAudioSupported) throw new DesktopFailure(desktopUnavailable())
    await this.ensure(target, 'systemAudio')
    if (!await this.ports.systemAudioAccess()) {
      throw new DesktopFailure({ code: 'SystemAudioBlocked', message: 'macOS has not allowed Solus to record system audio. Turn on Solus in System Settings > Privacy & Security > Screen & System Audio Recording, then try again.' })
    }
    return null
  }

  allowsSystemAudio(target: AppShortcutTarget): boolean {
    return this.ports.systemAudioSupported && this.permissionState(target, 'systemAudio') === 'granted'
  }

  private async setMenuBarTitle(running: RunningApp, text: string | null): Promise<null> {
    await this.ensure(running.target, 'menuBar')
    running.menuBarTitle = text
    this.showTray(running)
    return null
  }

  private unregisterShortcut(running: RunningApp, id: string): null {
    const accelerator = running.shortcuts.get(id)
    if (accelerator === undefined) return null
    running.shortcuts.delete(id)
    if (![...running.shortcuts.values()].includes(accelerator)) this.ports.globalShortcuts.unregister(accelerator)
    this.refreshMenus(running)
    return null
  }

  private async floating(running: RunningApp, isOn: boolean): Promise<null> {
    if (!this.ports.floatingSupported) throw new DesktopFailure(desktopUnavailable())
    if (isOn) await this.ensure(running.target, 'floating')
    this.setFloating(running, isOn)
    return null
  }

  private setBadge(running: RunningApp, count: number | null): null {
    running.badge = count === 0 ? null : count
    this.ports.badgeChanged(running.target, running.badge)
    return null
  }

  private async notify(target: AppShortcutTarget, { title, body, route }: { title: string; body: string; route: string | null }): Promise<null> {
    await this.ensure(target, 'notifications')
    this.ports.notify({ title, body, onClick: () => this.openAt(target, route) })
    return null
  }

  private async registerShortcut(running: RunningApp, accelerator: string): Promise<string> {
    const problem = shortcutProblem(accelerator)
    if (problem) throw invalidInput(problem)
    const name = this.nameOf(running.target)
    const tooMany = () => invalidInput(`${name} already has ${APP_SHORTCUTS_MAX} keyboard shortcuts. Remove one before you add another.`)
    const holdsIt = () => [...running.shortcuts.values()].includes(accelerator)
    if (!holdsIt() && new Set(running.shortcuts.values()).size >= APP_SHORTCUTS_MAX) throw tooMany()
    await this.ensure(running.target, 'shortcuts')
    const id = randomUUID()
    if (holdsIt()) {
      for (const [heldId, held] of running.shortcuts) if (held === accelerator) running.shortcuts.delete(heldId)
      running.shortcuts.set(id, accelerator)
      this.refreshMenus(running)
      return id
    }
    if (new Set(running.shortcuts.values()).size >= APP_SHORTCUTS_MAX) throw tooMany()
    const shortcuts = this.ports.globalShortcuts
    if (shortcuts.isRegistered(accelerator)) throw new DesktopFailure({ code: 'ShortcutTaken', accelerator, message: `${accelerator} is in use by another app or by Solus.` })
    let isRegistered: boolean
    try {
      isRegistered = shortcuts.register(accelerator, () => this.pressed(running, accelerator))
    } catch {
      throw invalidInput(`${accelerator} is not a keyboard shortcut that the desktop app can use.`)
    }
    if (!isRegistered) throw new DesktopFailure({ code: 'ShortcutTaken', accelerator, message: `${accelerator} is in use by another program.` })
    running.shortcuts.set(id, accelerator)
    this.refreshMenus(running)
    return id
  }

  private pressed(running: RunningApp, accelerator: string): void {
    const window = this.ports.windowOf(running.target)
    for (const [id, held] of running.shortcuts) if (held === accelerator) window?.send({ event: 'desktop-shortcut', detail: { id } })
  }

  private releaseShortcuts(running: RunningApp): void {
    for (const accelerator of new Set(running.shortcuts.values())) this.ports.globalShortcuts.unregister(accelerator)
    running.shortcuts.clear()
  }

  private setFloating(running: RunningApp, isOn: boolean): void {
    running.isFloating = isOn
    this.ports.windowOf(running.target)?.setAlwaysOnTop(isOn)
  }

  private openAt(target: AppShortcutTarget, route: string | null): void {
    const window = this.ports.windowOf(target)
    if (!window) {
      this.ports.openWindow(target, this.nameOf(target), { isHidden: false })
      return
    }
    window.reveal()
    if (route) window.send({ event: 'open-route', detail: { route } })
  }


  private showTray(running: RunningApp): void {
    if (this.permissionState(running.target, 'menuBar') !== 'granted') return
    running.tray ??= this.ports.createTray(running.target, () => this.trayClicked(running))
    running.tray.setTitle(running.menuBarTitle ?? this.nameOf(running.target))
    this.refreshMenus(running)
  }

  private trayClicked(running: RunningApp): void {
    if (running.menuBarPage) this.ports.togglePopover(running.target, this.nameOf(running.target), running.menuBarPage)
    else this.open(running.target)
  }

  async menuBarPageChanged(target: AppShortcutTarget, page: AppMenuBarPage | null): Promise<void> {
    const running = this.running.get(appShortcutId(target))
    if (!running) return
    const hadPage = running.menuBarPage !== null
    running.menuBarPage = page
    if (!page) {
      this.ports.closePopover(target)
      if (hadPage && running.menuBarTitle === null) this.removeTray(running)
      else this.refreshMenus(running)
      return
    }
    await this.request(target, 'menuBar')
    if (this.running.get(appShortcutId(target)) === running) this.showTray(running)
  }

  private removeTray(running: RunningApp): void {
    if (!running.tray) return
    this.ports.closePopover(running.target)
    running.tray.destroy()
    running.tray = null
    const window = this.ports.windowOf(running.target)
    if (window && !window.isVisible()) this.ports.closeWindow(running.target)
  }

  private open(target: AppShortcutTarget): void {
    const window = this.ports.windowOf(target)
    if (window) window.reveal()
    else this.ports.openWindow(target, this.nameOf(target), { isHidden: false })
  }


  private refreshMenus(running: RunningApp): void {
    const target = running.target
    const model: AppMenuModel = {
      os: this.ports.os,
      name: this.nameOf(target),
      permissions: this.permissionsOf(target),
      shortcuts: [...new Set(running.shortcuts.values())],
      hasMenuBarItem: running.tray !== null,
      hasPopover: running.menuBarPage !== null,
      menuBarTitle: running.menuBarTitle,
      showPopover: () => this.trayClicked(running),
      hasShortcut: this.ports.records.find(target) !== null,
      open: () => this.open(target),
      reload: () => this.ports.windowOf(target)?.reload(),
      setGranted: (permission, isGranted) => void this.change({ ...target, permission, state: isGranted ? 'granted' : 'denied' }),
      removeShortcut: () => void this.ports.removeShortcut(target, this.nameOf(target)).then(() => this.refreshMenus(running)),
      quit: () => this.quit(target),
    }
    this.ports.applyWindowMenu(target, appWindowMenuTemplate(model))
    running.tray?.setMenu(appTrayMenuTemplate(model), model.hasPopover)
  }

  refresh(target: AppShortcutTarget): void {
    const running = this.running.get(appShortcutId(target))
    if (running) this.refreshMenus(running)
  }


  private runningOf(target: AppShortcutTarget): RunningApp {
    const key = appShortcutId(target)
    let running = this.running.get(key)
    if (!running) {
      running = { target, shortcuts: new Map(), menuBarTitle: null, tray: null, menuBarPage: null, isFloating: false, badge: null }
      this.running.set(key, running)
    }
    return running
  }

  private nameOf(target: AppShortcutTarget): string {
    return this.runningName(target) || this.ports.records.grantsList().find((record) => record.host === target.host && record.appId === target.appId)?.name || 'This app'
  }

  private runningName(target: AppShortcutTarget): string | null {
    return this.ports.windowOf(target)?.title() || null
  }

  opened(target: AppShortcutTarget): void {
    this.refreshMenus(this.runningOf(target))
  }

  reloaded(target: AppShortcutTarget): void {
    const running = this.running.get(appShortcutId(target))
    if (!running) return
    this.releaseShortcuts(running)
    running.menuBarTitle = null
    if (running.tray) running.tray.setTitle(this.nameOf(target))
    this.refreshMenus(running)
  }

  renamed(target: AppShortcutTarget): void {
    const running = this.running.get(appShortcutId(target))
    if (!running) return
    if (running.tray && running.menuBarTitle === null) running.tray.setTitle(this.nameOf(target))
    this.refreshMenus(running)
  }

  keepsRunning(target: AppShortcutTarget): boolean {
    return this.running.get(appShortcutId(target))?.tray != null
  }

  focusChanged(target: AppShortcutTarget, type: 'focus' | 'blur'): void {
    this.ports.windowOf(target)?.send({ event: 'desktop-window', detail: { type } })
    const running = this.running.get(appShortcutId(target))
    if (type === 'focus' && running) this.refreshMenus(running)
  }

  quit(target: AppShortcutTarget): void {
    this.ended(target)
    this.ports.closeWindow(target)
  }

  ended(target: AppShortcutTarget): void {
    const key = appShortcutId(target)
    const running = this.running.get(key)
    if (!running) return
    this.running.delete(key)
    this.releaseShortcuts(running)
    this.ports.closePopover(target)
    running.tray?.destroy()
    if (running.badge !== null) this.ports.badgeChanged(target, null)
  }

  badgeTotal(): number {
    let total = 0
    for (const running of this.running.values()) total += running.badge ?? 0
    return total
  }
}
