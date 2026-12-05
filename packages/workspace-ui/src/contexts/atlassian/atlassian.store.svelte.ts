import type { AtlassianApiTokenInput, AtlassianJiraProject, AtlassianProduct, AtlassianStatus } from '@solus/contracts/atlassian'
import { serverConnections } from '@solus/client-core/server-connections'
import { subscribeAllHosts } from '@solus/client-core/host-events'
import { localApi } from '@solus/client-core/local-api'
import { SvelteMap } from 'svelte/reactivity'
import { isSolusApiId } from '@solus/contracts/uplink'


export interface AtlassianConnectFailure {
  message: string
}

export const ATLASSIAN_SIGNUP_URL = 'https://www.atlassian.com/software/jira/free'

const PRODUCT_LABELS = {
  jira: 'Jira',
} satisfies Record<AtlassianProduct, string>

export class AtlassianStore {
  private statuses = new SvelteMap<string, AtlassianStatus>()
  private loadedServers = new SvelteMap<string, boolean>()
  private connectingServers = new SvelteMap<string, boolean>()
  private awaitingBrowserServers = new SvelteMap<string, boolean>()
  private failures = new SvelteMap<string, AtlassianConnectFailure>()
  private statusRequests = new Map<string, Promise<void>>()
  private statusGenerations = new Map<string, number>()

  status(serverId: string | null | undefined): AtlassianStatus | null {
    return serverId ? (this.statuses.get(serverId) ?? null) : null
  }

  statusLoaded(serverId: string | null | undefined): boolean {
    return serverId ? this.loadedServers.get(serverId) === true : false
  }

  connected(serverId: string | null | undefined): boolean {
    return this.status(serverId)?.connected === true
  }

  oauthAvailable(serverId: string | null | undefined): boolean {
    return this.status(serverId)?.oauthAvailable === true
  }

  apiTokenAvailable(serverId: string | null | undefined): boolean {
    return this.status(serverId)?.apiTokenAvailable === true
  }

  connectedWithApiToken(serverId: string | null | undefined): boolean {
    return this.status(serverId)?.authMethod === 'apiToken'
  }

