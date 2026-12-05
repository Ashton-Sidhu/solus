import { BrowserWindow, nativeTheme, screen, shell, type Rectangle, type WebContents } from 'electron'
import { createLogger } from '@solus/server/logger'
import type { AppDesktopEvent } from '@solus/contracts/app-desktop'
import type { AppMenuBarPage } from '@solus/contracts/apps'
import { appWindowSearch, type AppShortcutTarget, type AppWindowRequest } from '@solus/contracts/app-shortcuts'
import type { AppShortcutRecords } from './app-shortcut-records'
import { appShortcutId } from './launcher-files'
import type { AppLaunchers } from './launchers'
import { popoverPosition, restoredWindowBounds } from './window-bounds'

const log = createLogger('main', 'app-windows')

const DEFAULT_SIZE = { width: 1100, height: 760 }

export interface AppWindowsOptions {
  records: AppShortcutRecords
  launchers: AppLaunchers
  preloadPath: string
  loadRenderer(window: BrowserWindow, search: URLSearchParams): void
  bringToFront(window: BrowserWindow): void
  isQuitting(): boolean
  lifecycle: AppWindowLifecycle
}

export interface AppWindowLifecycle {
  opened(target: AppShortcutTarget): void
  reloaded(target: AppShortcutTarget): void
  renamed(target: AppShortcutTarget): void
  focusChanged(target: AppShortcutTarget, type: 'focus' | 'blur'): void
  keepsRunning(target: AppShortcutTarget): boolean
  ended(target: AppShortcutTarget): void
}

export const APP_DESKTOP_EVENT_CHANNEL = 'solus:app-desktop-event'

export class AppWindows {
  private readonly windows = new Map<string, BrowserWindow>()
  private readonly targets = new Map<number, AppShortcutTarget>()
  private readonly popovers = new Map<string, BrowserWindow>()

  constructor(private readonly options: AppWindowsOptions) {}

  windowOf(target: AppShortcutTarget): BrowserWindow | null {
    const window = this.windows.get(appShortcutId(target))
    return window && !window.isDestroyed() ? window : null
  }

  targetOf(contents: WebContents): AppShortcutTarget | null {
    return this.targets.get(contents.id) ?? null
  }

  isPopover(contents: WebContents): boolean {
    return [...this.popovers.values()].some((popover) => !popover.isDestroyed() && popover.webContents.id === contents.id)
  }

  togglePopover(request: AppWindowRequest, page: AppMenuBarPage, anchor: Rectangle | null): void {
    const key = appShortcutId(request)
    const existing = this.popovers.get(key)
    if (existing && !existing.isDestroyed() && existing.isVisible()) {
      existing.hide()
      return
    }
    const popover = existing && !existing.isDestroyed() ? existing : this.createPopover(request)
    popover.setResizable(true)
    popover.setSize(page.width, page.height)
    popover.setResizable(false)
    const place = anchor && anchor.width > 0 ? anchor : { ...screen.getCursorScreenPoint(), width: 0 as const, height: 0 as const }
    const { workArea } = screen.getDisplayNearestPoint({ x: place.x, y: place.y })
    const { x, y } = popoverPosition(page, place, workArea)
    popover.setPosition(x, y)
    popover.show()
    popover.focus()
  }

  closePopover(target: AppShortcutTarget): void {
    const key = appShortcutId(target)
    const popover = this.popovers.get(key)
    this.popovers.delete(key)
    if (popover && !popover.isDestroyed()) popover.destroy()
  }

  private createPopover(request: AppWindowRequest): BrowserWindow {
    const key = appShortcutId(request)
    const target: AppShortcutTarget = { host: request.host, appId: request.appId }
    const popover = new BrowserWindow({
      width: 320,
      height: 400,
      show: false,
      frame: false,
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      title: request.name || 'Solus',
      backgroundColor: nativeTheme.shouldUseDarkColors ? '#21201d' : '#fbfaf6',
      webPreferences: {
        preload: this.options.preloadPath,
        contextIsolation: true,
        nodeIntegration: false,
      },
    })
    this.popovers.set(key, popover)
    const contentsId = popover.webContents.id
    this.targets.set(contentsId, target)
    this.guardNavigation(popover.webContents)
    popover.webContents.on('render-process-gone', (_event, details) => {
      log.error('app_popover_renderer_gone', { appId: request.appId, reason: details.reason })
      this.closePopover(target)
    })
    popover.on('blur', () => {
      if (!popover.isDestroyed()) popover.hide()
    })
    popover.on('closed', () => {
      if (this.popovers.get(key) === popover) this.popovers.delete(key)
      this.targets.delete(contentsId)
    })
    this.options.loadRenderer(popover, appWindowSearch({ ...request, page: 'menubar' }))
    log.info('app_popover_opened', { appId: request.appId, host: request.host })
    return popover
  }

