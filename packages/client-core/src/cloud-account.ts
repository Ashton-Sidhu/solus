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

/**
 * The signed-in Solus Cloud account, as cloud onboarding uses it
 * (docs/plans/cloud-onboarding.md). It exists only on the web client served at the
 * account origin: the page's `WebTokenSession` gives an account-plane access token for
 * each call, and the same origin serves `/v1`. The desktop app and a
 * client paired to a machine have none, and so get the host onboarding flow.
 */
/** The part of the page's sign-in that the account uses. */
export type CloudAccountSession = Pick<WebTokenSession, 'accessToken' | 'signOut' | 'state' | 'onChange'>

export interface CloudAccount {
  /** The sign-in this account's calls use; its state is who is signed in. */
  readonly session: CloudAccountSession
  /** Null when signed out or the account origin could not be reached. */
  readAccount(): Promise<AccountResponse | null>
  /**
   * The settings the shell carried, for the first settings read: null after the first
   * call, and for a write before it, which makes them old. Throws when they do not decode.
   */
  takeShellSettings(): Promise<AccountSettingsResponse | null>
  /** Every connection in the account vault, never its material; null means the read failed. */
  readConnections(): Promise<VaultConnection[] | null>
  /** Starts connecting GitHub, Google, or Atlassian: the browser sign-in to open; null when it did not start. */
  startConnection(provider: VaultOAuthProvider): Promise<VaultConnectResult | null>
  /**
   * Ends the website's cookie session, which is the web client's grant: every token
   * made from it ends with it. False when the website did not confirm it.
   */
  signOut(): Promise<boolean>
  /** Records that the account finished or skipped onboarding; false when the call failed. */
  completeOnboarding(): Promise<boolean>
  /**
   * Creates the organization's managed host; its host id, or why Solus Cloud did not.
   * The label is the host's friendly name; whatever the spec leaves out is Solus
   * Cloud's default, so no options at all is the generic host.
   */
  createManagedHost(
    organizationId: string,
    options?: { label?: string; spec?: ManagedHostSpecRequest },
  ): Promise<CreateManagedHostOutcome>
  /** Shares a machine the account linked with one organization, or takes that share back (R15). */
  shareHost(hostId: string, organizationId: string, enabled: boolean): Promise<boolean>
  /**
   * Renames an organization the caller owns, which also ends its pending name
   * (`PATCH /v1/orgs/:organizationId/settings`, docs/plans/one-page-onboarding.md §3.3).
   * False when Solus Cloud did not confirm it.
   */
  renameOrganization(organizationId: string, name: string): Promise<boolean>
  /** The account page where GitHub, Google and Atlassian are connected. */
  readonly connectionsUrl: string
  /** The account website, where the account and its organizations are managed. */
  readonly consoleUrl: string
}

/** The `POST /v1/hosts` body: a label or spec left out is Solus Cloud's default. */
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

/** Decodes the `POST /v1/hosts` answer; a null response is one that never came. */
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

/**
 * `shellSettingsJson` is the settings the account origin's shell carried for the first
 * screen (docs/plans/web-session-tokens.md, decision 4), as JSON text: the settings
 * schema loads with the workspace, not with the page's first code.
 */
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

/**
 * Web boot records the account when the serving origin is the account origin and the
 * page is signed in: whether onboarding is due must be known before the workspace
 * paints, or the draft composer flashes before it. The shell's account answers that
 * with no request; with none, the read starts at once.
 */
export function configureCloudAccount(account: CloudAccount | null, shellAccount?: AccountResponse): void {
  configured = account
  startupRead = account ? (shellAccount ? Promise.resolve(shellAccount) : account.readAccount()) : null
}

/** The account read web boot started; null when there is no cloud account. One answer, shared. */
export function startupAccountRead(): Promise<AccountResponse | null> | null {
  return startupRead
}

export function cloudAccount(): CloudAccount | null {
  return configured
}
