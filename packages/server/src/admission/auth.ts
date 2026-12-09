import { createHash, createHmac, randomBytes, timingSafeEqual } from 'crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs'
import { join } from 'path'
import { z } from 'zod'
import { createLogger } from '../logger'
import { solusDir } from '../platform/paths'
import { closeDb, getDb } from '../db'
import { hostIdentity } from '../host/host-identity'
import { readAssignedHostId } from '../host/boot-link-code'
import { githubCredentials } from '../providers/github/credentials'
import type { AppAccess, PairedDevice } from '@solus/contracts/host-api'
import { OUTSIDE_APP_IDS, type OutsideAppId } from '@solus/contracts/outside-apps'
import { appApproverSchema, type AppApprover } from './app-sign-in'

const log = createLogger('main', 'auth')

export const SESSION_TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000
export const PAIR_OPEN_ADMIN_TTL_MS = 60 * 1000

interface ServerKeys {
  hostId: string
  signingKey: string
}

interface PairToken {
  token: string
  code: string
  expiresAt: number
}

const serverKeysSchema = z
  .object({
    hostId: z.string().min(1),
    signingKey: z.string().min(1),
  })
  .strict()

let _keys: ServerKeys | null = null
const _activePairTokens = new Map<string, PairToken>()

function loadOrCreateKeys(): ServerKeys {
  if (_keys) return _keys

  const dir = solusDir()
  const file = keysFile()
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true })

  const assignedHostId = readAssignedHostId()
  if (existsSync(file)) {
    try {
      const raw = readFileSync(file, 'utf-8')
      const parsed = serverKeysSchema.safeParse(JSON.parse(raw))
      if (parsed.success) {
        _keys = parsed.data
        return _keys!
      }
    } catch (err) {
      log.warn('server_keys_load_failed', { error: err instanceof Error ? err.message : String(err) })
    }
  }

  _keys = {
    hostId: assignedHostId ?? randomBytes(16).toString('hex'),
    signingKey: randomBytes(32).toString('hex'),
  }
  persistKeys()
  log.info('server_keys_created', { hostId: _keys.hostId })
  return _keys!
}

export function getHostId(): string {
  return loadOrCreateKeys().hostId
}

export function getServerFingerprint(): string {
  return createHash('sha256').update(hostIdentity().publicKey()).digest('hex').slice(0, 8)
}

export function createPairOpenAdminSignature(signingKey: string, timestamp: string, nonce: string): string {
  return createHmac('sha256', signingKey).update(`pair-open:${timestamp}:${nonce}`).digest('hex')
}

export function verifyPairOpenAdminRequest(
  headers: Record<string, string | string[] | undefined>,
  now = Date.now(),
): boolean {
  const timestamp = singleHeader(headers['x-solus-admin-timestamp'])
  const nonce = singleHeader(headers['x-solus-admin-nonce'])
  const signature = singleHeader(headers['x-solus-admin-signature'])
  if (!timestamp || !nonce || !signature) return false
  if (!/^\d+$/.test(timestamp) || !/^[a-f0-9]{64}$/i.test(signature)) return false

  const issuedAt = Number(timestamp)
  if (!Number.isSafeInteger(issuedAt)) return false
  if (Math.abs(now - issuedAt) > PAIR_OPEN_ADMIN_TTL_MS) return false

  const expected = createPairOpenAdminSignature(loadOrCreateKeys().signingKey, timestamp, nonce)
  const sigBuf = Buffer.from(signature, 'hex')
  const expBuf = Buffer.from(expected, 'hex')
  return sigBuf.length === expBuf.length && timingSafeEqual(sigBuf, expBuf)
}

function singleHeader(value: string | string[] | undefined): string {
  if (Array.isArray(value)) return value[0] ?? ''
  return value ?? ''
}

const PAIR_TOKEN_TTL_MS = 5 * 60 * 1000

function createOneTimeToken(ttlMs: number, now: number): PairToken {
  const token = randomBytes(24).toString('base64url')
  const codeNum = parseInt(token.replace(/[^0-9]/g, '').slice(0, 6) || '0', 10) % 1_000_000
  const code = codeNum.toString().padStart(6, '0')
  return { token, code, expiresAt: now + ttlMs }
}

