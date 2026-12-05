import { closeSync, fstatSync, openSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { BrowserCookieSkipCounts } from '@solus/contracts/browser-types'
import type { BrowserProfileCookie } from './surface-driver'
import { emptySkips, type CookieRead, type CookieSourceDirectory } from './cookie-sources'


const FULL_DISK_ACCESS_REASON = 'Needs Full Disk Access.'
export const FULL_DISK_ACCESS_SETTINGS_URL =
  'x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles'

const MAC_EPOCH_OFFSET_SECONDS = 978_307_200

const FLAG_SECURE = 0x1
const FLAG_HTTP_ONLY = 0x4

const PAGE_HEADER = 0x0000_0100

function storeCandidates(): string[] {
  const home = homedir()
  return [
    join(home, 'Library', 'Containers', 'com.apple.Safari', 'Data', 'Library', 'Cookies', 'Cookies.binarycookies'),
    join(home, 'Library', 'Cookies', 'Cookies.binarycookies'),
  ]
}

interface ProbeResult {
  path: string
  lastUsedAt?: number
  unavailable?: string
}

function probe(path: string): ProbeResult | null {
  let handle: number | undefined
  try {
    handle = openSync(path, 'r')
    return { path, lastUsedAt: fstatSync(handle).mtimeMs }
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code === 'EPERM' || code === 'EACCES') {
      return { path, unavailable: FULL_DISK_ACCESS_REASON }
    }
    return null
  } finally {
    if (handle !== undefined) closeSync(handle)
  }
}

export function safariProfiles(): CookieSourceDirectory[] {
  if (process.platform !== 'darwin') return []
  for (const candidate of storeCandidates()) {
    const found = probe(candidate)
    if (!found) continue
    const directory: CookieSourceDirectory = {
      id: 'safari:default',
      browser: 'safari',
      label: 'Safari',
      storePath: found.path,
    }
    if (found.lastUsedAt !== undefined) directory.lastUsedAt = found.lastUsedAt
    if (found.unavailable) {
      directory.unavailable = found.unavailable
      directory.accessSettingsUrl = FULL_DISK_ACCESS_SETTINGS_URL
    }
    return [directory]
  }
  return []
}

export function readSafariCookies(directory: CookieSourceDirectory): CookieRead {
  const skipped = emptySkips()
  const cookies: BrowserProfileCookie[] = []
  const nowSeconds = Math.floor(Date.now() / 1000)
  let read = 0

  let file: Buffer
  try {
    file = readFileSync(directory.storePath)
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code === 'EPERM' || code === 'EACCES') {
      throw new Error('macOS refused to open Safari’s cookies. Allow Solus under Full Disk Access, then try again.')
    }
    throw error
  }

  for (const raw of parseBinaryCookies(file)) {
    read += 1
    const cookie = importableCookie(raw, nowSeconds, skipped)
    if (cookie) cookies.push(cookie)
  }

  return { cookies, read, skipped }
}

export function countSafariCookies(directory: CookieSourceDirectory): number {
  return readSafariCookies(directory).cookies.length
}

interface SafariCookie {
  domain: string
  name: string
  path: string
  value: string
  secure: boolean
  httpOnly: boolean
  expiresAt: number
}

function parseBinaryCookies(file: Buffer): SafariCookie[] {
  if (file.length < 8 || file.subarray(0, 4).toString('ascii') !== 'cook') return []
  const pageCount = file.readUInt32BE(4)
  if (pageCount === 0 || 8 + pageCount * 4 > file.length) return []

  const sizes: number[] = []
  for (let index = 0; index < pageCount; index += 1) sizes.push(file.readUInt32BE(8 + index * 4))

  const cookies: SafariCookie[] = []
  let offset = 8 + pageCount * 4
  for (const size of sizes) {
    if (size <= 0 || offset + size > file.length) break
    readPage(file.subarray(offset, offset + size), cookies)
    offset += size
  }
  return cookies
}

function readPage(page: Buffer, into: SafariCookie[]): void {
  if (page.length < 8 || page.readUInt32BE(0) !== PAGE_HEADER) return
  const count = page.readUInt32LE(4)
  if (count === 0 || 8 + count * 4 > page.length) return
  for (let index = 0; index < count; index += 1) {
    const at = page.readUInt32LE(8 + index * 4)
    if (at + 56 > page.length) continue
    const cookie = readCookie(page.subarray(at))
    if (cookie) into.push(cookie)
  }
}

function readCookie(block: Buffer): SafariCookie | null {
  const size = block.readUInt32LE(0)
  if (size < 56 || size > block.length) return null
  const record = block.subarray(0, size)
  const flags = record.readUInt32LE(8)
  const domain = readString(record, record.readUInt32LE(16))
  const name = readString(record, record.readUInt32LE(20))
  const path = readString(record, record.readUInt32LE(24))
  const value = readString(record, record.readUInt32LE(28))
  if (domain === null || name === null || path === null || value === null) return null
  const expiry = record.readDoubleLE(40)
  return {
    domain,
    name,
    path,
    value,
    secure: (flags & FLAG_SECURE) !== 0,
    httpOnly: (flags & FLAG_HTTP_ONLY) !== 0,
    expiresAt: Number.isFinite(expiry) ? Math.floor(expiry + MAC_EPOCH_OFFSET_SECONDS) : 0,
  }
}

function readString(record: Buffer, at: number): string | null {
  if (at < 56 || at >= record.length) return null
  const end = record.indexOf(0, at)
  if (end === -1) return null
  return record.subarray(at, end).toString('utf8')
}

function importableCookie(
  raw: SafariCookie,
  nowSeconds: number,
  skipped: BrowserCookieSkipCounts,
): BrowserProfileCookie | null {
  if (!raw.name || !raw.domain) {
    skipped.unsupported += 1
    return null
  }
  if (raw.expiresAt > 0 && raw.expiresAt <= nowSeconds) {
    skipped.expired += 1
    return null
  }
  const cookie: BrowserProfileCookie = {
    name: raw.name,
    value: raw.value,
    domain: raw.domain,
    path: raw.path || '/',
    secure: raw.secure,
    httpOnly: raw.httpOnly,
    sameSite: 'lax',
  }
  if (raw.expiresAt > 0) cookie.expiresAt = raw.expiresAt
  return cookie
}
