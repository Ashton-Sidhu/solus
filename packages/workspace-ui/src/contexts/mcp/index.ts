import { IntegrationPromptsStore, IntegrationResourceListsStore, IntegrationSkillsStore } from './host-project-lists.svelte'
import { IntegrationsStore } from './integrations.store.svelte'
import { McpTasksStore, ResourceWatchesStore } from './session-host-records.svelte'
import { McpPlacesStore } from './mcp-places.svelte'
import { CliSetupsStore } from './cli-setups.svelte'

export { McpFound, McpDiscovery, type FoundBatch, type FoundTest } from './mcp-found.svelte'
export type { CloudSignInPort, ConnectionsStatus, IntegrationConnectFlow } from './integration-sign-ins.svelte'
export type { CliApiTokenInput, CliSetupState } from './cli-setups.svelte'

class McpStore {
  readonly integrations = new IntegrationsStore()
  readonly skills = new IntegrationSkillsStore()
  readonly prompts = new IntegrationPromptsStore()
  readonly resources = new IntegrationResourceListsStore()
  readonly places = new McpPlacesStore()
  readonly tasks = new McpTasksStore()
  readonly watches = new ResourceWatchesStore()
  readonly cliSetups = new CliSetupsStore((url) => this.integrations.openInBrowser(url))

  constructor() {
    this.integrations.useCliSetup((serverId, integrationId) => void this.cliSetups.start(serverId, integrationId))
  }
}

export const mcpStore = new McpStore()
