import { settledHostUpdate } from '@solus/client-core/server-update-steps'
import type { HostEventName } from '@solus/contracts/host-events'
import type { HostUpdateStatus } from '@solus/contracts/host-update-types'
import type { Integration, IntegrationConnection, IntegrationFacts, IntegrationIdleStop, IntegrationPlace, IntegrationPlaceKeys } from '@solus/contracts/integration-types'
import type { CommandProcessActionKind } from '@solus/contracts/integrations/command-server'
import type { Permission } from '@solus/contracts/permissions'
import type { Automation, FolderEntry, ProjectConfig, VoiceModelStatus } from '@solus/contracts/types'
import type { VaultState } from '@solus/contracts/vault-items'
import { HostQuery, type HostQueryDeps, type HostRead } from '../../lib/host-query'
import { settle } from '../../lib/settle'
import type { Listeners } from '../../lib/listeners'
import type { HostConnection } from '../hosts/host-connections'

export interface HostSettingsReadsDeps {
  connectionFor(hostId: string): HostConnection | null
  connectionChanges: Pick<Listeners, 'subscribe'>
  scope(): string
  may(hostId: string, permission: Permission): boolean
  resumed?: Pick<Listeners, 'subscribe'>
}

export interface AutomationRead {
  readonly automation: Automation | null
}

export interface McpPlaceServers {
  readonly integrations: readonly Integration[]
  readonly keys: IntegrationPlaceKeys
}

interface McpProcess {
  facts: IntegrationFacts
  isStarting: boolean
}

export class HostSettingsReads {
  readonly updateStatus: HostQuery<null, HostUpdateStatus>
  readonly projectConfig: HostQuery<string, ProjectConfig>
  readonly missingFolders: HostQuery<null, FolderEntry[]>
  readonly automations: HostQuery<null, Automation[]>
  readonly automation: HostQuery<string, AutomationRead>
  readonly mcpStartup: HostQuery<null, import('@solus/contracts/agent-auth').McpStartupIssue[]>
  readonly mcpServers: HostQuery<null, Integration[]>
  readonly mcpProcess: HostQuery<string, McpProcess>
  readonly mcpConnections: HostQuery<null, IntegrationConnection[]>
  readonly mcpPlaceServers: HostQuery<IntegrationPlace, McpPlaceServers>
  readonly voiceModel: HostQuery<null, VoiceModelStatus>
  readonly vault: HostQuery<null, VaultState>

  constructor(private readonly deps: HostSettingsReadsDeps) {
    const query = <I, T>(read: HostRead<I, T>, topic?: HostEventName) => {
      const options: HostQueryDeps<I, T> = { ...deps, staleTimeMs: 0, read }
      if (topic) options.follow = (connection, changed) => connection.events.subscribe(topic, () => changed())
      return new HostQuery(options)
    }
    this.updateStatus = query(({ api }) => api.hostUpdateStatus().then(settledHostUpdate), 'host.updateStatusChanged')
    this.projectConfig = query(async ({ api }, path) => (await api.projectConfigLoad(path)) ?? { version: 1 })
    this.missingFolders = query(async ({ api }) => (await api.listFolders({ includeMissing: true })).filter((folder) => folder.isMissing), 'folders.changed')
    this.automations = query(({ api }) => api.automationList(), 'automation.changed')
    this.automation = query(async ({ api }, automationId) => ({ automation: await api.automationRead(automationId) }))
    this.mcpStartup = query(({ api }) => api.mcpStartupList(), 'integration.changed')
    this.mcpServers = query(({ api }) => api.integrationList(), 'integration.changed')
    this.mcpProcess = new HostQuery<string, McpProcess>({
      ...deps,
      staleTimeMs: 0,
      read: async ({ api }, id) => ({ facts: await api.integrationFacts({ id }), isStarting: false }),
      follow: (connection, changed) => connection.events.subscribe('integration.changed', (event) => {
        if ('integrationId' in event) changed(id => id === event.integrationId)
      }),
    })
    this.mcpConnections = query(({ api }) => api.integrationConnectionList(), 'integration.connectionChanged')
    this.mcpPlaceServers = query<IntegrationPlace, McpPlaceServers>(async ({ api }, place) => {
      const [integrations, keys] = await Promise.all([api.integrationList(), api.integrationPlace(place)])
      return { integrations, keys }
    }, 'integration.changed')
    this.voiceModel = query(({ api }) => api.voiceModelStatus(), 'voice.modelStatusChanged')
    this.vault = query(({ api }) => api.vaultList(), 'vault.changed')
  }

  async setMcpIdleStop(hostId: string, id: string, idleStop: IntegrationIdleStop): Promise<void> {
    const connection = this.deps.connectionFor(hostId)
    if (connection?.state.readiness !== 'ready') throw new Error('Reconnect to this host.')
    if (!this.deps.may(hostId, 'host.admin')) throw new Error('Only a host administrator can change the idle timeout.')
    const scope = this.deps.scope()
    const generation = connection.state.sessionGeneration
    const result = await settle(() => connection.api.integrationUpdate({ id, idleStop }))
    if (this.deps.scope() !== scope || this.deps.connectionFor(hostId) !== connection || connection.state.sessionGeneration !== generation) return
    if (!result.ok) throw result.error
  }

  async runMcpCommand(hostId: string, integrationId: string, kind: CommandProcessActionKind): Promise<void> {
    const key = this.mcpProcess.key(hostId, integrationId)
    const state = this.mcpProcess.stateOf(key)
    const stop = kind === 'stop' || kind === 'cancel'
    if (!this.deps.may(hostId, stop ? 'host.use' : 'host.admin')) return
    if (kind === 'cancel' ? state.kind !== 'loading' || !state.value?.isStarting : state.kind !== 'ready') return
    await this.mcpProcess.readWith(key, async ({ api }, id, { previous, show }) => {
      if (stop) {
        if (previous) show({ ...previous, isStarting: false })
        await api.integrationProcessStop({ id })
        return { facts: await api.integrationFacts({ id }), isStarting: false }
      }
      if (previous) show({ ...previous, isStarting: true })
      return { facts: await api.integrationProcessStart({ id, recheck: kind === 'test-again' }), isStarting: false }
    })
  }

  forgetHost(hostId: string): void {
    for (const query of this.queries()) query.forgetHost(hostId)
  }

  forgetScope(): void {
    for (const query of this.queries()) query.forgetScope()
  }

  private queries(): { forgetHost(hostId: string): void; forgetScope(): void }[] {
    return [this.updateStatus, this.projectConfig, this.missingFolders, this.automations, this.automation, this.mcpStartup, this.mcpServers, this.mcpProcess, this.mcpConnections, this.mcpPlaceServers, this.voiceModel, this.vault]
  }
}
