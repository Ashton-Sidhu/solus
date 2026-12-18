import type {
  AccountResponse,
  ManagedHostLifecycle,
  ManagedHostSpecChangeRequest,
  ManagedHostSpecRequest,
  OrganizationDirectory,
  UplinkDirectory,
} from '@solus/contracts/uplink'
import type { ConnectionTokenResource } from '@solus/contracts/auth/clients'
import type { CreateManagedHostOutcome } from '@solus/contracts/account-types'
import { isSignedOutState } from './account-user'
import type { ResourceRefusal } from './oauth-session'
import type { WebTokenSession } from './web-token-session'
import { createManagedHost } from './cloud-account'
import type { KnownHostUplink } from './known-host'
import { webCloudApi, type ApiResult, type SolusCloudApi } from './sdk/cloud-api'


export interface UplinkRequests {
  listDirectory(): Promise<UplinkDirectory | null>
  loadOrganizationDirectory(organizationId: string): Promise<OrganizationDirectory | null>
  startManagedHost(hostId: string): Promise<ManagedHostLifecycle | null>
  stopManagedHost(hostId: string): Promise<ManagedHostLifecycle | null>
  restartManagedHost(hostId: string): Promise<ManagedHostLifecycle | null>
  updateManagedHostSpec(hostId: string, change: ManagedHostSpecChangeRequest): Promise<boolean>
  createManagedHost(organizationId: string, options: { label?: string; spec?: ManagedHostSpecRequest }): Promise<CreateManagedHostOutcome>
  readAccount(): Promise<AccountResponse | null>
  removeHost(hostId: string): Promise<boolean>
  renameHost(hostId: string, label: string): Promise<boolean>
  keepHost(hostId: string): Promise<boolean>
}

export interface UplinkAccountSource extends UplinkRequests {
  accessToken(resource: ConnectionTokenResource, options?: { refused?: string }): Promise<string | null>
  accessTokenRefusal?(resource: ConnectionTokenResource): ResourceRefusal | null
  isSignedOut(): boolean
}

const valueOrNull = <T>(result: ApiResult<T>): T | null => result.kind === 'ok' ? result.value : null

export function uplinkRequests(cloud: SolusCloudApi, directoryUrl: () => string): UplinkRequests {
  return {
    async listDirectory() {
      const directory = valueOrNull(await cloud.getHostDirectory())
      return directory && { directoryUrl: directoryUrl(), ...directory }
    },
    loadOrganizationDirectory: async (organizationId) => valueOrNull(await cloud.getOrganizationDirectory({ path: { organizationId } })),
    startManagedHost: async (hostId) => valueOrNull(await cloud.startHost({ path: { hostId }, body: {}, timeoutMs: 60_000 }))?.lifecycle ?? null,
    stopManagedHost: async (hostId) => valueOrNull(await cloud.stopHost({ path: { hostId } }))?.lifecycle ?? null,
    restartManagedHost: async (hostId) => valueOrNull(await cloud.restartHost({ path: { hostId } }))?.lifecycle ?? null,
    updateManagedHostSpec: async (hostId, body) => (await cloud.updateHostSpec({ path: { hostId }, body })).kind === 'ok',
    createManagedHost: (organizationId, options) => createManagedHost(cloud, organizationId, options),
    readAccount: async () => valueOrNull(await cloud.getAccount()),
    async removeHost(hostId) {
      const result = await cloud.deleteHost({ path: { hostId } })
      return result.kind === 'ok' || (result.kind === 'problem' && result.status === 404)
    },
    renameHost: async (hostId, label) => (await cloud.updateHost({ path: { hostId }, body: { label } })).kind === 'ok',
    keepHost: async (hostId) => (await cloud.keepHost({ path: { hostId } })).kind === 'ok',
  }
}

export function webUplinkAccountSource(
  origin: string,
  session: Pick<WebTokenSession, 'accessToken' | 'state'> & Partial<Pick<WebTokenSession, 'refusal'>>,
  fetchImpl?: typeof fetch,
): UplinkAccountSource {
  return {
    ...uplinkRequests(webCloudApi(origin, session, { fetch: fetchImpl, timeoutMs: 8_000 }), () => origin),
    accessToken: (resource, options) => session.accessToken(resource, options),
    accessTokenRefusal: (resource) => session.refusal?.(resource) ?? null,
    isSignedOut: () => isSignedOutState(session.state()),
  }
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