export function generatePairToken(now = Date.now()): PairToken {
  const entry = createOneTimeToken(PAIR_TOKEN_TTL_MS, now)
  _activePairTokens.set(entry.token, entry)
  _activePairTokens.set(`code:${entry.code}`, entry)
  return entry
}

export function consumePairToken(tokenOrCode: string, now = Date.now()): boolean {
  const isCode = /^\d{6}$/.test(tokenOrCode)
  const key = isCode ? `code:${tokenOrCode}` : tokenOrCode
  const entry = _activePairTokens.get(key)
  if (!entry) return false
  _activePairTokens.delete(entry.token)
  _activePairTokens.delete(`code:${entry.code}`)
  return entry.expiresAt >= now
}

export interface SshBootstrapCredential {
  sessionToken: string
  hostId: string
  fingerprint: string
  identityKey: string
}

export function issueSshBootstrapCredential(deviceLabel: string, now = Date.now()): SshBootstrapCredential {
  const keys = loadOrCreateKeys()
  const { token: sessionToken } = issueSessionToken(deviceLabel, now)
  return {
    sessionToken,
    hostId: keys.hostId,
    fingerprint: getServerFingerprint(),
    identityKey: hostIdentity().publicKey(),
  }
}

interface IssuedSessionToken {
  token: string
  deviceId: string
}

export interface PairedSession {
  deviceId: string
  deviceLabel: string
  lastSeenAt: number
}

const LAST_SEEN_WRITE_INTERVAL_MS = 60_000

const pairedRowSchema = z.object({
  device_id: z.string(),
  kind: z.string(),
  label: z.string(),
  paired_at: z.number(),
  last_seen_at: z.number(),
  revoked_at: z.number().nullable(),
})

function hashSessionToken(token: string): string {
  return createHash('sha256').update(token).digest('hex')
}

export function issueSessionToken(deviceLabel: string, now = Date.now()): IssuedSessionToken {
  const deviceId = randomBytes(12).toString('hex')
  const token = randomBytes(32).toString('base64url')
  getDb().prepare(`INSERT INTO host_device (device_id, kind, label, token_hash, paired_at, last_seen_at)
    VALUES (?, 'paired', ?, ?, ?, ?)`).run(deviceId, deviceLabel, hashSessionToken(token), now, now)
  return { token, deviceId }
}

export function verifySessionToken(token: string, now = Date.now()): PairedSession | null {
  if (!token) return null
  const db = getDb()
  const found = db.prepare(`SELECT device_id, kind, label, paired_at, last_seen_at, revoked_at FROM host_device
    WHERE token_hash = ? AND kind = 'paired'`).get(hashSessionToken(token))
  if (!found) return null
  const row = pairedRowSchema.parse(found)
  if (row.revoked_at !== null) return null
  if (now - row.last_seen_at > SESSION_TOKEN_TTL_MS) return null
  let lastSeenAt = row.last_seen_at
  if (now - lastSeenAt >= LAST_SEEN_WRITE_INTERVAL_MS) {
    db.prepare('UPDATE host_device SET last_seen_at = ? WHERE device_id = ?').run(now, row.device_id)
    lastSeenAt = now
  }
  return { deviceId: row.device_id, deviceLabel: row.label, lastSeenAt }
}

export function revokeSessionToken(token: string): boolean {
  const found = getDb().prepare(`SELECT device_id FROM host_device WHERE token_hash = ? AND kind = 'paired'`).get(hashSessionToken(token))
  if (!found) return false
  revokeDevice(z.object({ device_id: z.string() }).parse(found).device_id)
  return true
}

export function refreshSessionToken(token: string, now = Date.now()): string | null {
  const session = verifySessionToken(token, now)
  if (!session) return null
  if (session.lastSeenAt !== now) getDb().prepare('UPDATE host_device SET last_seen_at = ? WHERE device_id = ?').run(now, session.deviceId)
  return token
}

export function listPairedDevices(): PairedDevice[] {
  const rows = z.array(pairedRowSchema.extend({ app_id: z.string().nullable(), app_access: z.string().nullable() })).parse(getDb().prepare(`SELECT device_id, kind, label, paired_at, last_seen_at, revoked_at, app_id, app_access
    FROM host_device WHERE kind IN ('paired', 'app') ORDER BY revoked_at IS NOT NULL, last_seen_at DESC, device_id`).all())
  return rows.map((row) => {
    const device: PairedDevice = { deviceId: row.device_id, deviceLabel: row.label, pairedAt: row.paired_at, lastSeenAt: row.last_seen_at, revokedAt: row.revoked_at }
    const app = appOfRow(row.app_id, row.app_access)
    if (row.kind === 'app' && app) device.app = app
    return device
  })
}

