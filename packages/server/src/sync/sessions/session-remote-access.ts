import {
  SESSION_CODE_URL_PATH, SESSION_REPOSITORY_HEAD_PATH, SESSION_REPOSITORY_TOKEN_PATH,
  sessionCodeUrlResponseSchema, sessionRepositoryHeadResponseSchema, sessionRepositoryRefusalSchema, sessionRepositoryTokenResponseSchema,
  type SessionCloudScope, type SessionCodeUrlRequest, type SessionRepositoryHeadRequest, type SessionRepositoryTokenRequest, type SessionRepositoryTokenResponse,
} from '@solus/contracts/session-repositories'
import type { HostRegistration } from '@solus/contracts/uplink'
import { DelegationError, type Delegations } from '../delegations'

export type SessionRemoteResult =
  | { status: 'ready'; remote: SessionRepositoryTokenResponse }
  | { status: 'unavailable' }

export interface SessionCloudIdentity {
  cloudScope: SessionCloudScope
  actorUserId: string
}

export interface SessionRemoteAccess {
  remote(sessionId: string, identity: SessionCloudIdentity, access: 'read' | 'write'): Promise<SessionRemoteResult>
  report(request: SessionRepositoryHeadRequest, identity: SessionCloudIdentity): Promise<'accepted' | 'unavailable' | 'conflict'>
  codeUrl(request: { sessionId: string; sha256: string; bytes: number; access: 'read' | 'write' }, identity: SessionCloudIdentity): Promise<{ status: 'ready'; url: string } | { status: 'unavailable' }>
}

async function isCloudStorageMissing(response: Response): Promise<boolean> {
  if (response.status !== 503) return response.status === 404
  const refusal = sessionRepositoryRefusalSchema.safeParse(await response.json().catch(() => null))
  return refusal.success && refusal.data.code === 'storage_unavailable'
}

export class DelegatedSessionRemoteAccess implements SessionRemoteAccess {
  constructor(
    private readonly registration: () => HostRegistration | null,
    private readonly delegations: Delegations,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  private async request({ cloudScope, actorUserId }: SessionCloudIdentity, path: string, body: SessionRepositoryTokenRequest | SessionRepositoryHeadRequest | SessionCodeUrlRequest): Promise<Response> {
    const registration = this.registration()
    if (!registration?.apiUrl) throw new DelegationError('ORGANIZATION_API_UNAVAILABLE', 'The Solus API is not available.')
    const separator = cloudScope.indexOf(':')
    const userId = cloudScope.slice(separator + 1)
    const token = await this.delegations.accessToken(actorUserId, cloudScope.startsWith('person:') ? null : userId, { kind: 'api' })
    return this.fetchImpl(new URL(path, registration.apiUrl).toString(), {
      method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify(body), signal: AbortSignal.timeout(30_000),
    })
  }

  async remote(sessionId: string, identity: SessionCloudIdentity, access: 'read' | 'write'): Promise<SessionRemoteResult> {
    const registration = this.registration()
    if (!registration) return { status: 'unavailable' }
    const response = await this.request(identity, SESSION_REPOSITORY_TOKEN_PATH, { hostId: registration.hostId, sessionId, access, format: 2 })
    if (await isCloudStorageMissing(response)) return { status: 'unavailable' }
    if (!response.ok) throw new Error(`Session repository token request failed (${response.status}).`)
    return { status: 'ready', remote: sessionRepositoryTokenResponseSchema.parse(await response.json()) }
  }

  async codeUrl(request: { sessionId: string; sha256: string; bytes: number; access: 'read' | 'write' }, identity: SessionCloudIdentity): Promise<{ status: 'ready'; url: string } | { status: 'unavailable' }> {
    const registration = this.registration()
    if (!registration?.apiUrl) return { status: 'unavailable' }
    const response = await this.request(identity, SESSION_CODE_URL_PATH, { hostId: registration.hostId, ...request })
    if (await isCloudStorageMissing(response)) return { status: 'unavailable' }
    if (!response.ok) throw new Error(`Session code URL request failed (${response.status}).`)
    return { status: 'ready', url: new URL(sessionCodeUrlResponseSchema.parse(await response.json()).url, registration.apiUrl).toString() }
  }

  async report(request: SessionRepositoryHeadRequest, identity: SessionCloudIdentity): Promise<'accepted' | 'unavailable' | 'conflict'> {
    const response = await this.request(identity, SESSION_REPOSITORY_HEAD_PATH, request)
    if (await isCloudStorageMissing(response)) return 'unavailable'
    if (response.status === 409) return 'conflict'
    if (!response.ok) throw new Error(`Session repository head request failed (${response.status}).`)
    sessionRepositoryHeadResponseSchema.parse(await response.json())
    return 'accepted'
  }
}
