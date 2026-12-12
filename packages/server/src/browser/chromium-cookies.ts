import { execFile } from 'node:child_process'
import { createDecipheriv, createHash, pbkdf2Sync } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { isAbsolute, join } from 'node:path'
import { promisify } from 'node:util'
import { z } from 'zod'
import type { BrowserCookieSkipCounts } from '@solus/contracts/browser-types'
import type { BrowserProfileCookie } from './surface-driver'
import {
  emptySkips,
  homeCandidates,
  withCopiedStore,
  type CookieRead,
  type CookieSourceDirectory,
} from './cookie-sources'


const KEYCHAIN_TIMEOUT_MS = 60_000

const NOT_A_USER_PROFILE = new Set(['Guest Profile', 'System Profile'])

const KEY_SALT = 'saltysalt'
const KEY_LENGTH = 16
const MACOS_ITERATIONS = 1003
const LINUX_ITERATIONS = 1
const LINUX_FALLBACK_PASSWORD = 'peanuts'
const IV = Buffer.alloc(16, ' ')

const SAME_SITE_BY_CODE = new Map<number, BrowserProfileCookie['sameSite']>([
  [0, 'no_restriction'],
  [1, 'lax'],
  [2, 'strict'],
])

const WEBKIT_EPOCH_OFFSET_SECONDS = 11_644_473_600

const execFileAsync = promisify(execFile)

function linuxChromeRoot(): string {
  const configHome = [process.env.CHROME_CONFIG_HOME, process.env.XDG_CONFIG_HOME]
    .find((candidate) => !!candidate && isAbsolute(candidate))
  return join(configHome ?? join(homedir(), '.config'), 'google-chrome')
}

export function chromeRoots(): string[] {
  const roots = homeCandidates({
    darwin: [join('Library', 'Application Support', 'Google', 'Chrome')],
    win32: [join('Google', 'Chrome', 'User Data')],
    linux: [join('.var', 'app', 'com.google.Chrome', 'config', 'google-chrome')],
  })
  if (process.platform === 'darwin' || process.platform === 'win32') return roots
  return [linuxChromeRoot(), ...roots]
}

const infoCacheSchema = z.object({
  profile: z.object({
    info_cache: z.record(z.string(), z.object({ name: z.string().optional() })).default({}),
  }).optional(),
})

export function chromeProfileNames(root: string): Map<string, string> {
  const names = new Map<string, string>()
  try {
    const parsed = infoCacheSchema.safeParse(JSON.parse(readFileSync(join(root, 'Local State'), 'utf8')))
    if (!parsed.success) return names
    for (const [directory, entry] of Object.entries(parsed.data.profile?.info_cache ?? {})) {
      if (entry.name) names.set(directory, entry.name)
    }
  } catch {
  }
  return names
}

function platformBlock(): string | null {
  if (process.platform !== 'win32') return null
  return 'Chrome on Windows does not share its cookie key. Use Firefox, or sign in inside Solus.'
}

export function chromiumProfiles(): CookieSourceDirectory[] {
  const found: CookieSourceDirectory[] = []
  const blocked = platformBlock()
  for (const root of chromeRoots()) {
    if (!existsSync(root)) continue
    const names = chromeProfileNames(root)
    let entries: string[]
    try {
      entries = readdirSync(root)
    } catch {
      continue
    }
    for (const entry of entries) {
      if (NOT_A_USER_PROFILE.has(entry)) continue
      const storePath = join(root, entry, 'Cookies')
      const networkPath = join(root, entry, 'Network', 'Cookies')
      const path = existsSync(networkPath) ? networkPath : existsSync(storePath) ? storePath : null
      if (!path) continue
      const id = `chrome:${entry}`
      if (found.some((candidate) => candidate.id === id)) continue
      const directory: CookieSourceDirectory = {
        id,
        browser: 'chrome',
        label: `Chrome — ${names.get(entry) ?? entry}`,
        storePath: path,
      }
      if (blocked) directory.unavailable = blocked
      else if (process.platform === 'darwin') {
        directory.unlockPrompt = 'macOS will ask for your keychain password once.'
      }
      try {
        directory.lastUsedAt = statSync(path).mtimeMs
      } catch {
      }
      found.push(directory)
    }
  }
  return found
}

export async function chromiumCookieKey(): Promise<Buffer> {
  if (process.platform === 'darwin') {
    let password: string
    try {
      const { stdout } = await execFileAsync(
        '/usr/bin/security',
        ['find-generic-password', '-w', '-s', 'Chrome Safe Storage', '-a', 'Chrome'],
        { timeout: KEYCHAIN_TIMEOUT_MS },
      )
      password = stdout.trim()
    } catch {
      throw new Error('macOS did not allow access to Chrome’s keychain item. Try again and choose Allow.')
    }
    if (!password) throw new Error('The Chrome keychain item is empty on this host.')
    return pbkdf2Sync(password, KEY_SALT, MACOS_ITERATIONS, KEY_LENGTH, 'sha1')
  }
  return pbkdf2Sync(LINUX_FALLBACK_PASSWORD, KEY_SALT, LINUX_ITERATIONS, KEY_LENGTH, 'sha1')
}

