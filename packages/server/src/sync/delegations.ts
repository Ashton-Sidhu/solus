import { z } from 'zod'
import {
  ACCESS_TOKEN_TYPE,
  CLIENT_ASSERTION_TYPE,
  TOKEN_EXCHANGE_GRANT_TYPE,
  delegationRefusalBodySchema,
  hostDelegationTokenResponseSchema,
  hostDelegationsResponseSchema,
  type HostDelegationTokenRequest,
  type PersonAccessTokenClaims,
  type HostRegistration,
} from '@solus/contracts/uplink'
import { tokenResourceUri, type TokenResource } from '@solus/contracts/auth/clients'
import { SolusApiClient, SolusApiHttp, WorkspaceRequestError, type SolusApiHttpOptions } from '@solus/contracts/solus-api/client'
import type { WorkspaceSessionAdmissionRequest } from '@solus/contracts/solus-api'
import type { FetchLike, TokenVerdict } from '../admission/access-tokens'
import type { HostCredential } from '../host/host-credential'
import { account } from '../host/account'
import { cloudOrganizationId } from '../host/machine-kind'
import { createLogger } from '../logger'

const log = createLogger('main', 'delegations')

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
  connected: () => boolean
  onJoined?: () => void
  renew?: (userId: string) => Promise<void>
  fetchImpl?: FetchLike
  now?: () => number
}

export type PresentToken = (verdict: TokenVerdict, token: string) => Promise<boolean>

const REQUEST_TIMEOUT_MS = 15_000
const RENEWAL_MARGIN_MS = 60_000

const tokenAnswerSchema = hostDelegationTokenResponseSchema.pick({ access_token: true, expires_in: true })
const refusalSchema = delegationRefusalBodySchema.extend({ solus_refusal: z.string().optional() })
type Refusal = z.infer<typeof refusalSchema>

interface HeldToken {
  token: string
  expiresAt: number
}

const keyOf = (userId: string, organizationId: string | null): string => `${organizationId ?? ''}\u0000${userId}`

export function presentable(claims: PersonAccessTokenClaims): boolean {
  const organizationId = cloudOrganizationId()
  if (organizationId) return (claims.organizations ?? []).some((entry) => entry.id === organizationId)
  return claims.access === 'owner'
}

export class Delegations {
  private readonly tokens = new Map<string, Map<string, HeldToken>>()
  private readonly asking = new Map<string, Promise<string>>()
  private readonly presenting = new Map<string, Promise<boolean>>()
  private readonly actors = new Map<string, { userId: string; organizationId: string }>()
  private listing: Promise<void> | null = null
  private listAgain = false
  private establishments = 0
  private generation = 0

  constructor(private readonly deps: DelegationsDeps) {}

  present: PresentToken = (verdict, token) => {
    const claims = verdict.ok ? verdict.claims : null
    if (!claims || claims.act || !presentable(claims) || !this.deps.connected()) return Promise.resolve(false)
    const userId = claims.sub
    const existing = this.presenting.get(userId)
    if (existing) return existing
    const pending = (async () => {
      await this.listing?.catch(() => undefined)
      if (account.person(userId)) return true
      try {
        await this.establish(claims, token)
        return true
      } catch (error) {
        log.info('delegation_not_established', { userId, error: error instanceof Error ? error.message : String(error) })
        return false
      }
    })().finally(() => {
      if (this.presenting.get(userId) === pending) this.presenting.delete(userId)
    })
    this.presenting.set(userId, pending)
    return pending
  }

  async presented(userId: string): Promise<void> {
    await this.presenting.get(userId)
  }