  siteName(serverId: string | null | undefined): string {
    const status = this.status(serverId)
    return status?.siteName || (status?.siteUrl ?? '').replace(/^https:\/\//, '')
  }

  productSummary(serverId: string | null | undefined): string {
    const labels = (this.status(serverId)?.products ?? []).map((product) => PRODUCT_LABELS[product])
    if (labels.length === 0) return 'No products'
    if (labels.length === 1) return labels[0]!
    return `${labels.slice(0, -1).join(', ')} and ${labels.at(-1)}`
  }

  ensureStatus(serverId: string): Promise<void> {
    if (this.statusLoaded(serverId)) return Promise.resolve()
    const pending = this.statusRequests.get(serverId)
    if (pending) return pending
    const request = this.loadStatus(serverId)
    this.statusRequests.set(serverId, request)
    return request
  }

  async refreshStatus(serverId: string): Promise<void> {
    const request = this.loadStatus(serverId)
    this.statusRequests.set(serverId, request)
    await request
  }

  private async loadStatus(serverId: string): Promise<void> {
    const generation = (this.statusGenerations.get(serverId) ?? 0) + 1
    this.statusGenerations.set(serverId, generation)
    this.loadedServers.set(serverId, false)
    try {
      const status = await serverConnections.apiFor(serverId).atlassianStatus()
      if (generation === this.statusGenerations.get(serverId)) this.statuses.set(serverId, status)
    } catch (e) {
      console.error('atlassianStatus failed', e)
    } finally {
      if (generation === this.statusGenerations.get(serverId)) {
        this.loadedServers.set(serverId, true)
        this.statusRequests.delete(serverId)
      }
    }
  }

  connecting(serverId: string | null | undefined): boolean {
    return serverId ? this.connectingServers.get(serverId) === true : false
  }

  awaitingBrowser(serverId: string | null | undefined): boolean {
    return serverId ? this.awaitingBrowserServers.get(serverId) === true : false
  }

  failure(serverId: string | null | undefined): AtlassianConnectFailure | null {
    return serverId ? (this.failures.get(serverId) ?? null) : null
  }

  async startOAuth(serverId: string): Promise<boolean> {
    if (this.connecting(serverId)) return false
    this.connectingServers.set(serverId, true)
    this.failures.delete(serverId)
    try {
      const callbackBaseUrl = isSolusApiId(serverId) ? serverConnections.httpOriginFor(serverId) : undefined
      const result = await serverConnections.apiFor(serverId).atlassianStartOAuth(callbackBaseUrl)
      if (!result.ok) {
        this.failures.set(serverId, { message: result.error })
        return false
      }
      this.awaitingBrowserServers.set(serverId, true)
      await localApi.openExternal(result.authUrl)
      return true
    } catch (e) {
      console.error('atlassianStartOAuth failed', e)
      this.failures.set(serverId, { message: 'Could not start the Atlassian sign-in.' })
      return false
    } finally {
      this.connectingServers.set(serverId, false)
    }
  }

  async connectApiToken(serverId: string, input: AtlassianApiTokenInput): Promise<boolean> {
    if (this.connecting(serverId)) return false
    this.connectingServers.set(serverId, true)
    this.failures.delete(serverId)
    try {
      const result = await serverConnections.apiFor(serverId).atlassianConnectApiToken(input)
      if (!result.ok) {
        this.failures.set(serverId, { message: result.error })
        return false
      }
      this.awaitingBrowserServers.set(serverId, false)
      this.jiraProjectsByServer.delete(serverId)
      await this.refreshStatus(serverId)
      return true
    } catch (e) {
      console.error('atlassianConnectApiToken failed', e)
      this.failures.set(serverId, { message: 'Could not connect with this API token.' })
      return false
    } finally {
      this.connectingServers.set(serverId, false)
    }
  }

  async cancelBrowserWait(serverId: string): Promise<void> {
    this.awaitingBrowserServers.set(serverId, false)
    try {
      await serverConnections.apiFor(serverId).atlassianCancelOAuth()
    } catch (e) {
      console.error('atlassianCancelOAuth failed', e)
    }
  }

  async disconnect(serverId: string): Promise<void> {
    try {
      await serverConnections.apiFor(serverId).atlassianDisconnect()
      this.failures.delete(serverId)
      this.jiraProjectsByServer.delete(serverId)
      await this.refreshStatus(serverId)
    } catch (e) {
      console.error('atlassianDisconnect failed', e)
    }
  }

  clearFailure(serverId: string): void {
    this.failures.delete(serverId)
  }

  jiraProjectsByServer = new SvelteMap<string, AtlassianJiraProject[]>()
  private jiraProjectsLoadingByServer = new SvelteMap<string, boolean>()
  private jiraProjectsErrors = new SvelteMap<string, string>()

  jiraProjects(serverId: string | null | undefined): AtlassianJiraProject[] {
    return serverId ? (this.jiraProjectsByServer.get(serverId) ?? []) : []
  }

  jiraProjectsLoading(serverId: string | null | undefined): boolean {
    return serverId ? this.jiraProjectsLoadingByServer.get(serverId) === true : false
  }

  jiraProjectsError(serverId: string | null | undefined): string | null {
    return serverId ? (this.jiraProjectsErrors.get(serverId) ?? null) : null
  }

  async loadJiraProjects(serverId: string): Promise<void> {
    if (this.jiraProjectsLoading(serverId)) return
    this.jiraProjectsLoadingByServer.set(serverId, true)
    this.jiraProjectsErrors.delete(serverId)
    try {
      this.jiraProjectsByServer.set(
        serverId,
        await serverConnections.apiFor(serverId).atlassianJiraProjects(),
      )
    } catch (e) {
      console.error('atlassianJiraProjects failed', e)
      this.jiraProjectsErrors.set(serverId, e instanceof Error ? e.message : String(e))
      void this.refreshStatus(serverId)
    } finally {
      this.jiraProjectsLoadingByServer.set(serverId, false)
    }
  }

  listenForOAuthCompletion(): () => void {
    return subscribeAllHosts('atlassian.oauthCompleted', (serverId, event) => {
      this.awaitingBrowserServers.set(serverId, false)
      if (event.connected) {
        this.failures.delete(serverId)
        void this.refreshStatus(serverId)
        return
      }
      if (event.error) this.failures.set(serverId, { message: event.error })
    })
  }
}

export const atlassianStore = new AtlassianStore()