  private guardNavigation(contents: WebContents): void {
    contents.on('will-navigate', (event) => {
      if (event.url.startsWith(new URL(contents.getURL()).origin)) return
      event.preventDefault()
      if (/^https?:\/\//i.test(event.url)) void shell.openExternal(event.url)
    })
    contents.setWindowOpenHandler(({ url }) => {
      if (/^https?:\/\//i.test(url)) void shell.openExternal(url)
      return { action: 'deny' }
    })
  }

  all(): BrowserWindow[] {
    return [...this.windows.values()].filter((window) => !window.isDestroyed())
  }

  send(target: AppShortcutTarget, event: AppDesktopEvent): void {
    this.windowOf(target)?.webContents.send(APP_DESKTOP_EVENT_CHANNEL, event)
  }

  close(target: AppShortcutTarget): void {
    this.windowOf(target)?.destroy()
  }

  open(request: AppWindowRequest, { isHidden = false }: { isHidden?: boolean } = {}): void {
    const key = appShortcutId(request)
    const existing = this.windows.get(key)
    if (existing && !existing.isDestroyed()) {
      if (request.offer) existing.webContents.send('solus:app-shortcut-offer', request.offer)
      if (!isHidden || request.offer) this.reveal(existing)
      return
    }
    const { records, lifecycle } = this.options
    const target: AppShortcutTarget = { host: request.host, appId: request.appId }
    const window = new BrowserWindow({
      ...restoredWindowBounds(records.windowBounds(request), screen.getAllDisplays().map((display) => display.workArea)) ?? DEFAULT_SIZE,
      minWidth: 360,
      minHeight: 320,
      title: request.name || 'Solus',
      backgroundColor: nativeTheme.shouldUseDarkColors ? '#21201d' : '#fbfaf6',
      show: false,
      autoHideMenuBar: true,
      webPreferences: {
        preload: this.options.preloadPath,
        contextIsolation: true,
        nodeIntegration: false,
      },
    })
    this.windows.set(key, window)
    const contentsId = window.webContents.id
    this.targets.set(contentsId, target)
    this.applyIdentity(window, request, request.name)

    const contents = window.webContents
    contents.on('render-process-gone', (_event, details) => {
      log.error('app_window_renderer_gone', { appId: request.appId, reason: details.reason, exitCode: details.exitCode })
    })
    this.guardNavigation(contents)
    contents.on('did-navigate', () => lifecycle.reloaded(target))
    window.on('page-title-updated', () => lifecycle.renamed(target))
    window.on('focus', () => lifecycle.focusChanged(target, 'focus'))
    window.on('blur', () => lifecycle.focusChanged(target, 'blur'))
    if (!isHidden) window.once('ready-to-show', () => this.reveal(window))
    window.on('close', (event) => {
      if (window.isVisible()) records.saveWindowBounds(request, window.getNormalBounds())
      if (this.options.isQuitting() || !lifecycle.keepsRunning(target)) return
      event.preventDefault()
      window.hide()
    })
    window.on('closed', () => {
      if (this.windows.get(key) === window) this.windows.delete(key)
      this.targets.delete(contentsId)
      this.closePopover(request)
      lifecycle.ended(target)
    })
    this.options.loadRenderer(window, appWindowSearch(request))
    lifecycle.opened(target)
    log.info('app_window_opened', { appId: request.appId, host: request.host, isHidden })
  }

  showIdentity(target: AppShortcutTarget, name: string): void {
    const window = this.windows.get(appShortcutId(target))
    if (window && !window.isDestroyed()) this.applyIdentity(window, target, name)
  }

  private applyIdentity(window: BrowserWindow, target: AppShortcutTarget, name: string): void {
    const identity = this.options.launchers.windowIdentity(target, name)
    if (identity.iconPath) window.setIcon(identity.iconPath)
    if (identity.taskbar) window.setAppDetails(identity.taskbar)
  }

  reveal(window: BrowserWindow): void {
    if (window.isMinimized()) window.restore()
    window.show()
    this.options.bringToFront(window)
    window.focus()
  }
}
