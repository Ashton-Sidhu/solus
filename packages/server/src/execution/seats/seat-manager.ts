import { privateProviderInstances } from './provider-instances'
import { captureActingScope } from '../../connection-credentials/acting-scope'
import { chmodSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { join, sep } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { organizationCredentialVariables } from '@solus/contracts/policy'
import type { AgentId } from '@solus/contracts/types'
import { googleApiKeySchema, type AntigravityCredential, HOST_LOGIN_SEAT, SEAT_PROVIDERS, SEAT_REQUIRED_CODE, seatLoginEndsSoon, seatProviderSchema, type Seat, type SeatChangedEvent, type SeatProvider, type SeatStatus } from '@solus/contracts/seats'
import { parseUserKey, userKey, type UserId } from '@solus/contracts/user'
import { createLogger } from '../../logger'
import { solusDir } from '../../platform/paths'
import { memberFolderFor, recordedMemberFolder } from '../../host/member-folders'
import { hostClaudeDir, hostCodexHome, providerLoginConnected, readClaudeLogin, type ClaudeLoginFacts, type ReadClaudeLogin } from './seat-login'
import { cloudOrganizationId, hasManagedCompute } from '../../host/machine-kind'
import { hostPolicies } from '../../host/policy/host-policy-store'
import { AGENT_LABELS } from '@solus/contracts/types'
import { ANTIGRAVITY_ADC_FILE, ANTIGRAVITY_APP_DATA_DIR, ANTIGRAVITY_OAUTH_TOKEN_FILE, ANTIGRAVITY_SIGN_IN_FILE, ANTIGRAVITY_TOKEN_FILE, antigravitySignedIn, antigravitySignInRecord, hostAntigravityProfile, type AntigravityAuth } from '../agents/acp/antigravity-auth'
import { managedPath } from '../agents/acp/antigravity-turn-outcome'
import { ANTIGRAVITY_BROWSER_MARKER } from './antigravity-enterprise-sign-in'
import { identityFor } from './acting-identity'
import { linkDirectory, linksTo } from './home-links'
import { applyMemberFiles, type MemberFileChange } from './member-files'
import { memberUsers } from '../../host/member-users'
import type { LaunchOptions, ProcessUser } from '../../cli-env'

const log = createLogger('main', 'seat-manager')


const SCHEMA = `
CREATE TABLE IF NOT EXISTS provider_seat (
  user_id TEXT NOT NULL,
  provider TEXT NOT NULL CHECK (provider IN ('claude-code', 'codex', 'antigravity')),
  state TEXT NOT NULL CHECK (state IN ('connecting', 'connected', 'expired')),
  method TEXT CHECK (method IN ('login', 'token')),
  error TEXT,
  connected_at INTEGER,
  last_used_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, provider)
);
`

const seatRowSchema = z.object({
  user_id: z.string(),
  provider: seatProviderSchema,
  state: z.enum(['connecting', 'connected', 'expired']),
  method: z.enum(['login', 'token']).nullable(),
  error: z.string().nullable(),
  connected_at: z.number().nullable(),
  last_used_at: z.number(),
  updated_at: z.number(),
})
type SeatRow = z.infer<typeof seatRowSchema>

const HOST_LOGIN_ROW_ID = '@host-login'
const LEGACY_HOST_LOGIN_ROW_ID = 'host-owner'

export function seatKey(seat: Seat): string {
  return seat.kind === 'host-login' ? HOST_LOGIN_ROW_ID : userKey(seat.userId)
}

function rowKey(seat: Seat, provider: SeatProvider): string {
  return `${seatKey(seat)}\u0000${provider}`
}

const seatUserIdSchema = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/)

export const SEAT_IDLE_REMOVAL_MS = 30 * 24 * 60 * 60 * 1000

const adcSchema = z.looseObject({ type: z.enum(['authorized_user', 'service_account', 'external_account', 'impersonated_service_account']) })

interface AntigravityCredentialFiles {
  files: MemberFileChange[]
  auth: AntigravityAuth
}

function antigravityCredentialFiles(home: string, token: string, credential: AntigravityCredential): AntigravityCredentialFiles {
  const text = token.trim()
  if (credential.method === 'gemini-api-key') {
    if (!googleApiKeySchema.safeParse(text).success) throw new Error('Paste a Gemini API key.')
    return { files: [], auth: { method: 'gemini-api-key', apiKey: text } }
  }
  const { gcpProject, gcpLocation } = credential
  let adc: z.infer<typeof adcSchema> | null = null
  try { adc = adcSchema.parse(JSON.parse(text)) } catch { adc = null }
  if (adc) {
    return {
      files: [{ kind: 'write', path: join(home, ANTIGRAVITY_ADC_FILE), content: `${JSON.stringify(adc)}\n`, mode: 0o600 }],
      auth: { method: 'agent-platform', gcpProject, gcpLocation },
    }
  }
  if (!googleApiKeySchema.safeParse(text).success) throw new Error('Paste a Google Cloud API key, or the contents of your application_default_credentials.json file.')
  return { files: [{ kind: 'remove', path: join(home, ANTIGRAVITY_ADC_FILE) }], auth: { method: 'agent-platform', apiKey: text, gcpProject, gcpLocation } }
}

