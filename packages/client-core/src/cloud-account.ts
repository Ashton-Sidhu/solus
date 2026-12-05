import {
  accountResponseSchema,
  createManagedHostResponseSchema,
  uplinkErrorBodySchema,
  type AccountResponse,
  type CreateManagedHostRequest,
  type HostShareRequest,
  type ManagedHostSpecRequest,
} from '@solus/contracts/uplink'
import type { CreateManagedHostOutcome } from '@solus/contracts/account-types'
import type { AccountSettingsResponse } from '@solus/contracts/settings'
import {
  VAULT_CONNECT_PATH,
  VAULT_PATH,
  vaultConnectionListSchema,
  vaultConnectResultSchema,
  type VaultConnection,
  type VaultConnectResult,
  type VaultOAuthProvider,
} from '@solus/contracts/vault'
import type { WebTokenSession } from './web-token-session'
import { httpClient, type HttpRequest } from './http-request'


export type CloudAccountSession = Pick<WebTokenSession, 'accessToken' | 'signOut' | 'state' | 'onChange'>

export interface CloudAccount {
  readonly session: CloudAccountSession
  readAccount(): Promise<AccountResponse | null>
  takeShellSettings(): Promise<AccountSettingsResponse | null>
  readConnections(): Promise<VaultConnection[] | null>
  startConnection(provider: VaultOAuthProvider): Promise<VaultConnectResult | null>
  signOut(): Promise<boolean>
  completeOnboarding(): Promise<boolean>
  createManagedHost(
    organizationId: string,
    options?: { label?: string; spec?: ManagedHostSpecRequest },
  ): Promise<CreateManagedHostOutcome>
  shareHost(hostId: string, organizationId: string, enabled: boolean): Promise<boolean>
  renameOrganization(organizationId: string, name: string): Promise<boolean>
  readonly connectionsUrl: string
  readonly consoleUrl: string
}

export function createManagedHostBody(
  organizationId: string,
  options: { label?: string; spec?: ManagedHostSpecRequest } = {},
): CreateManagedHostRequest {
  const { label, spec } = options
  const body: CreateManagedHostRequest = { organizationId }
  if (label) body.label = label
  if (spec && Object.keys(spec).length > 0) body.spec = spec
  return body
}

export async function createManagedHostOutcome(response: Response | null): Promise<CreateManagedHostOutcome> {
  if (!response) return { ok: false, code: null, message: null }
  const answer = await response.json().catch(() => null)
  if (!response.ok) {
    const refusal = uplinkErrorBodySchema.safeParse(answer)
    return refusal.success
      ? { ok: false, code: refusal.data.error, message: refusal.data.message ?? null }
      : { ok: false, code: `http_${response.status}`, message: null }
  }
  const parsed = createManagedHostResponseSchema.safeParse(answer)
  return parsed.success
    ? { ok: true, hostId: parsed.data.hostId }
    : { ok: false, code: 'invalid_response', message: null }
}

export function webCloudAccount(origin: string, session: CloudAccountSession, fetchImpl: typeof fetch = fetch, shellSettingsJson?: string): CloudAccount {
  let unreadShellSettings = shellSettingsJson
  const cloud = httpClient({ baseUrl: origin, token: (options) => session.accessToken({ kind: 'account' }, options), fetch: fetchImpl })
  const call = async (path: string, init?: HttpRequest, client = cloud): Promise<Response | null> => {
    const result = await client.request(path, init)
    return result.kind === 'response' ? result.response : null
  }
  const readConnections = async (): Promise<VaultConnection[] | null> => {
    const response = await call(VAULT_PATH)
    if (!response?.ok) return null
    const parsed = vaultConnectionListSchema.safeParse(await response.json().catch(() => null))
    return parsed.success ? parsed.data.connections : null
  }
  return {
    session,
    connectionsUrl: `${origin}/connections`,
    consoleUrl: origin,
    async readAccount() {
      const response = await call('/v1/account')
      if (!response?.ok) return null
      const parsed = accountResponseSchema.safeParse(await response.json().catch(() => null))
      return parsed.success ? parsed.data : null
    },
    async takeShellSettings() {
      const json = unreadShellSettings
      unreadShellSettings = undefined
      if (json === undefined) return null
      const { accountSettingsResponseSchema } = await import('@solus/contracts/settings')
      return accountSettingsResponseSchema.parse(JSON.parse(json))
    },
    readConnections,
    async startConnection(provider) {
      const response = await call(VAULT_CONNECT_PATH, { method: 'POST', body: { ref: { kind: 'provider', provider } } })
      if (!response?.ok) return null
      const parsed = vaultConnectResultSchema.safeParse(await response.json().catch(() => null))
      return parsed.success ? parsed.data : null
    },
    signOut: () => session.signOut(),
    async completeOnboarding() {
      const response = await call('/v1/account/onboarding', { method: 'POST' })
      return !!response?.ok
    },
    async createManagedHost(organizationId, options = {}) {
      return createManagedHostOutcome(await call('/v1/hosts', { method: 'POST', body: createManagedHostBody(organizationId, options) }))
    },
    async renameOrganization(organizationId, name) {
      const response = await call(`/v1/orgs/${encodeURIComponent(organizationId)}/settings`, { method: 'PATCH', body: { name } })
      return !!response?.ok
    },
    async shareHost(hostId, organizationId, enabled) {
      const host = encodeURIComponent(hostId)
      const body: HostShareRequest = { organizationId }
      const response = enabled
        ? await call(`/v1/hosts/${host}/organizations`, { method: 'POST', body })
        : await call(`/v1/hosts/${host}/organizations/${encodeURIComponent(organizationId)}`, { method: 'DELETE' })
      return !!response?.ok
    },
  }
}

let configured: CloudAccount | null = null
let startupRead: Promise<AccountResponse | null> | null = null

export function configureCloudAccount(account: CloudAccount | null, shellAccount?: AccountResponse): void {
  configured = account
  startupRead = account ? (shellAccount ? Promise.resolve(shellAccount) : account.readAccount()) : null
}

export function startupAccountRead(): Promise<AccountResponse | null> | null {
  return startupRead
}

export function cloudAccount(): CloudAccount | null {
  return configured
}