  private async establish(claims: PersonAccessTokenClaims, subjectToken: string): Promise<void> {
    const userId = claims.sub
    const generation = this.generation
    const answer = await this.exchange(userId, subjectToken)
    if (generation !== this.generation) throw new DelegationError('ORGANIZATION_AUTHORITY_MISSING', 'This machine’s authorization changed. Reconnect and send again.')
    const organizationId = cloudOrganizationId()
    const first = { token: answer.access_token, expiresAt: this.now() + answer.expires_in * 1000 }
    this.tokens.set(keyOf(userId, organizationId), new Map([[tokenResourceUri({ kind: 'api' }), first], [tokenResourceUri({ kind: 'account' }), first]]))
    const known = new Map((account.person(userId)?.organizations ?? []).map((entry) => [entry.organizationId, entry.name]))
    account.set({
      userId,
      clientId: claims.client_id ?? null,
      displayName: claims.displayName ?? null,
      email: claims.email ?? null,
      organizations: (claims.organizations ?? []).map((entry) => ({ organizationId: entry.id, name: known.get(entry.id) ?? '', role: entry.role })),
    })
    this.establishments += 1
    log.info('delegation_held', { userId, grantId: claims.grant_id, clientId: claims.client_id ?? null, organizationId })
    this.deps.onJoined?.()
    this.listAgain = this.listing !== null
    void this.refresh()
  }

  refresh(): Promise<void> {
    if (this.listing) return this.listing
    const listing = this.list().finally(() => {
      if (this.listing !== listing) return
      this.listing = null
      if (!this.listAgain) return
      this.listAgain = false
      void this.refresh()
    })
    this.listing = listing
    return listing
  }

  private async list(): Promise<void> {
    const registration = this.deps.registration()
    if (!registration || !this.deps.connected()) {
      account.replaceAll([])
      return
    }
    const generation = this.generation
    const establishments = this.establishments
    try {
      const control = await this.deps.controlToken()
      const response = await (this.deps.fetchImpl ?? fetch)(`${registration.directoryUrl}/v1/hosts/${encodeURIComponent(registration.hostId)}/delegations`, {
        headers: { authorization: `Bearer ${control}`, accept: 'application/json' },
        redirect: 'error',
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      })
      if (!response.ok) {
        log.warn('delegations_list_failed', { status: response.status })
        return
      }
      const parsed = hostDelegationsResponseSchema.safeParse(await response.json().catch(() => null))
      if (!parsed.success) {
        log.warn('delegations_list_unreadable', {})
        return
      }
      if (generation !== this.generation || establishments !== this.establishments) return
      const listed = new Set(parsed.data.delegations.map((delegation) => delegation.userId))
      const known = new Set(account.everyone().map((person) => person.userId))
      for (const userId of known) if (!listed.has(userId)) log.info('delegation_unlisted', { userId })
      account.replaceAll(parsed.data.delegations)
      log.info('delegations_listed', { people: parsed.data.delegations.length })
      if ([...listed].some((userId) => !known.has(userId))) this.deps.onJoined?.()
    } catch (error) {
      log.warn('delegations_list_failed', { error: error instanceof Error ? error.message : String(error) })
    }
  }

  async accessToken(userId: string, organizationId: string | null, resource: DelegatedResource): Promise<string> {
    try {
      return await this.heldToken(userId, organizationId, resource)
    } catch (error) {
      if (!this.deps.renew || !(error instanceof DelegationError) || error.code !== 'ORGANIZATION_AUTHORITY_MISSING' || account.person(userId)) throw error
      log.info('delegation_renewing', { userId, organizationId })
      await this.deps.renew(userId)
      return this.heldToken(userId, organizationId, resource)
    }
  }

  private async heldToken(userId: string, organizationId: string | null, resource: DelegatedResource): Promise<string> {
    await this.presented(userId)
    const person = account.person(userId)
    if (!person) throw new DelegationError('ORGANIZATION_AUTHORITY_MISSING', 'This machine does not act for you here yet. Connect from Solus and send again.')
    if (organizationId && !person.organizations.some((entry) => entry.organizationId === organizationId)) {
      throw new DelegationError('ORGANIZATION_ACCESS_REFUSED', 'This machine does not act for you in this organization.')
    }
    const key = keyOf(userId, organizationId)
    const audience = tokenResourceUri(resource)
    const current = this.tokens.get(key)?.get(audience)
    if (current && current.expiresAt - this.now() > RENEWAL_MARGIN_MS) return current.token
    const askKey = `${key}\u0000${audience}`
    const asking = this.asking.get(askKey)
    if (asking) return asking
    const pending = this.delegationToken(userId, organizationId, audience).finally(() => {
      if (this.asking.get(askKey) === pending) this.asking.delete(askKey)
    })
    this.asking.set(askKey, pending)
    return pending
  }