export const CLAUDE_TOKEN_FILE = 'solus-seat-token'
export const CLAUDE_CREDENTIALS_FILE = '.credentials.json'
export const CODEX_AUTH_FILE = 'auth.json'

const SEAT_FOLDERS = {
  'claude-code': 'claude',
  codex: 'codex',
  antigravity: 'antigravity',
} as const satisfies Record<SeatProvider, string>

const LOGIN_FILES = {
  'claude-code': CLAUDE_CREDENTIALS_FILE,
  codex: CODEX_AUTH_FILE,
  antigravity: ANTIGRAVITY_SIGN_IN_FILE,
} as const satisfies Record<SeatProvider, string>

const CREDENTIAL_FILES = {
  'claude-code': [CLAUDE_CREDENTIALS_FILE, CLAUDE_TOKEN_FILE],
  codex: [CODEX_AUTH_FILE],
  antigravity: [
    ANTIGRAVITY_TOKEN_FILE,
    ANTIGRAVITY_OAUTH_TOKEN_FILE,
    join(ANTIGRAVITY_APP_DATA_DIR, 'cache', 'acp-auth-state.json'),
    ANTIGRAVITY_SIGN_IN_FILE,
    ANTIGRAVITY_ADC_FILE,
  ],
} as const satisfies Record<SeatProvider, readonly string[]>

export class SeatRequiredError extends Error {
  readonly code = SEAT_REQUIRED_CODE

  constructor(readonly provider: SeatProvider, readonly state: 'none' | 'connecting' | 'expired') {
    super(state === 'expired'
      ? `Your ${seatProviderLabel(provider)} login on this host expired. Reconnect it to continue.`
      : `Connect your ${seatProviderLabel(provider)} account on this host to run a turn.`)
    this.name = 'SeatRequiredError'
  }
}

export function seatProviderLabel(provider: SeatProvider): string {
  return AGENT_LABELS[provider]
}


export interface TurnSeat {
  seat: Seat
  provider: SeatProvider
  home: string
  envToken?: string
  geminiApiKey?: string
  launch?: LaunchOptions
}

export type SeatResolver = (provider: AgentId) => Promise<TurnSeat | null>

export interface SeatStore {
  onChanged(listener: (event: SeatChangedEvent) => void): () => void
  list(seat: Seat): Promise<SeatStatus[]>
  status(seat: Seat, provider: SeatProvider): Promise<SeatStatus>
  claudeLogin(seat: Seat): Promise<ClaudeLoginFacts | null>
  resolveForTurn(seat: Seat, provider: AgentId, geminiApiKey?: string): Promise<TurnSeat | null>
  needsConnection(seat: Seat, provider: AgentId): Promise<boolean>
  connectedSeat(seat: Seat, provider: SeatProvider): TurnSeat | null
  homeFor(seat: Seat, provider: SeatProvider): string
  homePathOf(seat: Seat, provider: SeatProvider): string
  shimBinDir(): string
  markConnecting(seat: Seat, provider: SeatProvider): Promise<SeatStatus>
  markConnected(seat: Seat, provider: SeatProvider, method: 'login' | 'token', antigravity?: AntigravityAuth): Promise<SeatStatus>
  markFailed(seat: Seat, provider: SeatProvider, error: string): Promise<SeatStatus>
  markExpired(seat: Seat, provider: SeatProvider, error: string): Promise<SeatStatus>
  storeToken(seat: Seat, provider: SeatProvider, token: string, antigravity?: AntigravityCredential): Promise<SeatStatus>
  disconnect(seat: Seat, provider: SeatProvider): Promise<SeatStatus>
  remove(userId: UserId, provider?: SeatProvider): Promise<number>
  sweep(maxIdleMs?: number): Promise<number>
}


export function isSeatProvider(provider: AgentId): provider is SeatProvider {
  return seatProviderSchema.safeParse(provider).success
}

function hasPrivateRuntime(provider: SeatProvider): boolean {
  const personKey = captureActingScope()?.personKey
  if (!personKey) return false
  return privateProviderInstances().snapshot(personKey).instances.some((instance) =>
    instance.provider === provider && (instance.id !== provider || !!instance.homePath || !!instance.shadowHomePath || instance.environment.length > 0))
}