export function decryptChromiumValue(
  encrypted: Buffer,
  key: Buffer,
  hostKey: string,
): string | null {
  if (encrypted.length <= 3) return null
  if (encrypted.subarray(0, 3).toString('ascii') !== 'v10') return null
  let plaintext: Buffer
  try {
    const decipher = createDecipheriv('aes-128-cbc', key, IV)
    plaintext = Buffer.concat([decipher.update(encrypted.subarray(3)), decipher.final()])
  } catch {
    return null
  }
  const hostHash = createHash('sha256').update(hostKey).digest()
  if (plaintext.length >= hostHash.length && plaintext.subarray(0, hostHash.length).equals(hostHash)) {
    plaintext = plaintext.subarray(hostHash.length)
  }
  return plaintext.toString('utf8')
}

const metadataRowSchema = z.object({
  name: z.string(),
  host_key: z.string(),
  path: z.string(),
  expires_seconds: z.number(),
  is_secure: z.number(),
  is_httponly: z.number(),
  samesite: z.number(),
  is_persistent: z.number(),
  top_frame_site_key: z.string().default(''),
})

const cookieRowSchema = metadataRowSchema.extend({
  value: z.string(),
  encrypted_value: z.union([z.instanceof(Uint8Array), z.null()]).default(null),
})


const METADATA_COLUMNS =
  'name, host_key, path, expires_utc / 1000000 AS expires_seconds, is_secure, is_httponly, samesite, is_persistent, top_frame_site_key'

export function readChromiumCookies(directory: CookieSourceDirectory, key: Buffer): CookieRead {
  const skipped = emptySkips()
  const cookies: BrowserProfileCookie[] = []
  const nowSeconds = Math.floor(Date.now() / 1000)
  let read = 0

  withCopiedStore(directory.storePath, (db) => {
    for (const raw of db.prepare(`SELECT ${METADATA_COLUMNS}, value, encrypted_value FROM cookies`).all()) {
      read += 1
      const parsed = cookieRowSchema.safeParse(raw)
      if (!parsed.success) {
        skipped.unsupported += 1
        continue
      }
      const cookie = importableCookie(parsed.data, key, nowSeconds, skipped)
      if (cookie) cookies.push(cookie)
    }
  })

  return { cookies, read, skipped }
}

export function countChromiumCookies(directory: CookieSourceDirectory): number {
  const nowSeconds = Math.floor(Date.now() / 1000)
  let count = 0
  withCopiedStore(directory.storePath, (db) => {
    for (const raw of db.prepare(`SELECT ${METADATA_COLUMNS} FROM cookies`).all()) {
      const parsed = metadataRowSchema.safeParse(raw)
      if (parsed.success && !rejection(parsed.data, nowSeconds)) count += 1
    }
  })
  return count
}

function rejection(
  row: z.output<typeof metadataRowSchema>,
  nowSeconds: number,
): keyof BrowserCookieSkipCounts | null {
  if (row.top_frame_site_key) return 'partitioned'
  if (!row.name || !row.host_key) return 'unsupported'
  if (row.is_persistent !== 0 && row.expires_seconds > 0) {
    const expiresAt = row.expires_seconds - WEBKIT_EPOCH_OFFSET_SECONDS
    if (expiresAt <= nowSeconds) return 'expired'
  }
  return null
}

function importableCookie(
  row: z.output<typeof cookieRowSchema>,
  key: Buffer,
  nowSeconds: number,
  skipped: BrowserCookieSkipCounts,
): BrowserProfileCookie | null {
  const rejected = rejection(row, nowSeconds)
  if (rejected) {
    skipped[rejected] += 1
    return null
  }
  let value = row.value
  if (!value && row.encrypted_value && row.encrypted_value.length > 0) {
    const opened = decryptChromiumValue(Buffer.from(row.encrypted_value), key, row.host_key)
    if (opened === null) {
      skipped.encrypted += 1
      return null
    }
    value = opened
  }
  const cookie: BrowserProfileCookie = {
    name: row.name,
    value,
    domain: row.host_key,
    path: row.path || '/',
    secure: row.is_secure !== 0,
    httpOnly: row.is_httponly !== 0,
    sameSite: SAME_SITE_BY_CODE.get(row.samesite) ?? 'lax',
  }
  if (row.is_persistent !== 0 && row.expires_seconds > 0) {
    cookie.expiresAt = row.expires_seconds - WEBKIT_EPOCH_OFFSET_SECONDS
  }
  return cookie
}
