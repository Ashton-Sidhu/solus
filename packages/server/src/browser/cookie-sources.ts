import { copyFileSync, existsSync, mkdtempSync, rmSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type {
  BrowserCookieBrowser,
  BrowserCookieSkipCounts,
  BrowserCookieSource,
  BrowserCookieSourceScan,
} from '@solus/contracts/browser-types'
import { createLogger } from '../logger'
import { openExternal } from '../platform/opener'
import type { BrowserProfileCookie } from './surface-driver'
import {
  chromiumCookieKey,
  chromiumProfiles,
  countChromiumCookies,
  readChromiumCookies,
} from './chromium-cookies'
import { countFirefoxCookies, firefoxProfiles, readFirefoxCookies } from './firefox-cookies'
import { countSafariCookies, readSafariCookies, safariProfiles } from './safari-cookies'


const log = createLogger('browser', 'cookie-sources.ts')

export interface CookieSourceDirectory {
  id: string
  browser: BrowserCookieBrowser
  label: string
  storePath: string
  lastUsedAt?: number
  unavailable?: string
  accessSettingsUrl?: string
  unlockPrompt?: string
}

export interface CookieRead {
  cookies: BrowserProfileCookie[]
  read: number
  skipped: BrowserCookieSkipCounts
}

export function emptySkips(): BrowserCookieSkipCounts {
  return { expired: 0, partitioned: 0, container: 0, encrypted: 0, unsupported: 0 }
}

export function homeCandidates(paths: { darwin: string[]; win32: string[]; linux: string[] }): string[] {
  const home = homedir()
  const parts = process.platform === 'darwin'
    ? paths.darwin
    : process.platform === 'win32' ? paths.win32 : paths.linux
  if (process.platform === 'win32') {
    const roots = [process.env.LOCALAPPDATA, process.env.APPDATA].filter((root): root is string => !!root)
    return parts.flatMap((part) => roots.map((root) => join(root, part)))
  }
  return parts.map((part) => join(home, part))
}

export function withCopiedStore(sourcePath: string, use: (db: DatabaseSync) => void): void {
  const scratch = mkdtempSync(join(tmpdir(), 'solus-cookie-read-'))
  let db: DatabaseSync | null = null
  try {
    const copyPath = join(scratch, 'store.sqlite')
    copyFileSync(sourcePath, copyPath)
    for (const suffix of ['-wal', '-shm']) {
      const journal = `${sourcePath}${suffix}`
      if (existsSync(journal)) copyFileSync(journal, `${copyPath}${suffix}`)
    }
    db = new DatabaseSync(copyPath)
    use(db)
  } finally {
    db?.close()
    rmSync(scratch, { recursive: true, force: true })
  }
}

function allProfiles(): CookieSourceDirectory[] {
  return [...firefoxProfiles(), ...chromiumProfiles(), ...safariProfiles()]
}

export function discoverCookieSources(): BrowserCookieSourceScan {
  const directories = allProfiles()
  if (directories.length === 0) {
    return {
      supported: false,
      unavailable: 'No Firefox, Chrome, or Safari profile on this host.',
      sources: [],
    }
  }
  const sources = directories.map(sourceOf)
  sources.sort((a, b) => (b.lastUsedAt ?? 0) - (a.lastUsedAt ?? 0))
  return { supported: true, sources }
}

function sourceOf(directory: CookieSourceDirectory): BrowserCookieSource {
  const source: BrowserCookieSource = {
    id: directory.id,
    label: directory.label,
    browser: directory.browser,
    importable: directory.unavailable ? 0 : countCookies(directory),
  }
  if (directory.lastUsedAt !== undefined) source.lastUsedAt = Math.round(directory.lastUsedAt)
  if (directory.unavailable) source.unavailable = directory.unavailable
  if (directory.accessSettingsUrl) source.canRequestAccess = true
  if (directory.unlockPrompt) source.unlockPrompt = directory.unlockPrompt
  return source
}

export async function requestCookieAccess(sourceId: string): Promise<void> {
  const directory = allProfiles().find((candidate) => candidate.id === sourceId)
  if (!directory) throw new Error(`No browser profile ${sourceId} on this host.`)
  if (!directory.accessSettingsUrl) {
    throw new Error(`${directory.label} does not need access granted on this host.`)
  }
  await openExternal(directory.accessSettingsUrl)
}

export function resolveCookieSource(sourceId: string): CookieSourceDirectory {
  const directory = allProfiles().find((candidate) => candidate.id === sourceId)
  if (!directory) throw new Error(`No browser profile ${sourceId} on this host.`)
  if (directory.unavailable) throw new Error(directory.unavailable)
  return directory
}

export async function readCookieSource(directory: CookieSourceDirectory): Promise<CookieRead> {
  if (directory.browser === 'firefox') return readFirefoxCookies(directory)
  if (directory.browser === 'safari') return readSafariCookies(directory)
  return readChromiumCookies(directory, await chromiumCookieKey())
}

function countCookies(directory: CookieSourceDirectory): number {
  try {
    if (directory.browser === 'firefox') return countFirefoxCookies(directory)
    if (directory.browser === 'safari') return countSafariCookies(directory)
    return countChromiumCookies(directory)
  } catch (error) {
    log.warn('browser_cookie_source_unreadable', {
      browser: directory.browser,
      message: error instanceof Error ? error.message : String(error),
    })
    return 0
  }
}