export interface SeatManagerDeps {
  db: DatabaseSync
  seatsRoot?: string
  hostClaudeDir?: string
  hostCodexHome?: string
  hostAntigravityProfile?: string
  hostLoginConnected?: (provider: SeatProvider) => Promise<boolean>
  memberLoginConnected?: (provider: SeatProvider, home: string) => Promise<boolean>
  readClaudeLogin?: ReadClaudeLogin
  refusesClaudeToken?: () => boolean
  organizationCredentialVariables?: (provider: SeatProvider) => readonly string[]
  now?: () => number
}

const CLAUDE_LOGIN_READ_TTL_MS = 5 * 60_000

export class SeatManager implements SeatStore {
  readonly seatsRoot: string
  private readonly hostClaudeDir: string
  private readonly hostCodexHome: string
  private readonly hostAntigravityProfile: string
  private readonly hostLoginConnected: (provider: SeatProvider) => Promise<boolean>
  private readonly memberLoginConnected: (provider: SeatProvider, home: string) => Promise<boolean>
  private readonly listeners = new Set<(event: SeatChangedEvent) => void>()
  private readonly rows = new Map<string, SeatRow | null>()
  private readonly claudeLogins = new Map<string, { readAt: number; facts: Promise<ClaudeLoginFacts | null> }>()
  private readonly claudeLoginNotes = new Map<string, string>()
  private organizationCredentialNote = ''
  constructor(private readonly deps: SeatManagerDeps) {
    deps.db.exec(SCHEMA)
    allowEverySeatProvider(deps.db)
    deps.db.prepare('UPDATE OR IGNORE provider_seat SET user_id = ? WHERE user_id = ?').run(HOST_LOGIN_ROW_ID, LEGACY_HOST_LOGIN_ROW_ID)
    deps.db.prepare('DELETE FROM provider_seat WHERE user_id = ?').run(LEGACY_HOST_LOGIN_ROW_ID)
    this.seatsRoot = deps.seatsRoot ?? `${solusDir()}-seats`
    this.hostClaudeDir = deps.hostClaudeDir ?? hostClaudeDir()
    this.hostCodexHome = deps.hostCodexHome ?? hostCodexHome()
    this.hostAntigravityProfile = deps.hostAntigravityProfile ?? hostAntigravityProfile()
    this.hostLoginConnected = deps.hostLoginConnected ?? (async (provider) => {
      if (provider !== 'claude-code') return providerLoginConnected(provider, null)
      const facts = await this.claudeLogin(HOST_LOGIN_SEAT)
      return facts ? facts.loggedIn : providerLoginConnected(provider, null)
    })
    this.memberLoginConnected = deps.memberLoginConnected ?? providerLoginConnected
  }

  onChanged(listener: (event: SeatChangedEvent) => void): () => void {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }


  list(seat: Seat): Promise<SeatStatus[]> {
    return Promise.all(SEAT_PROVIDERS.map((provider) => this.status(seat, provider)))
  }

  async status(seat: Seat, provider: SeatProvider): Promise<SeatStatus> {
    if (seat.kind === 'user' && this.organizationProvidesCredential(provider)) {
      return { provider, state: 'connected', usageCapable: false, providedByOrganization: true }
    }
    if (seat.kind === 'user') {
      this.forgetLostSignIn(seat, provider)
      await this.adoptPresentLogin(seat, provider)
    }
    const isHostLogin = seat.kind === 'host-login'
    const row = this.row(seat, provider)
    if (!row) {
      if (isHostLogin) {
        const hostStatus: SeatStatus = { provider, state: await this.hostLoginConnected(provider) ? 'connected' : 'none', method: 'login', usageCapable: true, hostLogin: true }
        return this.withLoginFacts(seat, hostStatus)
      }
      return this.withLoginFacts(seat, { provider, state: 'none', usageCapable: false })
    }
    const status: SeatStatus = {
      provider,
      state: row.state,
      usageCapable: row.state === 'connected' && !(provider === 'claude-code' && row.method === 'token'),
    }
    if (row.method) status.method = row.method
    if (row.connected_at !== null) status.connectedAt = row.connected_at
    if (row.error) status.error = row.error
    if (isHostLogin) status.hostLogin = true
    return this.withLoginFacts(seat, status)
  }