  async actFor(input: { sessionId: string; userId: string; organizationId: string; admit: boolean; record?: WorkspaceSessionAdmissionRequest['record'] }): Promise<void> {
    try {
      await this.accessToken(input.userId, input.organizationId, { kind: 'api' })
    } catch (error) {
      if (input.admit || !(error instanceof DelegationError) || error.code !== 'ORGANIZATION_API_UNAVAILABLE') throw error
      log.warn('delegation_kept', { sessionId: input.sessionId, organizationId: input.organizationId, error: error.message })
    }
    if (input.admit) await this.admit(input.userId, input.organizationId, input.sessionId, input.record)
    this.bindSession(input.sessionId, { userId: input.userId, organizationId: input.organizationId })
  }

  private async admit(userId: string, organizationId: string, sessionId: string, record: WorkspaceSessionAdmissionRequest['record']): Promise<void> {
    try {
      await this.apiClient(userId, organizationId).request('admitSession', { body: { sessionId, record } })
    } catch (error) {
      if (error instanceof DelegationError) throw error
      if (error instanceof WorkspaceRequestError && (error.status === 401 || error.status === 403 || error.status === 409)) {
        throw new DelegationError('ORGANIZATION_ACCESS_REFUSED', `The Solus API refused this session: ${error.message}`)
      }
      throw new DelegationError('ORGANIZATION_API_UNAVAILABLE', `The Solus API is not reachable: ${error instanceof Error ? error.message : String(error)}. Your message was not sent; try again.`)
    }
  }

