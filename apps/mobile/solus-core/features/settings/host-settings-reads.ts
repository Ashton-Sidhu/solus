import { settledHostUpdate } from '@solus/client-core/server-update-steps'
import type { HostEventName } from '@solus/contracts/host-events'
import type { HostUpdateStatus } from '@solus/contracts/host-update-types'
import type { Integration, IntegrationConnection, IntegrationPlace, IntegrationPlaceKeys } from '@solus/contracts/integration-types'
import type { Automation, ProjectConfig, VoiceModelStatus } from '@solus/contracts/types'
import type { VaultState } from '@solus/contracts/vault-items'
import { HostQuery, type HostRead } from '../../lib/host-query'
import type { Listeners } from '../../lib/listeners'
import type { HostConnection } from '../hosts/host-connections'

export interface HostSettingsReadsDeps {
  connectionFor(hostId: string): HostConnection | null
  connectionChanges: Pick<Listeners, 'subscribe'>
  scope(): string
  resumed?: Pick<Listeners, 'subscribe'>
}

export interface AutomationRead {
  readonly automation: Automation | null
}

export interface McpPlaceServers {
  readonly integrations: readonly Integration[]
  readonly keys: IntegrationPlaceKeys
}

export class HostSettingsReads {
  readonly updateStatus: HostQuery<null, HostUpdateStatus>
  readonly projectConfig: HostQuery<string, ProjectConfig>
  readonly automations: HostQuery<null, Automation[]>
  readonly automation: HostQuery<string, AutomationRead>
  readonly mcpStartup: HostQuery<null, import('@solus/contracts/agent-auth').McpStartupIssue[]>
  readonly mcpServers: HostQuery<null, Integration[]>
  readonly mcpConnections: HostQuery<null, IntegrationConnection[]>
  readonly mcpPlaceServers: HostQuery<IntegrationPlace, McpPlaceServers>
  readonly voiceModel: HostQuery<null, VoiceModelStatus>
  readonly vault: HostQuery<null, VaultState>

  constructor(deps: HostSettingsReadsDeps) {
    const query = <I, T>(read: HostRead<I, T>, topic?: HostEventName) => new HostQuery<I, T>({
      connectionFor: deps.connectionFor,
      connectionChanges: deps.connectionChanges,
      scope: deps.scope,
      ...(deps.resumed ? { resumed: deps.resumed } : {}),
      staleTimeMs: 0,
      read,
      ...(topic ? { follow: (connection: HostConnection, changed: () => void) => connection.events.subscribe(topic, () => changed()) } : {}),
    })
    this.updateStatus = query(({ api }) => api.hostUpdateStatus().then(settledHostUpdate), 'host.updateStatusChanged')
    this.projectConfig = query(async ({ api }, path) => (await api.projectConfigLoad(path)) ?? { version: 1 })
    this.automations = query(({ api }) => api.automationList(), 'automation.changed')
    this.automation = query(async ({ api }, automationId) => ({ automation: await api.automationRead(automationId) }))
    this.mcpStartup = query(({ api }) => api.mcpStartupList(), 'integration.changed')
    this.mcpServers = query(({ api }) => api.integrationList(), 'integration.changed')
    this.mcpConnections = query(({ api }) => api.integrationConnectionList(), 'integration.connectionChanged')
    this.mcpPlaceServers = query<IntegrationPlace, McpPlaceServers>(async ({ api }, place) => {
      const [integrations, keys] = await Promise.all([api.integrationList(), api.integrationPlace(place)])
      return { integrations, keys }
    }, 'integration.changed')
    this.voiceModel = query(({ api }) => api.voiceModelStatus(), 'voice.modelStatusChanged')
    this.vault = query(({ api }) => api.vaultList(), 'vault.changed')
  }

  forgetHost(hostId: string): void {
    for (const query of this.queries()) query.forgetHost(hostId)
  }

  forgetScope(): void {
    for (const query of this.queries()) query.forgetScope()
  }

  private queries(): { forgetHost(hostId: string): void; forgetScope(): void }[] {
    return [this.updateStatus, this.projectConfig, this.automations, this.automation, this.mcpStartup, this.mcpServers, this.mcpConnections, this.mcpPlaceServers, this.voiceModel, this.vault]
  }
}