  claudeLogin(seat: Seat): Promise<ClaudeLoginFacts | null> {
    const home = seat.kind === 'host-login' ? null : this.homeFor(seat, 'claude-code')
    const key = home ?? ''
    const cached = this.claudeLogins.get(key)
    if (cached && this.now() - cached.readAt < CLAUDE_LOGIN_READ_TTL_MS) return cached.facts
    const facts = (this.deps.readClaudeLogin ?? readClaudeLogin)(home).catch(() => null).then((read) => {
      this.noteClaudeLogin(seat, key, read)
      return read
    })
    this.claudeLogins.set(key, { readAt: this.now(), facts })
    return facts
  }

  private noteClaudeLogin(seat: Seat, key: string, facts: ClaudeLoginFacts | null): void {
    const note = this.claudeLoginNote(seat, facts)
    if (note === (this.claudeLoginNotes.get(key) ?? '')) return
    if (note) this.claudeLoginNotes.set(key, note)
    else this.claudeLoginNotes.delete(key)
    if (note === 'missing') {
      log.warn('seat_login_missing', { seat: seatKey(seat), provider: 'claude-code' })
    } else if (note && facts?.loginEndsAt !== undefined) {
      log.info('seat_login_ends_soon', { seat: seatKey(seat), provider: 'claude-code', loginEndsAt: facts.loginEndsAt, endsInHours: Math.round((facts.loginEndsAt - this.now()) / 3_600_000) })
    }
  }

  private claudeLoginNote(seat: Seat, facts: ClaudeLoginFacts | null): string {
    if (!facts) return ''
    const row = seat.kind === 'user' ? this.row(seat, 'claude-code') : null
    if (!facts.loggedIn && row?.state === 'connected' && row.method === 'login') return 'missing'
    if (seatLoginEndsSoon({ state: 'connected', loginEndsAt: facts.loginEndsAt }, this.now())) return `ends-soon:${facts.loginEndsAt}`
    return ''
  }

  private async withLoginFacts(seat: Seat, status: SeatStatus): Promise<SeatStatus> {
    if (status.provider !== 'claude-code') return status
    if (status.state !== 'connected' || status.method === 'token') {
      if (this.refusesClaudeToken()) status.acceptsToken = false
      return status
    }
    const facts = await this.claudeLogin(seat)
    if (facts?.loginEndsAt !== undefined) status.loginEndsAt = facts.loginEndsAt
    return status
  }

  private organizationProvidesCredential(provider: SeatProvider): boolean {
    if (provider !== 'claude-code') return false
    const credentials = this.deps.organizationCredentialVariables?.(provider) ?? credentialVariablesHere(provider)
    const note = credentials.join(',')
    if (note !== this.organizationCredentialNote) {
      this.organizationCredentialNote = note
      log.info('seat_organization_credential', { provider, provided: credentials.length > 0, names: credentials })
    }
    return credentials.length > 0
  }

  private refusesClaudeToken(): boolean {
    return (this.deps.refusesClaudeToken ?? hasManagedCompute)()
  }

  private forgetClaudeLogin(seat: Seat, provider: SeatProvider): void {
    if (provider === 'claude-code') this.claudeLogins.delete(seat.kind === 'host-login' ? '' : this.homeFor(seat, provider))
  }

  async resolveForTurn(seat: Seat, provider: AgentId, geminiApiKey?: string): Promise<TurnSeat | null> {
    if (!isSeatProvider(provider)) return null
    if (seat.kind === 'host-login') return this.connectedSeat(seat, provider)
    const runKey = provider === 'antigravity' && hasManagedCompute() ? geminiApiKey : undefined
    if (runKey || hasPrivateRuntime(provider) || this.organizationProvidesCredential(provider)) {
      const turnSeat: TurnSeat = { seat, provider, home: this.homeFor(seat, provider), launch: await identityFor(seat).launchOptions() }
      if (runKey) turnSeat.geminiApiKey = runKey
      return turnSeat
    }
    this.forgetLostSignIn(seat, provider)
    await this.adoptPresentLogin(seat, provider)
    const row = this.row(seat, provider)
    if (!row) throw new SeatRequiredError(provider, 'none')
    if (row.state !== 'connected') throw new SeatRequiredError(provider, row.state)
    const turnSeat = this.connectedSeat(seat, provider)
    if (!turnSeat) throw new SeatRequiredError(provider, 'none')
    const usedAt = this.now()
    this.deps.db.prepare('UPDATE provider_seat SET last_used_at = ? WHERE user_id = ? AND provider = ?').run(usedAt, seatKey(seat), provider)
    this.rows.set(rowKey(seat, provider), { ...row, last_used_at: usedAt })
    turnSeat.launch = await identityFor(seat).launchOptions()
    return turnSeat
  }

  async needsConnection(seat: Seat, provider: AgentId): Promise<boolean> {
    if (!isSeatProvider(provider) || seat.kind === 'host-login' || hasPrivateRuntime(provider) || this.organizationProvidesCredential(provider)) return false
    return (await this.status(seat, provider)).state !== 'connected'
  }

