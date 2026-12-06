import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'fs'
import { join } from 'path'
import { z } from 'zod'
import {
  ACCESS_TOKEN_TYPE,
  CLIENT_ASSERTION_TYPE,
  TOKEN_EXCHANGE_GRANT_TYPE,
  delegationRefusalBodySchema,
  delegationScopeSchema,
  hostDelegationTokenResponseSchema,
  type DelegationScope,
  type HostDelegationTokenRequest,
  type PersonAccessTokenClaims,
  type HostRegistration,
} from '@solus/contracts/uplink'
import { tokenResourceUri, type TokenResource } from '@solus/contracts/auth/clients'
import { SolusApiClient, SolusApiHttp, WorkspaceRequestError, type SolusApiHttpOptions } from '@solus/contracts/solus-api/client'
import type { WorkspaceSessionAdmissionRequest } from '@solus/contracts/solus-api'
import type { FetchLike, TokenVerdict } from '../admission/access-tokens'
import type { HostCredential } from '../host/host-credential'
import { solusDir } from '../platform/paths'
import { cloudOrganizationId } from '../host/machine-kind'
import { createLogger } from '../logger'

const log = createLogger('main', 'delegations')


export type { DelegationScope }

export type DelegatedResource = TokenResource

const HOST_REACH_REFUSALS: ReadonlySet<string> = new Set(['host_not_reachable', 'host_not_ready', 'host_outside_organization'])

export type DelegationRefusal = 'GRANT_REVOKED' | 'ORGANIZATION_ACCESS_REFUSED' | 'ORGANIZATION_API_UNAVAILABLE' | 'ORGANIZATION_AUTHORITY_MISSING' | 'HOST_NOT_REACHABLE'

export class DelegationError extends Error {
  constructor(readonly code: DelegationRefusal, message: string) {
    super(message)
    this.name = 'DelegationError'
  }
}

export interface DelegationsDeps {
  registration: () => HostRegistration | null
  credential: () => Pick<HostCredential, 'clientId' | 'tokenEndpoint' | 'assertion'> | null
  controlToken: () => Promise<string>
  onRevoked: (userId: string, scope: DelegationScope, refusal: DelegationRefusal) => void
  onEstablished?: (userId: string, scope: DelegationScope) => void
  onHeldChanged?: () => void
  renew?: (userId: string, scope: DelegationScope) => Promise<void>
  fetchImpl?: FetchLike
  now?: () => number
}

const REQUEST_TIMEOUT_MS = 15_000
const RENEWAL_MARGIN_MS = 60_000
export const DELEGATIONS_FILE = 'delegations.json'

const recordSchema = z.object({
  version: z.literal(5),
  delegations: z.array(z.object({ userId: z.string().min(1), scope: delegationScopeSchema, grantId: z.string().min(1), clientId: z.string().min(1).nullable() })),
})
const tokenAnswerSchema = hostDelegationTokenResponseSchema.pick({ access_token: true, expires_in: true })
const refusalSchema = delegationRefusalBodySchema.extend({ solus_refusal: z.string().optional() })
type Refusal = z.infer<typeof refusalSchema>
const subjectClaimsSchema = z.object({ sub: z.string().min(1), grant_id: z.string().min(1), client_id: z.string().min(1).optional() })

interface Held {
  userId: string
  scope: DelegationScope
  grantId: string
  clientId: string | null
  tokens: Map<string, { token: string; expiresAt: number }>
  asking: Map<string, Promise<string>>
}

const scopeKey = (scope: DelegationScope): string => scope === 'personal' ? 'personal' : `organization:${scope.organizationId}`
const keyOf = (userId: string, scope: DelegationScope): string => `${scopeKey(scope)}\u0000${userId}`