const appAccessSchema = z.enum(['read', 'write', 'full'])
const appRowSchema = pairedRowSchema.extend({ app_id: z.enum(OUTSIDE_APP_IDS), app_access: appAccessSchema, approved_by: z.string() })

function appOfRow(appId: string | null, access: string | null): { access: AppAccess; appId: OutsideAppId } | null {
  const parsedAccess = appAccessSchema.safeParse(access)
  const parsedApp = z.enum(OUTSIDE_APP_IDS).safeParse(appId)
  return parsedAccess.success && parsedApp.success ? { access: parsedAccess.data, appId: parsedApp.data } : null
}

export function issueAppToken(appLabel: string, appId: OutsideAppId, access: AppAccess, approver: AppApprover, now = Date.now()): IssuedSessionToken {
  const deviceId = randomBytes(12).toString('hex')
  const token = randomBytes(32).toString('base64url')
  getDb().prepare(`INSERT INTO host_device (device_id, kind, label, token_hash, paired_at, last_seen_at, app_id, app_access, approved_by)
    VALUES (?, 'app', ?, ?, ?, ?, ?, ?, ?)`).run(deviceId, appLabel, hashSessionToken(token), now, now, appId, access, JSON.stringify(approver))
  return { token, deviceId }
}

export interface AppGrant extends PairedSession {
  appId: OutsideAppId
  access: AppAccess
  approver: AppApprover
}

export function verifyAppToken(token: string, now = Date.now()): AppGrant | null {
  if (!token) return null
  const db = getDb()
  const found = db.prepare(`SELECT device_id, kind, label, paired_at, last_seen_at, revoked_at, app_id, app_access, approved_by FROM host_device
    WHERE token_hash = ? AND kind = 'app'`).get(hashSessionToken(token))
  const row = appRowSchema.safeParse(found)
  if (!row.success || row.data.revoked_at !== null || now - row.data.last_seen_at > SESSION_TOKEN_TTL_MS) return null
  const approver = appApproverSchema.safeParse(JSON.parse(row.data.approved_by))
  if (!approver.success) return null
  const firstCall = row.data.last_seen_at === row.data.paired_at
  if (firstCall || now - row.data.last_seen_at >= LAST_SEEN_WRITE_INTERVAL_MS) db.prepare('UPDATE host_device SET last_seen_at = ? WHERE device_id = ?').run(now, row.data.device_id)
  return { deviceId: row.data.device_id, deviceLabel: row.data.label, lastSeenAt: now, appId: row.data.app_id, access: row.data.app_access, approver: approver.data }
}

export function revokeAppToken(token: string): boolean {
  const found = getDb().prepare(`SELECT device_id FROM host_device WHERE token_hash = ? AND kind = 'app'`).get(hashSessionToken(token))
  if (!found) return false
  revokeDevice(z.object({ device_id: z.string() }).parse(found).device_id)
  return true
}

export function isDeviceRevoked(deviceId: string): boolean {
  return Boolean(getDb().prepare('SELECT 1 FROM host_device WHERE device_id = ? AND revoked_at IS NOT NULL').get(deviceId))
}

export function revokeDevice(deviceId: string, kind: 'grant' | 'host' = 'grant', now = Date.now()): void {
  getDb().prepare(`INSERT INTO host_device (device_id, kind, revoked_at) VALUES (?, ?, ?)
    ON CONFLICT(device_id) DO UPDATE SET revoked_at = COALESCE(host_device.revoked_at, excluded.revoked_at)`).run(deviceId, kind, now)
  try {
    githubCredentials().revokeDelegation(deviceId)
  } catch (err) {
    log.warn('delegated_credential_clear_failed', { error: err instanceof Error ? err.message : String(err) })
  }
}

export function resetAuthStateForTests(): void {
  _keys = null
  _activePairTokens.clear()
  closeDb()
}

function persistKeys(): void {
  const dir = solusDir()
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
  writeFileSync(keysFile(), JSON.stringify(loadOrCreateKeys(), null, 2), { mode: 0o600 })
}

function keysFile(): string {
  return join(solusDir(), 'server-keys.json')
}