  connectedSeat(seat: Seat, provider: SeatProvider): TurnSeat | null {
    const isHostLogin = seat.kind === 'host-login'
    const row = this.row(seat, provider)
    if (!row && !isHostLogin) return null
    if (row && row.state !== 'connected') return isHostLogin ? this.hostLoginSeat(provider) : null
    const turnSeat: TurnSeat = isHostLogin
      ? this.hostLoginSeat(provider)
      : { seat, provider, home: this.userHome(seat, provider), launch: identityFor(seat).launchOptionsSync() }
    if (provider === 'claude-code' && row?.method === 'token') {
      const token = readFileOrNull(join(turnSeat.home, CLAUDE_TOKEN_FILE))?.trim()
      if (!token) return isHostLogin ? this.hostLoginSeat(provider) : null
      turnSeat.envToken = token
    }
    return turnSeat
  }

  async readerSeat(key: string, provider: SeatProvider): Promise<TurnSeat | null> {
    if (key === HOST_LOGIN_ROW_ID) return this.hostLoginSeat(provider)
    const seat: Extract<Seat, { kind: 'user' }> = { kind: 'user', userId: parseUserKey(key) }
    if (!this.row(seat, provider)) return null
    return { seat, provider, home: this.userHome(seat, provider), launch: await identityFor(seat).launchOptions() }
  }

  homeFor(seat: Seat, provider: SeatProvider): string {
    return seat.kind === 'host-login' ? this.hostHomeFor(provider) : this.userHome(seat, provider)
  }

  homePathOf(seat: Seat, provider: SeatProvider): string {
    return seat.kind === 'host-login' ? this.hostHomeFor(provider) : join(this.seatsRoot, SEAT_FOLDERS[provider], this.folderOf(seat))
  }

  shimBinDir(): string {
    this.ensureShims()
    return join(this.seatsRoot, 'bin')
  }


  markConnecting(seat: Seat, provider: SeatProvider): Promise<SeatStatus> {
    this.upsert(seat, provider, { state: 'connecting', method: 'login', error: null })
    return this.announce(seat, provider)
  }

  markConnected(seat: Seat, provider: SeatProvider, method: 'login' | 'token', antigravity?: AntigravityAuth): Promise<SeatStatus> {
    if (provider === 'antigravity' && antigravity) {
      const user = processUserOf(seat)
      applyMemberFiles(user, [{ kind: 'write', path: join(this.homeFor(seat, provider), ANTIGRAVITY_SIGN_IN_FILE), content: antigravitySignInRecord(antigravity), mode: user ? 0o640 : 0o600 }])
    }
    this.forgetClaudeLogin(seat, provider)
    if (seat.kind === 'host-login' && method === 'login') {
      this.deleteRow(seat, provider)
    } else {
      this.upsert(seat, provider, { state: 'connected', method, error: null, connectedAt: this.now() })
    }
    log.info('seat_connected', { seat: seatKey(seat), provider, method })
    return this.announce(seat, provider)
  }

  markFailed(seat: Seat, provider: SeatProvider, error: string): Promise<SeatStatus> {
    const row = this.row(seat, provider)
    if (row?.state === 'connected') return this.status(seat, provider)
    this.deleteRow(seat, provider)
    log.warn('seat_connect_failed', { seat: seatKey(seat), provider, error })
    return this.announce(seat, provider, error)
  }

  markExpired(seat: Seat, provider: SeatProvider, error: string): Promise<SeatStatus> {
    const row = this.row(seat, provider)
    if (!row || row.state !== 'connected') return this.status(seat, provider)
    this.upsert(seat, provider, { state: 'expired', method: row.method ?? undefined, error })
    log.warn('seat_expired', { seat: seatKey(seat), provider, error })
    return this.announce(seat, provider)
  }

  async storeToken(seat: Seat, provider: SeatProvider, token: string, antigravity?: AntigravityCredential): Promise<SeatStatus> {
    const home = this.homeFor(seat, provider)
    if (provider === 'antigravity') {
      const { files, auth } = antigravityCredentialFiles(home, token, antigravity ?? { method: 'gemini-api-key' })
      applyMemberFiles(processUserOf(seat), files)
      return this.markConnected(seat, provider, 'token', auth)
    }
    let file: MemberFileChange
    if (provider === 'claude-code' && this.refusesClaudeToken()) {
      log.warn('seat_token_refused', { seat: seatKey(seat), provider, reason: 'managed-compute' })
      throw new Error('This cloud machine does not keep Claude tokens. Sign in with your Claude account instead.')
    }
    if (provider === 'claude-code') {
      file = { kind: 'write', path: join(home, CLAUDE_TOKEN_FILE), content: `${token.trim()}\n`, mode: 0o600 }
    } else {
      const auth = parseCodexAuthJson(token)
      if (!auth) throw new Error('Paste the contents of your Codex auth.json file.')
      file = { kind: 'write', path: join(home, CODEX_AUTH_FILE), content: `${JSON.stringify(auth)}\n`, mode: 0o600 }
    }
    applyMemberFiles(processUserOf(seat), [file])
    return this.markConnected(seat, provider, 'token')
  }

