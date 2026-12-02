import { IntegrationPromptsStore, IntegrationResourceListsStore } from './host-project-lists.svelte'
import { IntegrationsStore } from './integrations.store.svelte'
import { McpTasksStore, ResourceWatchesStore } from './session-host-records.svelte'
import { McpPlacesStore } from './mcp-places.svelte'
import { CliSetupsStore } from './cli-setups.svelte'

export { McpFound, McpDiscovery, type FoundTest } from './mcp-found.svelte'
export type { CloudSignInPort, ConnectionsStatus, IntegrationConnectFlow } from './integration-sign-ins.svelte'
export type { CliApiTokenInput, CliSetupState } from './cli-setups.svelte'

/**
 * The MCP state of this client on desktop and web (docs/plans/mcp-first-class.md):
 * one owner, with one sub-owner for each kind of record. `McpDiscovery` is
 * the found servers of every host one MCP page shows, and `McpFound` those of
 * one of them; both live as long as that page.
 *
 * Not in `contexts/index.ts`: the first screen does not import this module.
 * The app loads it after the first paint (`app-core.ts`), and the settings,
 * the conversation, and the composer menus load it with their own code. The
 * chips of attached resources are on the first screen, so they are
 * `resourceAttachments`, apart from it.
 */
class McpStore {
  /** The integrations of each host, their tools, facts, command processes, and the caller's connections and sign-ins. */
  readonly integrations = new IntegrationsStore()
  /** The MCP prompt lists of each host and project, for the `/` menu. */
  readonly prompts = new IntegrationPromptsStore()
  /** The MCP resource lists of each host and project, for the `@` menu. */
  readonly resources = new IntegrationResourceListsStore()
  /** The projects and codebases of each host as MCP scopes (docs/plans/project-mcp-servers.md decision 11). */
  readonly places = new McpPlacesStore()
  /** The MCP tasks of each session. */
  readonly tasks = new McpTasksStore()
  /** The resource watches of each session. */
  readonly watches = new ResourceWatchesStore()
  /** The person's setup of the Atlassian CLI server on each host (docs/plans/atlassian-cli-server.md §13). */
  readonly cliSetups = new CliSetupsStore((url) => this.integrations.openInBrowser(url))

  constructor() {
    // Connect on a `cli` server is its setup, not a sign-in.
    this.integrations.useCliSetup((serverId, integrationId) => void this.cliSetups.start(serverId, integrationId))
  }
}

export const mcpStore = new McpStore()
