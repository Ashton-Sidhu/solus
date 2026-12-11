import type { AccountResponse, CreateManagedHostRequest, ManagedHostSpecRequest } from '@solus/contracts/uplink'
import type { CreateManagedHostOutcome } from '@solus/contracts/account-types'
import type { AccountSettingsResponse } from '@solus/contracts/settings'
import type { VaultConnectResult, VaultOAuthProvider } from '@solus/contracts/vault'
import type { WebTokenSession } from './web-token-session'
import { webCloudApi, type SolusCloudApi } from './sdk/cloud-api'


export type CloudAccountSession = Pick<WebTokenSession, 'accessToken' | 'signOut' | 'state' | 'onChange'>

export interface CloudAccount {
  readonly session: CloudAccountSession
  readAccount(): Promise<AccountResponse | null>
  takeShellSettings(): Promise<AccountSettingsResponse | null>
  startConnection(provider: VaultOAuthProvider): Promise<VaultConnectResult | null>
  signOut(): Promise<boolean>
  completeOnboarding(): Promise<boolean>
  createManagedHost(
    organizationId: string,
    options?: { label?: string; spec?: ManagedHostSpecRequest },
  ): Promise<CreateManagedHostOutcome>
  renameOrganization(organizationId: string, name: string): Promise<boolean>
  readonly connectionsUrl: string
  readonly consoleUrl: string
}

export async function createManagedHost(
  cloud: SolusCloudApi,
  organizationId: string,
  { label, spec }: { label?: string; spec?: ManagedHostSpecRequest } = {},
): Promise<CreateManagedHostOutcome> {
  const body: CreateManagedHostRequest = { organizationId }
  if (label) body.label = label
  if (spec && Object.keys(spec).length > 0) body.spec = spec
  const result = await cloud.createManagedHost({ body })
  switch (result.kind) {
    case 'ok': return { ok: true, hostId: result.value.hostId }
    case 'problem': return { ok: false, code: result.code, message: result.detail }
    case 'invalid-response': return { ok: false, code: 'invalid_response', message: null }
    default: return { ok: false, code: null, message: null }
  }
}

export function webCloudAccount(origin: string, session: CloudAccountSession, fetchImpl?: typeof fetch, shellSettingsJson?: string): CloudAccount {
  let unreadShellSettings = shellSettingsJson
  const cloud = webCloudApi(origin, session, { fetch: fetchImpl })
  return {
    session,
    connectionsUrl: `${origin}/connections`,
    consoleUrl: origin,
    async readAccount() {
      const result = await cloud.getAccount()
      return result.kind === 'ok' ? result.value : null
    },
    async takeShellSettings() {
      const json = unreadShellSettings
      unreadShellSettings = undefined
      if (json === undefined) return null
      const { accountSettingsResponseSchema } = await import('@solus/contracts/settings')
      return accountSettingsResponseSchema.parse(JSON.parse(json))
    },
    async startConnection(provider) {
      const result = await cloud.startVaultSignIn({ body: { ref: { kind: 'provider', provider } } })
      return result.kind === 'ok' ? result.value : null
    },
    signOut: () => session.signOut(),
    completeOnboarding: async () => (await cloud.completeOnboarding()).kind === 'ok',
    createManagedHost: (organizationId, options) => createManagedHost(cloud, organizationId, options),
    async renameOrganization(organizationId, name) {
      const organization = await cloud.getOrganization({ path: { organizationId } })
      if (organization.kind !== 'ok') return false
      return (await cloud.updateOrganization({ path: { organizationId }, version: organization.value.version, body: { name } })).kind === 'ok'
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