  disconnect(seat: Seat, provider: SeatProvider): Promise<SeatStatus> {
    const home = this.homeFor(seat, provider)
    const user = processUserOf(seat)
    const files = seat.kind === 'host-login' && provider !== 'antigravity' ? [CLAUDE_TOKEN_FILE] : credentialFiles(provider)
    const owned = user ? files.map((file) => join(home, file)) : seatOwnedFiles(home, files)
    applyMemberFiles(user, owned.map((path) => ({ kind: 'remove', path })))
    this.forgetClaudeLogin(seat, provider)
    this.deleteRow(seat, provider)
    log.info('seat_disconnected', { seat: seatKey(seat), provider })
    return this.announce(seat, provider)
  }

  async remove(userId: UserId, provider?: SeatProvider): Promise<number> {
    const seat: Extract<Seat, { kind: 'user' }> = { kind: 'user', userId }
    const safeUserId = seatUserIdSchema.parse(seatKey(seat))
    const isolated = memberUsers() !== null
    const user = isolated ? memberUsers()?.userOf(safeUserId) ?? null : null
    const providers = provider ? [provider] : SEAT_PROVIDERS
    let removed = 0
    for (const each of providers) {
      const hadRow = !!this.row(seat, each)
      if (!isolated) {
        const home = join(this.seatsRoot, SEAT_FOLDERS[each], this.folderOf(seat))
        if (existsSync(home)) {
          unlinkHomeLinks(home)
          rmSync(home, { recursive: true, force: true })
        }
      } else if (user) {
        const home = join(this.seatsRoot, SEAT_FOLDERS[each], user.username)
        applyMemberFiles({ uid: user.uid }, credentialFiles(each).map((file) => ({ kind: 'remove', path: join(home, file) })))
      }
      this.deleteRow(seat, each)
      if (hadRow) {
        removed += 1
        await this.announce(seat, each)
      }
    }
    if (removed) log.info('seat_removed', { seat: safeUserId, removed })
    return removed
  }

  memberUserIds(): string[] {
    const rows = z.object({ user_id: z.string() }).array().parse(
      this.deps.db.prepare('SELECT DISTINCT user_id FROM provider_seat WHERE user_id != ?').all(HOST_LOGIN_ROW_ID),
    )
    return rows.map((row) => row.user_id)
  }

  async sweep(maxIdleMs = SEAT_IDLE_REMOVAL_MS): Promise<number> {
    const cutoff = this.now() - maxIdleMs
    const idle = seatRowSchema.array().parse(
      this.deps.db.prepare('SELECT * FROM provider_seat WHERE last_used_at < ? AND user_id != ?').all(cutoff, HOST_LOGIN_ROW_ID),
    )
    let removed = 0
    for (const row of idle) removed += await this.remove(parseUserKey(row.user_id), row.provider)
    if (removed) log.info('seat_sweep', { removed })
    return removed
  }


  private hostHomeFor(provider: SeatProvider): string {
    return { 'claude-code': this.hostClaudeDir, codex: this.hostCodexHome, antigravity: this.hostAntigravityProfile }[provider]
  }

  private hostLoginSeat(provider: SeatProvider): TurnSeat {
    return { seat: HOST_LOGIN_SEAT, provider, home: this.hostHomeFor(provider) }
  }

  private userHome(seat: Extract<Seat, { kind: 'user' }>, provider: SeatProvider): string {
    if (memberUsers()) return join(this.seatsRoot, SEAT_FOLDERS[provider], this.folderOf(seat))
    const home = memberSeatDirectory(this.seatsRoot, this.folderOf(seat), provider)
    if (provider === 'claude-code') {
      ensureLink(join(home, 'projects'), join(this.hostClaudeDir, 'projects'))
    } else if (provider === 'codex') {
      ensureLink(join(home, 'sessions'), join(this.hostCodexHome, 'sessions'))
    }
    return home
  }

  private folderOf(seat: Extract<Seat, { kind: 'user' }>): string {
    return memberFolderFor(seatUserIdSchema.parse(seatKey(seat)), seat.name)
  }

