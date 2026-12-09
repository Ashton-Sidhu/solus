import { shell, type BrowserWindow, type BrowserWindowConstructorOptions, type WebContents, type WindowOpenHandlerResponse } from 'electron'
import { z } from 'zod'
import { createLogger } from '@solus/server/logger'
import { holdBackgroundThrottlingOff } from './background-throttling'

const log = createLogger('main', 'session-windows')

export const sessionWindowNameSchema = z.string().regex(/^solus-session-\d{1,9}$/)

const DEFAULT_SIZE = { width: 820, height: 760 }
const MINIMUM_SIZE = { minWidth: 400, minHeight: 360 }

interface SessionWindowsOptions {
  windowOptions: BrowserWindowConstructorOptions
  backgroundColor(): string
  bringToFront(window: BrowserWindow): void
}

function openWebLink(url: string): void {
  if (/^https?:\/\//i.test(url)) void shell.openExternal(url)
}

export class SessionWindows {
  private readonly allowedNames = new Set<string>()
  private readonly openingNames = new Set<string>()
  private readonly windows = new Map<string, BrowserWindow>()

  constructor(private readonly options: SessionWindowsOptions) {}

  allow(name: string): void {
    this.allowedNames.add(name)
  }

  has(window: BrowserWindow): boolean {
    return this.all().includes(window)
  }

  get isAnyVisible(): boolean {
    return this.all().some((window) => window.isVisible())
  }

  get focused(): BrowserWindow | null {
    return this.all().find((window) => window.isFocused()) ?? null
  }

  named(name: string): BrowserWindow | null {
    const window = this.windows.get(name)
    return window && !window.isDestroyed() ? window : null
  }

  reveal(window: BrowserWindow): void {
    if (window.isMinimized()) window.restore()
    window.show()
    this.options.bringToFront(window)
    window.focus()
    window.webContents.focus()
  }

  setZoomFactor(factor: number): void {
    for (const window of this.all()) window.webContents.setZoomFactor(factor)
  }

  attach(mainWindow: BrowserWindow, prepare: (window: BrowserWindow) => void): void {
    const mainContents = mainWindow.webContents
    mainContents.setWindowOpenHandler(({ url, frameName }) => this.answerOpen(url, frameName))
    mainContents.on('did-create-window', (window, { frameName }) => {
      if (!this.openingNames.delete(frameName)) return
      this.add(mainContents, frameName, window)
      prepare(window)
    })
    mainContents.on('did-navigate', () => this.destroyAll())
    mainContents.on('render-process-gone', () => this.destroyAll())
    mainWindow.on('closed', () => this.destroyAll())
  }

  private answerOpen(url: string, frameName: string): WindowOpenHandlerResponse {
    if (url !== 'about:blank' || !this.allowedNames.delete(frameName)) return { action: 'allow' }
    this.openingNames.add(frameName)
    return {
      action: 'allow',
      overrideBrowserWindowOptions: {
        ...DEFAULT_SIZE,
        ...MINIMUM_SIZE,
        backgroundColor: this.options.backgroundColor(),
        autoHideMenuBar: true,
        ...this.options.windowOptions,
        webPreferences: { webviewTag: false, disableHtmlFullscreenWindowResize: false },
      },
    }
  }

  private add(mainContents: WebContents, name: string, window: BrowserWindow): void {
    this.windows.set(name, window)
    log.info('session_window_opened', { name, openCount: this.windows.size })
    holdBackgroundThrottlingOff(mainContents, 'session-windows', true)
    window.webContents.setZoomFactor(mainContents.getZoomFactor())
    window.webContents.setWindowOpenHandler(({ url }) => {
      openWebLink(url)
      return { action: 'deny' }
    })
    window.webContents.on('will-navigate', (event) => {
      event.preventDefault()
      openWebLink(event.url)
    })
    window.once('closed', () => {
      this.windows.delete(name)
      log.info('session_window_closed', { name, openCount: this.windows.size })
      if (this.windows.size === 0) holdBackgroundThrottlingOff(mainContents, 'session-windows', false)
    })
  }

  private all(): BrowserWindow[] {
    return [...this.windows.values()].filter((window) => !window.isDestroyed())
  }

  private destroyAll(): void {
    this.allowedNames.clear()
    this.openingNames.clear()
    for (const window of this.all()) window.destroy()
  }
}
