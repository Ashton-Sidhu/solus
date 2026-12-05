import {
  accountResponseSchema,
  directoryResponseSchema,
  managedHostRestartResponseSchema,
  managedHostSpecChangeResponseSchema,
  managedHostStartResponseSchema,
  managedHostStopResponseSchema,
  organizationDirectorySchema,
  type AccountResponse,
  type ManagedHostLifecycle,
  type ManagedHostSpecChangeRequest,
  type ManagedHostSpecRequest,
  type OrganizationDirectory,
  type UplinkDirectory,
} from '@solus/contracts/uplink'
import type { ConnectionTokenResource } from '@solus/contracts/auth/clients'
import type { AccountState, CreateManagedHostOutcome } from '@solus/contracts/account-types'
import type { ResourceRefusal } from './oauth-session'
import type { WebTokenSession } from './web-token-session'
import { httpClient, type HttpRequest } from './http-request'
import { createManagedHostBody, createManagedHostOutcome } from './cloud-account'
import type { KnownHostUplink } from './known-host'


export interface UplinkAccountSource {
  listDirectory(): Promise<UplinkDirectory | null>
  accessToken(resource: ConnectionTokenResource, options?: { refused?: string }): Promise<string | null>
  accessTokenRefusal?(resource: ConnectionTokenResource): ResourceRefusal | null
  isSignedOut(): boolean
  loadOrganizationDirectory(organizationId: string): Promise<OrganizationDirectory | null>
  startManagedHost(hostId: string): Promise<ManagedHostLifecycle | null>
  stopManagedHost(hostId: string): Promise<ManagedHostLifecycle | null>
  restartManagedHost(hostId: string): Promise<ManagedHostLifecycle | null>
  updateManagedHostSpec(hostId: string, change: ManagedHostSpecChangeRequest): Promise<boolean | null>
  deleteManagedHost(hostId: string): Promise<boolean>
  createManagedHost(organizationId: string, options: { label?: string; spec?: ManagedHostSpecRequest }): Promise<CreateManagedHostOutcome>
  readAccount(): Promise<AccountResponse | null>
  removeHost(hostId: string): Promise<boolean>
  renameHost(hostId: string, label: string): Promise<boolean>
}

export function webUplinkAccountSource(
  origin: string,
  session: Pick<WebTokenSession, 'accessToken' | 'state'> & Partial<Pick<WebTokenSession, 'refusal'>>,
  fetchImpl: typeof fetch = fetch,
): UplinkAccountSource {
  const cloud = httpClient({ baseUrl: origin, token: (options) => session.accessToken({ kind: 'account' }, options), timeoutMs: 8_000, fetch: fetchImpl })
  const call = async (path: string, init?: HttpRequest): Promise<Response | null> => {
    const result = await cloud.request(path, init)
    return result.kind === 'response' ? result.response : null
  }
  return {
    async listDirectory() {
      const response = await call('/v1/hosts')
      if (!response?.ok) return null
      const parsed = directoryResponseSchema.safeParse(await response.json().catch(() => null))
      return parsed.success ? { directoryUrl: origin, ...parsed.data } : null
    },
    accessToken: (resource, options) => session.accessToken(resource, options),
    accessTokenRefusal: (resource) => session.refusal?.(resource) ?? null,
    isSignedOut: () => isSignedOutState(session.state()),
    async loadOrganizationDirectory(organizationId) {
      const response = await call(`/v1/orgs/${encodeURIComponent(organizationId)}/directory`)
      if (!response?.ok) return null
      const parsed = organizationDirectorySchema.safeParse(await response.json().catch(() => null))
      return parsed.success ? parsed.data : null
    },
    async startManagedHost(hostId) {
      const response = await call(`/v1/hosts/${encodeURIComponent(hostId)}/start`, { method: 'POST' })
      if (!response?.ok) return null
      const parsed = managedHostStartResponseSchema.safeParse(await response.json().catch(() => null))
      return parsed.success ? parsed.data.lifecycle : null
    },
    async stopManagedHost(hostId) {
      const response = await call(`/v1/hosts/${encodeURIComponent(hostId)}/stop`, { method: 'POST' })
      if (!response?.ok) return null
      const parsed = managedHostStopResponseSchema.safeParse(await response.json().catch(() => null))
      return parsed.success ? parsed.data.lifecycle : null
    },
    async restartManagedHost(hostId) {
      const response = await call(`/v1/hosts/${encodeURIComponent(hostId)}/restart`, { method: 'POST' })
      if (!response?.ok) return null
      const parsed = managedHostRestartResponseSchema.safeParse(await response.json().catch(() => null))
      return parsed.success ? parsed.data.lifecycle : null
    },
    async updateManagedHostSpec(hostId, change) {
      const response = await call(`/v1/hosts/${encodeURIComponent(hostId)}/spec`, { method: 'PATCH', body: change })
      if (!response?.ok) return null
      const parsed = managedHostSpecChangeResponseSchema.safeParse(await response.json().catch(() => null))
      return parsed.success ? parsed.data.changed : null
    },
    async deleteManagedHost(hostId) {
      const response = await call(`/v1/hosts/${encodeURIComponent(hostId)}/machine`, { method: 'DELETE' })
      return response?.ok === true || response?.status === 404
    },
    async createManagedHost(organizationId, options) {
      return createManagedHostOutcome(await call('/v1/hosts', { method: 'POST', body: createManagedHostBody(organizationId, options) }))
    },
    async readAccount() {
      const response = await call('/v1/account')
      if (!response?.ok) return null
      const parsed = accountResponseSchema.safeParse(await response.json().catch(() => null))
      return parsed.success ? parsed.data : null
    },
    async removeHost(hostId) {
      const response = await call(`/v1/hosts/${encodeURIComponent(hostId)}`, { method: 'DELETE' })
      return response?.ok === true || response?.status === 404
    },
    async renameHost(hostId, label) {
      const response = await call(`/v1/hosts/${encodeURIComponent(hostId)}`, { method: 'PATCH', body: { label } })
      return response?.ok === true
    },
  }
}

export function isSignedOutState(state: AccountState | undefined): boolean {
  return state?.kind === 'signed-out' || state?.kind === 'invalid' || state?.kind === 'unavailable'
}

export function organizationIdFor(
  hostAnswer: string | null | undefined,
  uplink: KnownHostUplink | undefined,
  activeOrganizationId: string | null = null,
): string | null {
  if (hostAnswer) return hostAnswer
  const shared = uplink?.organizationIds ?? []
  if (activeOrganizationId && shared.includes(activeOrganizationId)) return activeOrganizationId
  return shared[0] ?? null
}
