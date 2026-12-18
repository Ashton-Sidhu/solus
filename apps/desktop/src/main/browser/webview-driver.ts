import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { app, session as electronSession, webContents } from 'electron'
import { createLogger } from '@solus/server/logger'
import { BROWSER_PARTITION_PREFIX, BROWSER_UNSAVED_PARTITION_PREFIX } from '@solus/contracts/browser-types'
import {
  setBrowserProfileHost,
  setBrowserWebviewHost,
  type BrowserProfileCookie,
} from '@solus/server/browser/surface-driver'
import { withTimeout } from './cdp-timeout'
import { ChromiumBrowserDriver } from './chromium-driver'
import { browserSitePermissions, revokeBrowserMediaPermissions } from './browser-permissions'

const log = createLogger('browser', 'webview-driver.ts')

const RELEASE_TIMEOUT_MS = 2_000

export function registerBrowserWebviewHost(): void {
  let platformPasskeys = false
  if (process.platform === 'darwin' && app.isPackaged && existsSync(join(process.resourcesPath, '..', 'embedded.provisionprofile'))) {
    execFile('/usr/bin/codesign', ['-d', '--entitlements', '-', process.execPath], { timeout: 3000 }, (error, xml) => {
      if (error || !/<key>com\.apple\.developer\.web-browser\.public-key-credential<\/key>\s*<true\s*\/>/.test(xml)) return
      try {
        app.configureWebAuthn({ platformPasskeys: true })
        platformPasskeys = true
      } catch {
        log.warn('browser_platform_passkeys_unavailable')
      }
    })
  }
  setBrowserWebviewHost({
    get platformPasskeys() { return platformPasskeys },
    attach: async (webContentsId) => {
      const contents = webContents.fromId(webContentsId)
      if (!contents || contents.isDestroyed() || contents.getType() !== 'webview' || !contents.hostWebContents) {
        throw new Error(`No live browser surface for webContents ${webContentsId}`)
      }
      log.info('browser_surface_attached', { webContentsId })
      return ChromiumBrowserDriver.attach(contents, {
        kind: 'webview',
        releaseGuest: async () => {
          await withTimeout(
            contents.debugger.sendCommand('Emulation.clearDeviceMetricsOverride'),
            'Emulation.clearDeviceMetricsOverride',
            RELEASE_TIMEOUT_MS,
          )
        },
      })
    },
  })

  setBrowserProfileHost({
    sitePermissions: (partition, origin, change) => browserSitePermissions(electronSession.fromPartition(partition), origin, change),
    discardTemporary: async partition => {
      if (!partition.startsWith(BROWSER_UNSAVED_PARTITION_PREFIX)) return
      const temporary = electronSession.fromPartition(partition)
      revokeBrowserMediaPermissions(temporary)
      await temporary.clearStorageData()
      await temporary.clearCache()
    },
    clearProfile: async (partition) => {
      log.info('browser_profile_cleared', { partition })
      const profileSession = electronSession.fromPartition(requireBrowserPartition(partition))
      revokeBrowserMediaPermissions(profileSession)
      await profileSession.clearStorageData()
    },
    importCookies: async (partition, cookies) => {
      const jar = electronSession.fromPartition(requireBrowserPartition(partition)).cookies
      let imported = 0
      let failed = 0
      for (const cookie of cookies) {
        try {
          await jar.set(electronCookie(cookie))
          imported += 1
        } catch {
          failed += 1
        }
      }
      return { imported, failed }
    },
  })
}

function requireBrowserPartition(partition: string): string {
  if (!partition.startsWith(BROWSER_PARTITION_PREFIX)) {
    throw new Error(`Refusing to touch a session outside the browser profiles: ${partition}`)
  }
  return partition
}

function electronCookie(cookie: BrowserProfileCookie): Electron.CookiesSetDetails {
  const host = cookie.domain.replace(/^\./, '')
  const details: Electron.CookiesSetDetails = {
    url: `${cookie.secure ? 'https' : 'http'}://${host}${cookie.path}`,
    name: cookie.name,
    value: cookie.value,
    path: cookie.path,
    secure: cookie.secure,
    httpOnly: cookie.httpOnly,
    sameSite: cookie.sameSite === 'no_restriction' && !cookie.secure ? 'lax' : cookie.sameSite,
  }
  if (cookie.domain.startsWith('.')) details.domain = cookie.domain
  if (cookie.expiresAt !== undefined) details.expirationDate = cookie.expiresAt
  return details
}
