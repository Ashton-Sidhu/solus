import {
  accountResponseSchema,
  directoryResponseSchema,
  managedHostStartResponseSchema,
  type AccountResponse,
  type ManagedHostLifecycle,
  type UplinkDirectory,
} from '@solus/contracts/uplink'
import type { z } from 'zod'
import type { AccountSettingsResponse } from '@solus/contracts/settings'
import { settingsCloudRequests, type SettingsCloudRequests } from '@solus/client-core/settings-requests'
import { agentProfileCloudRequests, type AgentProfileCloudRequests } from '@solus/client-core/agent-profile-requests'
import { accountDocumentCall, type AccountDocumentCall } from '@solus/client-core/account-documents'


export class AccountUnauthorizedError extends Error {
  constructor() {
    super('The Solus account refused the access token.')
    this.name = 'AccountUnauthorizedError'
  }
}

export class AccountUnavailableError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message)
  }
}

export class CloudAccountClient {
  constructor(
    public origin: string,
    private readonly fetchImpl: typeof fetch,
  ) {}

  async account(accessToken: string): Promise<AccountResponse> {
    return parseResponse(accountResponseSchema, await this.call(accessToken, '/v1/account'), 'account')
  }

  async directory(accessToken: string): Promise<UplinkDirectory> {
    const directory = await parseResponse(directoryResponseSchema, await this.call(accessToken, '/v1/hosts'), 'host directory')
    return { directoryUrl: this.origin, ...directory }
  }

  async startManagedHost(accessToken: string, hostId: string): Promise<ManagedHostLifecycle | null> {
    const response = await this.call(accessToken, `/v1/hosts/${encodeURIComponent(hostId)}/start`, { method: 'POST' })
    return (await parseResponse(managedHostStartResponseSchema, response, 'host start')).lifecycle
  }

  async removeHost(accessToken: string, hostId: string): Promise<void> {
    try {
      await this.call(accessToken, `/v1/hosts/${encodeURIComponent(hostId)}`, { method: 'DELETE' })
    } catch (error) {
      if (!(error instanceof AccountUnavailableError && error.status === 404)) throw error
    }
  }

  async renameHost(accessToken: string, hostId: string, label: string): Promise<void> {
    await this.call(accessToken, `/v1/hosts/${encodeURIComponent(hostId)}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ label }),
    })
  }

  settingsRequests(accessToken: () => Promise<string | null>, onUnauthorized: () => void, takeStartupSettings?: () => Promise<AccountSettingsResponse | null>): SettingsCloudRequests {
    return settingsCloudRequests((request) => this.accountRequest(request, accessToken, onUnauthorized), takeStartupSettings)
  }

  agentProfileRequests(accessToken: () => Promise<string | null>, onUnauthorized: () => void): AgentProfileCloudRequests {
    return agentProfileCloudRequests((request) => this.accountRequest(request, accessToken, onUnauthorized))
  }

  accountDocuments(accessToken: () => Promise<string | null>, onUnauthorized: () => void): AccountDocumentCall {
    return accountDocumentCall((request) => this.accountRequest(request, accessToken, onUnauthorized))
  }

  private accountRequest(request: { method: string; path: string; body?: unknown }, accessToken: () => Promise<string | null>, onUnauthorized: () => void): Promise<Response | null | 'signed-out'> {
    return (async () => {
      const token = await accessToken()
      if (!token) return 'signed-out'
      const headers = new Headers({ accept: 'application/json', authorization: `Bearer ${token}` })
      if (request.body) headers.set('content-type', 'application/json')
      let response: Response
      try {
        response = await this.fetchImpl(`${this.origin}${request.path}`, {
          method: request.method,
          headers,
          body: request.body ? JSON.stringify(request.body) : undefined,
          signal: AbortSignal.timeout(15_000),
        })
      } catch {
        return null
      }
      if (response.status === 401) onUnauthorized()
      return response
    })()
  }

  private async call(accessToken: string, path: string, init: RequestInit = {}): Promise<Response> {
    let response: Response
    try {
      response = await this.fetchImpl(`${this.origin}${path}`, {
        ...init,
        headers: { accept: 'application/json', authorization: `Bearer ${accessToken}`, ...init.headers },
        signal: AbortSignal.timeout(15_000),
      })
    } catch {
      throw new AccountUnavailableError('The account website did not answer.')
    }
    if (response.status === 401) throw new AccountUnauthorizedError()
    if (!response.ok) throw new AccountUnavailableError(`The account website answered ${response.status}.`, response.status)
    return response
  }
}

async function parseResponse<T>(schema: z.ZodType<T>, response: Response, what: string): Promise<T> {
  const parsed = schema.safeParse(await response.json().catch(() => null))
  if (!parsed.success) throw new AccountUnavailableError(`The ${what} response was not understood.`)
  return parsed.data
}