  private async adoptPresentLogin(seat: Extract<Seat, { kind: 'user' }>, provider: SeatProvider): Promise<void> {
    const row = this.row(seat, provider)
    if (row?.state === 'connected' || row?.state === 'connecting') return
    const userId = seatUserIdSchema.parse(seatKey(seat))
    const level = join(this.seatsRoot, SEAT_FOLDERS[provider])
    const file = LOGIN_FILES[provider]
    let found: { home: string; writtenAt: number } | null = null
    for (const folder of new Set([recordedMemberFolder(userId), userId])) {
      try {
        found = { home: join(level, folder), writtenAt: statSync(join(level, folder, file)).mtimeMs }
        break
      } catch {
      }
    }
    if (!found) return
    if (row?.state === 'expired' && found.writtenAt <= row.updated_at) return
    if (!(await this.memberLoginConnected(provider, found.home))) return
    this.upsert(seat, provider, { state: 'connected', method: 'login', error: null, connectedAt: this.now() })
    log.info('seat_login_adopted', { seat: userId, provider })
    this.userHome(seat, provider)
    await this.announce(seat, provider)
  }

  private forgetLostSignIn(seat: Extract<Seat, { kind: 'user' }>, provider: SeatProvider): void {
    if (provider !== 'antigravity' || !memberUsers()) return
    if (this.row(seat, provider)?.state !== 'connected') return
    if (antigravitySignedIn(this.userHome(seat, provider))) return
    this.deleteRow(seat, provider)
    log.info('seat_sign_in_lost', { seat: seatKey(seat), provider })
    void this.announce(seat, provider)
  }

  private row(seat: Seat, provider: SeatProvider): SeatRow | null {
    const key = rowKey(seat, provider)
    const cached = this.rows.get(key)
    if (cached !== undefined) return cached
    const row = seatRowSchema.nullish().parse(
      this.deps.db.prepare('SELECT * FROM provider_seat WHERE user_id = ? AND provider = ?').get(seatKey(seat), provider),
    ) ?? null
    this.rows.set(key, row)
    return row
  }

  private deleteRow(seat: Seat, provider: SeatProvider): void {
    this.deps.db.prepare('DELETE FROM provider_seat WHERE user_id = ? AND provider = ?').run(seatKey(seat), provider)
    this.rows.set(rowKey(seat, provider), null)
  }

  private upsert(seat: Seat, provider: SeatProvider, next: { state: SeatRow['state']; method?: 'login' | 'token'; error: string | null; connectedAt?: number }): void {
    const userId = seat.kind === 'host-login' ? HOST_LOGIN_ROW_ID : seatUserIdSchema.parse(seatKey(seat))
    const now = this.now()
    this.deps.db.prepare(`
      INSERT INTO provider_seat (user_id, provider, state, method, error, connected_at, last_used_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(user_id, provider) DO UPDATE SET
        state = excluded.state,
        method = excluded.method,
        error = excluded.error,
        connected_at = COALESCE(excluded.connected_at, provider_seat.connected_at),
        last_used_at = excluded.last_used_at,
        updated_at = excluded.updated_at
    `).run(userId, provider, next.state, next.method ?? null, next.error, next.connectedAt ?? null, now, now)
    this.rows.delete(rowKey(seat, provider))
  }

  private async announce(seat: Seat, provider: SeatProvider, error?: string): Promise<SeatStatus> {
    const status = await this.status(seat, provider)
    const event: SeatChangedEvent = { seat, provider, state: status.state }
    if (error ?? status.error) event.error = error ?? status.error
    for (const listener of this.listeners) {
      try { listener(event) } catch (err) {
        log.warn('seat_change_listener_failed', { error: err instanceof Error ? err.message : String(err) })
      }
    }
    return status
  }

  private ensureShims(): void {
    ensureSeatShims(this.seatsRoot)
  }

  private now(): number {
    return this.deps.now?.() ?? Date.now()
  }
}