function subjectOf(token: string): z.infer<typeof subjectClaimsSchema> | null {
  try {
    const payload = token.split('.')[1]
    if (!payload) return null
    const parsed = subjectClaimsSchema.safeParse(JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')))
    return parsed.success ? parsed.data : null
  } catch {
    return null
  }
}

export class Delegations {
  private held: Map<string, Held> | null = null
  private readonly establishing = new Map<string, Promise<void>>()
  private readonly actors = new Map<string, { userId: string; organizationId: string }>()

  constructor(private readonly deps: DelegationsDeps) {}

  has(userId: string, scope: DelegationScope): boolean {
    return this.load().has(keyOf(userId, scope))
  }

  async establish(subjectToken: string, scope: DelegationScope): Promise<void> {
    const subject = subjectOf(subjectToken)
    if (!subject) throw new DelegationError('ORGANIZATION_AUTHORITY_MISSING', 'This sign-in cannot let this machine act for you. Sign in to Solus again.')
    const userId = subject.sub
    if (!heldOnThisMachine(scope)) {
      log.info('delegation_outside_machine_organization', { userId, scope: scopeKey(scope) })
      throw new DelegationError('ORGANIZATION_ACCESS_REFUSED', 'This machine works for one organization. It does not act for you in another one.')
    }
    if (this.has(userId, scope)) return
    const key = keyOf(userId, scope)
    const existing = this.establishing.get(key)
    if (existing) return existing
    const isCurrent = (): boolean => this.establishing.get(key) === pending
    const pending: Promise<void> = (async () => {
      const answer = await this.exchange(userId, scope, subjectToken)
      if (!isCurrent()) throw new DelegationError('ORGANIZATION_AUTHORITY_MISSING', 'This machine’s authorization changed. Reconnect and send again.')
      const first = { token: answer.access_token, expiresAt: this.now() + answer.expires_in * 1000 }
      const tokens = new Map([[tokenResourceUri({ kind: 'api' }), first], [tokenResourceUri({ kind: 'account' }), first]])
      this.load().set(key, { userId, scope, grantId: subject.grant_id, clientId: subject.client_id ?? null, tokens, asking: new Map() })
      this.save()
      log.info('delegation_held', { userId, scope: scopeKey(scope), grantId: subject.grant_id })
      this.deps.onHeldChanged?.()
      this.deps.onEstablished?.(userId, scope)
    })().finally(() => {
      if (this.establishing.get(key) === pending) this.establishing.delete(key)
    })
    this.establishing.set(key, pending)
    return pending
  }

  async accessToken(userId: string, scope: DelegationScope, resource: DelegatedResource): Promise<string> {
    try {
      return await this.heldToken(userId, scope, resource)
    } catch (error) {
      if (!this.deps.renew || !(error instanceof DelegationError) || error.code !== 'ORGANIZATION_AUTHORITY_MISSING' || this.has(userId, scope)) throw error
      log.info('delegation_renewing', { userId, scope: scopeKey(scope) })
      await this.deps.renew(userId, scope)
      return this.heldToken(userId, scope, resource)
    }
  }

  private async heldToken(userId: string, scope: DelegationScope, resource: DelegatedResource): Promise<string> {
    const key = keyOf(userId, scope)
    const establishing = this.load().has(key) ? null : this.establishing.get(key)
    if (establishing) await establishing.catch(() => undefined)
    const held = this.load().get(key)
    if (!held) throw new DelegationError('ORGANIZATION_AUTHORITY_MISSING', 'This machine does not act for you here yet. Connect from Solus and send again.')
    const audience = tokenResourceUri(resource)
    const current = held.tokens.get(audience)
    if (current && current.expiresAt - this.now() > RENEWAL_MARGIN_MS) return current.token
    const asking = held.asking.get(audience)
    if (asking) return asking
    const pending = this.delegationToken(held, audience).finally(() => {
      if (held.asking.get(audience) === pending) held.asking.delete(audience)
    })
    held.asking.set(audience, pending)
    return pending
  }

  async actFor(input: { sessionId: string; userId: string; organizationId: string; admit: boolean; record?: WorkspaceSessionAdmissionRequest['record'] }): Promise<void> {
    const scope = { organizationId: input.organizationId }
    try {
      await this.accessToken(input.userId, scope, { kind: 'api' })
    } catch (error) {
      if (input.admit || !(error instanceof DelegationError) || error.code !== 'ORGANIZATION_API_UNAVAILABLE') throw error
      log.warn('delegation_kept', { sessionId: input.sessionId, organizationId: input.organizationId, error: error.message })
    }
    if (input.admit) await this.admit(input.userId, scope, input.sessionId, input.record)
    this.bindSession(input.sessionId, { userId: input.userId, organizationId: input.organizationId })
  }

  private async admit(userId: string, scope: DelegationScope, sessionId: string, record: WorkspaceSessionAdmissionRequest['record']): Promise<void> {
    try {
      await this.apiClient(userId, scope).request('admitSession', { body: { sessionId, record } })
    } catch (error) {
      if (error instanceof DelegationError) throw error
      if (error instanceof WorkspaceRequestError && (error.status === 401 || error.status === 403 || error.status === 409)) {
        throw new DelegationError('ORGANIZATION_ACCESS_REFUSED', `The Solus API refused this session: ${error.message}`)
      }
      throw new DelegationError('ORGANIZATION_API_UNAVAILABLE', `The Solus API is not reachable: ${error instanceof Error ? error.message : String(error)}. Your message was not sent; try again.`)
    }
  }

  apiClient(userId: string, scope: DelegationScope): SolusApiClient {
    const apiUrl = this.deps.registration()?.apiUrl
    const options: SolusApiHttpOptions = {
      baseUrl: () => {
        if (!apiUrl) throw new DelegationError('ORGANIZATION_API_UNAVAILABLE', "This machine's registration names no Solus API. Sign in to Solus on this machine again to run organization work.")
        return new URL(apiUrl).origin
      },
      contextKey: () => keyOf(userId, scope),
      acquireSource: () => this.accessToken(userId, scope, { kind: 'api' }),
    }
    if (this.deps.fetchImpl) options.fetchImpl = this.deps.fetchImpl
    return new SolusApiClient(new SolusApiHttp(options))
  }

  bindSession(sessionId: string, actor: { userId: string; organizationId: string }): void {
    this.actors.set(sessionId, actor)
  }

  actorOf(sessionId: string): { userId: string; organizationId: string } | null {
    return this.actors.get(sessionId) ?? null
  }

  sessionsActingFor(userId: string, scope: DelegationScope): string[] {
    if (scope === 'personal') return []
    return [...this.actors].filter(([, actor]) => actor.userId === userId && actor.organizationId === scope.organizationId).map(([id]) => id)
  }

  organizationsOf(userId: string): string[] {
    return [...this.load().values()].flatMap((held) => held.userId === userId && held.scope !== 'personal' ? [held.scope.organizationId] : [])
  }

  async settledOrganizationsOf(userId: string): Promise<string[]> {
    const pending = [...this.establishing].filter(([key]) => key.endsWith(`\u0000${userId}`)).map(([, establishing]) => establishing.catch(() => undefined))
    await Promise.all(pending)
    return this.organizationsOf(userId)
  }

  holders(): Array<{ userId: string; scope: DelegationScope }> {
    return [...this.load().values()].map((held) => ({ userId: held.userId, scope: held.scope }))
  }

  forget(userId: string, scope: DelegationScope): void {
    this.establishing.delete(keyOf(userId, scope))
    const held = this.load()
    if (!held.delete(keyOf(userId, scope))) return
    for (const id of this.sessionsActingFor(userId, scope)) this.actors.delete(id)
    this.save()
    this.deps.onHeldChanged?.()
  }

  forgetClient(clientId: string): void {
    for (const held of [...this.load().values()].filter((entry) => entry.clientId === clientId)) {
      this.deps.onRevoked(held.userId, held.scope, 'GRANT_REVOKED')
      this.forget(held.userId, held.scope)
    }
  }

  clear(): void {
    this.establishing.clear()
    this.held = new Map()
    this.actors.clear()
    rmSync(recordPath(), { force: true })
    this.deps.onHeldChanged?.()
  }

  private async exchange(userId: string, scope: DelegationScope, subjectToken: string): Promise<z.infer<typeof tokenAnswerSchema>> {
    const credential = this.deps.credential()
    if (!credential) throw notRegistered()
    const response = await this.send(userId, scope, async () => (this.deps.fetchImpl ?? fetch)(credential.tokenEndpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
      body: new URLSearchParams({
        grant_type: TOKEN_EXCHANGE_GRANT_TYPE,
        subject_token: subjectToken,
        subject_token_type: ACCESS_TOKEN_TYPE,
        ...(scope === 'personal' ? { delegation_scope: 'personal' } : { organization_id: scope.organizationId }),
        client_id: credential.clientId,
        client_assertion_type: CLIENT_ASSERTION_TYPE,
        client_assertion: await credential.assertion(credential.tokenEndpoint),
      }),
      redirect: 'error',
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    }))
    if ('refusal' in response) {
      log.info('delegation_exchange_refused', { userId, scope: scopeKey(scope), status: response.status, error: response.refusal.error, refusal: response.refusal.solus_refusal ?? null })
      throw new DelegationError(refusalCode(response.refusal, response.status), response.refusal.error_description ?? 'Solus refused to let this machine act for you here.')
    }
    return response.answer
  }

  private async delegationToken(held: Held, audience: string): Promise<string> {
    const registration = this.deps.registration()
    if (!registration) throw notRegistered()
    const body: HostDelegationTokenRequest = { userId: held.userId, scope: held.scope, resource: audience }
    const response = await this.send(held.userId, held.scope, async () => {
      let control: string
      try {
        control = await this.deps.controlToken()
      } catch (error) {
        throw new DelegationError('ORGANIZATION_API_UNAVAILABLE', `This machine could not prove itself to Solus: ${error instanceof Error ? error.message : String(error)}`)
      }
      return (this.deps.fetchImpl ?? fetch)(`${registration.directoryUrl}/v1/hosts/${encodeURIComponent(registration.hostId)}/delegation-token`, {
        method: 'POST',
        headers: { authorization: `Bearer ${control}`, 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify(body),
        redirect: 'error',
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      })
    })
    if ('answer' in response) {
      if (this.load().get(keyOf(held.userId, held.scope)) === held) held.tokens.set(audience, { token: response.answer.access_token, expiresAt: this.now() + response.answer.expires_in * 1000 })
      return response.answer.access_token
    }
    throw this.refused(held, audience, response.refusal, response.status)
  }

  private async send(userId: string, scope: DelegationScope, request: () => Promise<Response>): Promise<{ answer: z.infer<typeof tokenAnswerSchema> } | { refusal: Refusal; status: number }> {
    let response: Response
    try {
      response = await request()
    } catch (error) {
      if (error instanceof DelegationError) throw error
      throw new DelegationError('ORGANIZATION_API_UNAVAILABLE', `Solus is not reachable: ${error instanceof Error ? error.message : String(error)}. Try again.`)
    }
    const body: unknown = await response.json().catch(() => null)
    if (response.ok) {
      const answer = tokenAnswerSchema.safeParse(body)
      if (answer.success) return { answer: answer.data }
      throw new DelegationError('ORGANIZATION_API_UNAVAILABLE', 'Solus answered with an unreadable token.')
    }
    const parsed = refusalSchema.safeParse(body)
    const refusal = parsed.success ? parsed.data : { error: `http_${response.status}` }
    if (response.status >= 500 || response.status === 408 || response.status === 429) {
      log.warn('delegation_account_plane_unavailable', { userId, scope: scopeKey(scope), status: response.status, error: refusal.error })
      throw new DelegationError('ORGANIZATION_API_UNAVAILABLE', `Solus could not authorize this (${response.status}). Try again.`)
    }
    if (response.status === 401 || refusal.solus_refusal === 'host_not_registered') {
      log.warn('delegation_host_unrecognized', { userId, scope: scopeKey(scope), status: response.status, error: refusal.error })
      throw new DelegationError('ORGANIZATION_API_UNAVAILABLE', 'Solus did not recognize this machine. Link it again.')
    }
    return { refusal, status: response.status }
  }

  private refused(held: Held, audience: string, refusal: Refusal, status: number): DelegationError {
    const { userId, scope } = held
    const reason = refusal.solus_refusal ?? null
    if (HOST_REACH_REFUSALS.has(reason ?? '')) {
      log.info('host_reach_refused', { userId, scope: scopeKey(scope), audience, refusal: reason })
      return new DelegationError('HOST_NOT_REACHABLE', refusal.error_description ?? 'You cannot reach that host from here.')
    }
    const isCurrent = this.load().get(keyOf(userId, scope)) === held
    if (reason === 'no_delegation') {
      log.info('delegation_missing', { userId, scope: scopeKey(scope) })
      if (isCurrent) this.forget(userId, scope)
      return new DelegationError('ORGANIZATION_AUTHORITY_MISSING', refusal.error_description ?? 'Solus does not let this machine act for you here yet. Reconnect and send again.')
    }
    const code = refusalCode(refusal, status)
    log.info('delegation_refused', { userId, scope: scopeKey(scope), status, error: refusal.error, refusal: reason, code })
    if (isCurrent) {
      this.deps.onRevoked(userId, scope, code)
      this.forget(userId, scope)
    }
    const fallback = code === 'GRANT_REVOKED'
      ? 'The sign-in that let this machine act for you has ended. Sign in to Solus again.'
      : code === 'ORGANIZATION_AUTHORITY_MISSING' ? 'Solus did not let this machine act for you here. Reconnect and send again.' : 'Solus refused to let this machine act for you here.'
    return new DelegationError(code, refusal.error_description ?? fallback)
  }

  private load(): Map<string, Held> {
    if (this.held) return this.held
    let stored: z.infer<typeof recordSchema> | null = null
    try {
      if (existsSync(recordPath())) {
        const parsed = recordSchema.safeParse(JSON.parse(readFileSync(recordPath(), 'utf8')))
        stored = parsed.success ? parsed.data : null
      }
    } catch (error) {
      log.warn('delegation_record_unreadable', { error: error instanceof Error ? error.message : String(error) })
    }
    this.held = new Map((stored?.delegations ?? []).filter(({ scope }) => heldOnThisMachine(scope)).map(({ userId, scope, grantId, clientId }) => [keyOf(userId, scope), { userId, scope, grantId, clientId, tokens: new Map(), asking: new Map() }]))
    return this.held
  }

  private save(): void {
    const delegations = [...this.load().values()].map(({ userId, scope, grantId, clientId }) => ({ userId, scope, grantId, clientId }))
    const path = recordPath()
    mkdirSync(solusDir(), { recursive: true })
    writeFileSync(`${path}.tmp`, JSON.stringify({ version: 5, delegations }))
    renameSync(`${path}.tmp`, path)
  }

  private now(): number {
    return this.deps.now?.() ?? Date.now()
  }
}

function heldOnThisMachine(scope: DelegationScope): boolean {
  const organizationId = cloudOrganizationId()
  return !organizationId || (scope !== 'personal' && scope.organizationId === organizationId)
}

function recordPath(): string {
  return join(solusDir(), DELEGATIONS_FILE)
}

function notRegistered(): DelegationError {
  return new DelegationError('ORGANIZATION_API_UNAVAILABLE', 'This machine is not registered to a Solus account. Sign in to Solus on this machine to run organization work.')
}

function refusalCode(refusal: Refusal, status: number): DelegationRefusal {
  if (refusal.solus_refusal === 'grant_revoked') return 'GRANT_REVOKED'
  return status === 403 && !refusal.solus_refusal ? 'ORGANIZATION_AUTHORITY_MISSING' : 'ORGANIZATION_ACCESS_REFUSED'
}

export function delegationScopesFor(claims: PersonAccessTokenClaims, hostOrganizationId: string | null): DelegationScope[] {
  const organizationIds = (claims.organizations ?? []).map((entry) => entry.id)
  if (hostOrganizationId) return organizationIds.includes(hostOrganizationId) ? [{ organizationId: hostOrganizationId }] : []
  if (claims.access !== 'owner') return []
  return ['personal', ...organizationIds.map((organizationId) => ({ organizationId }))]
}

export async function delegateFromPresentedToken(
  verdict: TokenVerdict,
  token: string,
  establish: (subjectToken: string, scope: DelegationScope) => Promise<void>,
): Promise<boolean> {
  const claims = verdict.ok ? verdict.claims : null
  if (!claims || claims.act) return false
  const scopes = delegationScopesFor(claims, cloudOrganizationId())
  if (scopes.length === 0) return false
  const outcomes = await Promise.all(scopes.map((scope) => establish(token, scope).then(() => true, (error: unknown) => {
    log.info('delegation_not_established', { userId: claims.sub, scope: scopeKey(scope), error: error instanceof Error ? error.message : String(error) })
    return false
  })))
  return outcomes.every(Boolean)
}
