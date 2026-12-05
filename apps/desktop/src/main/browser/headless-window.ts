import { BrowserWindow } from 'electron'
import { createLogger } from '@solus/server/logger'
import {
  setBrowserHeadlessHost,
  type BrowserHeadlessOpenRequest,
  type BrowserSurfaceDriver,
} from '@solus/server/browser/surface-driver'
import { ChromiumBrowserDriver } from './chromium-driver'
import { guardBrowserPartition } from './guard-browser-partition'
import { GuestNavigation } from './guest-navigation'

const log = createLogger('browser', 'headless-window.ts')

const INITIAL_WIDTH = 1280
const INITIAL_HEIGHT = 800

export function registerBrowserHeadlessHost(): void {
  setBrowserHeadlessHost({ open: openHeadlessGuest })
}

async function openHeadlessGuest(request: BrowserHeadlessOpenRequest): Promise<BrowserSurfaceDriver> {
  guardBrowserPartition(request.partition)
  const window = new BrowserWindow({
    show: false,
    width: INITIAL_WIDTH,
    height: INITIAL_HEIGHT,
    webPreferences: {
      partition: request.partition,
      backgroundThrottling: false,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
    },
  })

  const contents = window.webContents

  let driver: BrowserSurfaceDriver
  try {
    await contents.loadURL('about:blank')
    driver = await ChromiumBrowserDriver.attach(contents, {
      kind: 'headless',
      releaseGuest: async () => {
        log.info('browser_headless_closed', { url: contents.getURL() })
        window.destroy()
      },
    })
  } catch (error) {
    if (!window.isDestroyed()) window.destroy()
    throw error
  }

  try {
    await driver.applyEmulation(request.emulation)
  } catch (error) {
    await driver.dispose().catch(() => {})
    throw error
  }

  const navigation = new GuestNavigation(contents, request.report, 'loading')

  try {
    await contents.loadURL(request.url)
  } catch (error) {
    navigation.failed(error instanceof Error ? error.message : 'The page did not load.')
  }
  navigation.publish()

  log.info('browser_headless_opened', { url: request.url, partition: request.partition })
  return driver
}