  apiClient(userId: string, organizationId: string | null): SolusApiClient {
    const apiUrl = this.deps.registration()?.apiUrl
    const options: SolusApiHttpOptions = {
      baseUrl: () => {
        if (!apiUrl) throw new DelegationError('ORGANIZATION_API_UNAVAILABLE', "This machine's registration names no Solus API. Sign in to Solus on this machine again to run organization work.")
        return new URL(apiUrl).origin
      },
      contextKey: () => keyOf(userId, organizationId),
      acquireSource: () => this.accessToken(userId, organizationId, { kind: 'api' }),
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

  sessionsActingFor(userId: string, organizationId: string): string[] {
    return [...this.actors].filter(([, actor]) => actor.userId === userId && actor.organizationId === organizationId).map(([id]) => id)
  }

  async disconnect(userId: string): Promise<void> {
    this.generation += 1
    account.remove(userId)
    const registration = this.deps.registration()
    if (!registration) return
    try {
      const control = await this.deps.controlToken()
      const response = await (this.deps.fetchImpl ?? fetch)(`${registration.directoryUrl}/v1/hosts/${encodeURIComponent(registration.hostId)}/delegations/${encodeURIComponent(userId)}`, {
        method: 'DELETE',
        headers: { authorization: `Bearer ${control}`, accept: 'application/json' },
        redirect: 'error',
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      })
      log.info('delegation_disconnected', { userId, status: response.status })
    } catch (error) {
      log.warn('delegation_disconnect_failed', { userId, error: error instanceof Error ? error.message : String(error) })
    }
  }

  release(userId: string, organizationIds: readonly string[]): string[] {
    for (const key of this.tokens.keys()) if (key.endsWith(`\u0000${userId}`)) this.tokens.delete(key)
    const sessions = organizationIds.flatMap((organizationId) => this.sessionsActingFor(userId, organizationId))
    for (const sessionId of sessions) this.actors.delete(sessionId)
    return sessions
  }

  clear(): void {
    this.generation += 1
    this.tokens.clear()
    this.asking.clear()
    this.presenting.clear()
    this.actors.clear()
    account.replaceAll([])
  }

  private async exchange(userId: string, subjectToken: string): Promise<z.infer<typeof tokenAnswerSchema>> {
    const credential = this.deps.credential()
    if (!credential) throw notRegistered()
    const response = await this.send(userId, null, async () => (this.deps.fetchImpl ?? fetch)(credential.tokenEndpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
      body: new URLSearchParams({
        grant_type: TOKEN_EXCHANGE_GRANT_TYPE,
        subject_token: subjectToken,
        subject_token_type: ACCESS_TOKEN_TYPE,
        client_id: credential.clientId,
        client_assertion_type: CLIENT_ASSERTION_TYPE,
        client_assertion: await credential.assertion(credential.tokenEndpoint),
      }),
      redirect: 'error',
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    }))
    if ('refusal' in response) {
      log.info('delegation_exchange_refused', { userId, status: response.status, error: response.refusal.error, refusal: response.refusal.solus_refusal ?? null })
      throw new DelegationError(refusalCode(response.refusal, response.status), response.refusal.error_description ?? 'Solus refused to let this machine act for you here.')
    }
    return response.answer
  }

  private async delegationToken(userId: string, organizationId: string | null, audience: string): Promise<string> {
    const registration = this.deps.registration()
    if (!registration) throw notRegistered()
    const generation = this.generation
    const body: HostDelegationTokenRequest = organizationId ? { userId, organizationId, resource: audience } : { userId, resource: audience }
    const response = await this.send(userId, organizationId, async () => {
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
    const current = generation === this.generation && account.person(userId) !== null
    if ('answer' in response) {
      if (current) {
        const key = keyOf(userId, organizationId)
        const held = this.tokens.get(key) ?? new Map<string, HeldToken>()
        held.set(audience, { token: response.answer.access_token, expiresAt: this.now() + response.answer.expires_in * 1000 })
        this.tokens.set(key, held)
      }
      return response.answer.access_token
    }
    throw this.refused(userId, organizationId, audience, response.refusal, response.status, current)
  }

  private async send(userId: string, organizationId: string | null, request: () => Promise<Response>): Promise<{ answer: z.infer<typeof tokenAnswerSchema> } | { refusal: Refusal; status: number }> {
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
      log.warn('delegation_account_plane_unavailable', { userId, organizationId, status: response.status, error: refusal.error })
      throw new DelegationError('ORGANIZATION_API_UNAVAILABLE', `Solus could not authorize this (${response.status}). Try again.`)
    }
    if (response.status === 401 || refusal.solus_refusal === 'host_not_registered') {
      log.warn('delegation_host_unrecognized', { userId, organizationId, status: response.status, error: refusal.error })
      throw new DelegationError('ORGANIZATION_API_UNAVAILABLE', 'Solus did not recognize this machine. Link it again.')
    }
    return { refusal, status: response.status }
  }

  private refused(userId: string, organizationId: string | null, audience: string, refusal: Refusal, status: number, current: boolean): DelegationError {
    const reason = refusal.solus_refusal ?? null
    if (HOST_REACH_REFUSALS.has(reason ?? '')) {
      log.info('host_reach_refused', { userId, organizationId, audience, refusal: reason })
      return new DelegationError('HOST_NOT_REACHABLE', refusal.error_description ?? 'You cannot reach that host from here.')
    }
    const code = refusalCode(refusal, status)
    log.info('delegation_refused', { userId, organizationId, status, error: refusal.error, refusal: reason, code })
    if (current && (reason === 'grant_revoked' || reason === 'no_delegation')) account.remove(userId)
    if (current && reason === 'not_a_member' && organizationId) account.removeOrganization(userId, organizationId)
    if (reason === 'no_delegation') return new DelegationError('ORGANIZATION_AUTHORITY_MISSING', refusal.error_description ?? 'Solus does not let this machine act for you here yet. Reconnect and send again.')
    const fallback = code === 'GRANT_REVOKED'
      ? 'The sign-in that let this machine act for you has ended. Sign in to Solus again.'
      : code === 'ORGANIZATION_AUTHORITY_MISSING' ? 'Solus did not let this machine act for you here. Reconnect and send again.' : 'Solus refused to let this machine act for you here.'
    return new DelegationError(code, refusal.error_description ?? fallback)
  }

  private now(): number {
    return this.deps.now?.() ?? Date.now()
  }
}

function notRegistered(): DelegationError {
  return new DelegationError('ORGANIZATION_API_UNAVAILABLE', 'This machine is not registered to a Solus account. Sign in to Solus on this machine to run organization work.')
}

function refusalCode(refusal: Refusal, status: number): DelegationRefusal {
  if (refusal.solus_refusal === 'grant_revoked') return 'GRANT_REVOKED'
  return status === 403 && !refusal.solus_refusal ? 'ORGANIZATION_AUTHORITY_MISSING' : 'ORGANIZATION_ACCESS_REFUSED'
}