function allowEverySeatProvider(db: DatabaseSync): void {
  const table = z.object({ sql: z.string() }).nullish().parse(
    db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'provider_seat'").get(),
  )
  if (!table || SEAT_PROVIDERS.every((provider) => table.sql.includes(`'${provider}'`))) return
  db.exec('BEGIN IMMEDIATE')
  try {
    db.exec(SCHEMA.replace('CREATE TABLE IF NOT EXISTS provider_seat (', 'CREATE TABLE provider_seat_next ('))
    db.exec('INSERT INTO provider_seat_next SELECT user_id, provider, state, method, error, connected_at, last_used_at, updated_at FROM provider_seat')
    db.exec('DROP TABLE provider_seat')
    db.exec('ALTER TABLE provider_seat_next RENAME TO provider_seat')
    db.exec('COMMIT')
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
  log.info('seat_table_providers_widened', { providers: SEAT_PROVIDERS.length })
}

export function credentialFiles(provider: SeatProvider): readonly string[] {
  return CREDENTIAL_FILES[provider]
}

function seatOwnedFiles(home: string, files: readonly string[]): string[] {
  let root: string
  try { root = realpathSync(home) } catch { return [] }
  return files.flatMap((file) => {
    const segments = file.split(sep)
    const owned = managedPath(root, segments, 'file')
    if (owned) return [owned.path]
    if (lstatOrNull(join(root, ...segments))) log.warn('seat_credential_kept', { file })
    return []
  })
}

function lstatOrNull(path: string): ReturnType<typeof lstatSync> | null {
  try { return lstatSync(path) } catch { return null }
}


export function memberHomeDirectory(seatsRoot: string, seat: Extract<Seat, { kind: 'user' }>): string {
  const folder = seatUserIdSchema.parse(memberFolderFor(seatUserIdSchema.parse(seatKey(seat)), seat.name))
  return join(seatsRoot, 'home', folder)
}

export function memberSeatDirectory(seatsRoot: string, folder: string, provider: SeatProvider): string {
  const safeFolder = seatUserIdSchema.parse(folder)
  ensureDir(seatsRoot, 0o700)
  ensureSeatShims(seatsRoot)
  const level = join(seatsRoot, SEAT_FOLDERS[provider])
  ensureDir(level, 0o700)
  const home = join(level, safeFolder)
  ensureDir(home, 0o700)
  return home
}

export function ensureSeatShims(seatsRoot: string): string {
  const bin = join(seatsRoot, 'bin')
  const mode = memberUsers() ? 0o755 : 0o700
  ensureDir(bin, mode)
  for (const name of ['open', 'xdg-open']) {
    const path = join(bin, name)
    if (readFileOrNull(path) !== OPEN_SHIM) writeFileSync(path, OPEN_SHIM, { mode })
    chmodSync(path, mode)
  }
  const browser = join(bin, ANTIGRAVITY_BROWSER_HELPER)
  writeFileSync(browser, `#!/bin/sh\n# Solus seat shim: print the sign-in link instead of opening it.\nprintf '%s%s\\n' '${ANTIGRAVITY_BROWSER_MARKER}' "$1" >&2\n`, { mode })
  chmodSync(browser, mode)
  return bin
}

export const ANTIGRAVITY_BROWSER_HELPER = 'solus-agy-browser'

function credentialVariablesHere(provider: SeatProvider): readonly string[] {
  const organizationId = cloudOrganizationId()
  if (!organizationId) return []
  return organizationCredentialVariables(provider, hostPolicies().forWork(organizationId).launch(provider).pin)
}

export const BROWSER_LINK_FILE_VARIABLE = 'SOLUS_BROWSER_LINK_FILE'

const OPEN_SHIM = `#!/bin/sh\nif [ -n "$${BROWSER_LINK_FILE_VARIABLE}" ]; then printf '%s\\n' "$1" > "$${BROWSER_LINK_FILE_VARIABLE}" 2>/dev/null; fi\nexit 1\n`

function ensureDir(path: string, mode: number): void {
  if (!existsSync(path)) mkdirSync(path, { recursive: true, mode })
  chmodSync(path, mode)
}

function ensureLink(linkPath: string, target: string): void {
  mkdirSync(target, { recursive: true })
  let current: ReturnType<typeof lstatSync> | null = null
  try { current = lstatSync(linkPath) } catch { current = null }
  if (current) {
    if (!current.isSymbolicLink()) return
    if (linksTo(linkPath, target)) return
    unlinkSync(linkPath)
  }
  linkDirectory(target, linkPath)
}

function unlinkHomeLinks(home: string): void {
  for (const name of readdirSync(home)) {
    const path = join(home, name)
    if (lstatSync(path).isSymbolicLink()) unlinkSync(path)
  }
}

function readFileOrNull(path: string): string | null {
  try {
    return readFileSync(path, 'utf8')
  } catch {
    return null
  }
}

const codexAuthJsonSchema = z.looseObject({})
type CodexAuthJson = z.infer<typeof codexAuthJsonSchema>

export function parseCodexAuthJson(text: string): CodexAuthJson | null {
  try {
    const parsed = codexAuthJsonSchema.safeParse(JSON.parse(text))
    return parsed.success ? parsed.data : null
  } catch {
    return null
  }
}

function processUserOf(seat: Seat): ProcessUser | null {
  return seat.kind === 'host-login' ? null : identityFor(seat).processUser()
}
