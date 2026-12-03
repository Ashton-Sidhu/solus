import { ATLASSIAN_CLI_SERVER_ADDRESS } from '@solus/contracts/atlassian-cli'
import type { Integration, IntegrationAuthChoice, IntegrationEnvValue, IntegrationPlace, IntegrationUrlCreateRequest } from '@solus/contracts/integration-types'
import { IntegrationSignIn } from '@solus/contracts/integrations/integration-sign-in'
import { SetupHandoff, type IntegrationSetupNeed } from '@solus/contracts/integrations/setup-handoff'
import { readServerSource, type ServerSource } from '@solus/contracts/integrations/server-source'
import { SvelteSet } from 'svelte/reactivity'
import { mcpStore } from '../../../contexts/mcp'
import { INTEGRATION_OAUTH_LOOPBACK_URL } from '@solus/contracts/integrations/oauth-callback'
import { ATLASSIAN_CLI_NAME, ATLASSIAN_CLI_SLUG, type AtlassianConnectionMethod } from '../atlassian-cli/lib/cli-setup-steps'
import { IntegrationLabels, serverName, serverSlug, type ConnectStep, type ServerNameBase } from './integration-labels'
import { McpAddressForm } from './mcp-address-form.svelte'
import type { McpCatalog } from './mcp-catalog.svelte'
import { envNamesOf, McpCommandForm } from './mcp-command.svelte'

/** What the connect dialog opens for: a server on the host, or a catalog entry to add first. */
export interface ConnectRequest {
  name: string
  url: string
  icon?: string
  integrationId?: string
  /** The vendor's setup page, from a Solus catalog entry (§13.5). */
  authHelp?: string
  /**
   * Add a server the person describes in one field: an address, a command
   * (docs/plans/mcp-first-class.md §7.7), or the JSON of a setup page. The
   * first step is that field, in place of the sign-in. `name` and `url` are empty.
   */
  addsServer?: boolean
  /** What the one field starts with, as `setSource` reads it. */
  source?: string
  /** A new server is available in this project or codebase only (docs/plans/project-mcp-servers.md); absent: in all projects. */
  place?: { place: IntegrationPlace; name: string }
  /**
   * The catalog's one Atlassian entry (docs/plans/atlassian-cli-server.md
   * decision 1): the first step asks how to connect, through the Rovo MCP
   * server (`url`, and `integrationId` when the host has its record) or
   * through the Atlassian CLI.
   */
  asksConnectionMethod?: boolean
  /**
   * A new server from the catalog (docs/plans/mcp-add-server.md): the first
   * step asks for the words that tell it apart, such as the account. The
   * server keeps this name and tool prefix before them.
   */
  nameBase?: ServerNameBase
}

/**
 * The form before the add: `source` is the one field, which reads as an
 * address or a command; `url` is the whole address form, with the sign-in
 * method, which opens after the host refused an address.
 */
export type AddForm = 'source' | 'url'

/**
 * One run of the connect dialog (docs/integrations.md): add the server when it
 * is new, sign in, then choose the tools agents may use. The choice is a draft
 * until Connect saves it. Closing before the end takes back what this run
 * added, so Cancel leaves the host as it was. Ephemeral: it lives as long as
 * the dialog.
 */
export class McpConnect {
  integrationId = $state<string | null>(null)
  /** The tools the person turned off in this dialog. */
  readonly disabledDraft = new SvelteSet<string>()
  isDone = $state(false)
  isSaving = $state(false)
  saveError = $state('')
  /** The form of a command; null when the dialog opened for a server it knows. */
  readonly command: McpCommandForm | null
  /** The form the person fills before the add: null once an address went on to its sign-in, and for a known server. */
  addForm = $state<AddForm | null>(null)
  /** The one field, as the person typed it; pasted JSON becomes the address or the command line it names. */
  source = $state('')
  /** The field's problem after Continue, such as JSON that names two servers. */
  sourceProblem = $state<string | null>(null)
  /** The fields came from pasted JSON, so the dialog says so. */
  isFilledFromConfig = $state(false)
  /** The server at an address this run adds or connects: the request's, or the one the person typed. */
  target = $state({ name: '', url: '' })
  /** The URL form: the address, its name, and its Authentication. */
  readonly addressForm = new McpAddressForm()
  /** The Authentication the URL form chose, kept for Try again until the host has the record. */
  private pendingAuth: IntegrationAuthChoice | undefined
  /** The header values the URL form took, given to the host once the record exists. */
  private pendingValues: IntegrationEnvValue[] = []
  /** The command started and listed its tools: the dialog goes on to them. */
  isCommandStarted = $state(false)
  /** How the Atlassian entry connects, once the person chose. Null while the first step asks, and for each other server. */
  method = $state<AtlassianConnectionMethod | null>(null)
  /** The person named the new server, when the request asks (`nameBase`). */
  private isNamed = $state(false)
  /** The slug of the server the person named: the base's, then their words. */
  private namedSlug: string | undefined
  /** The add of the Atlassian CLI server runs. */
  isAddingCliServer = $state(false)
  /** Why the add of the Atlassian CLI server stopped. */
  private cliAddError = $state('')
  private addedHere = false

  constructor(
    private readonly serverId: string,
    readonly request: ConnectRequest,
    private readonly catalog: McpCatalog,
    mayRunCommands: () => boolean = () => true,
  ) {
    // The record of the Rovo MCP server is this run's only after the person chose that method.
    this.integrationId = request.asksConnectionMethod ? null : request.integrationId ?? null
    this.target = { name: request.name, url: request.url }
    this.command = request.addsServer ? new McpCommandForm(serverId, mayRunCommands, null, request.place?.place) : null
    if (request.addsServer) this.addForm = 'source'
    if (request.addsServer && request.source) this.setSource(request.source)
    if (this.integration) this.seedDraft(this.integration)
  }

  get integration(): Integration | null {
    const id = this.integrationId
    return id ? mcpStore.integrations.states.get(this.serverId)?.integrations?.find((item) => item.id === id) ?? null : null
  }

  /**
   * What the field reads as. Once the host has the command this dialog added,
   * the field stays that command: an address would be a second server.
   */
  get sourceKind(): 'empty' | 'url' | 'command' | 'invalid' {
    if (this.integrationId && this.command) return 'command'
    return readServerSource(this.source).kind
  }

  get step(): ConnectStep {
    if (this.request.asksConnectionMethod && !this.method) return 'method'
    if (this.request.nameBase && !this.isNamed && !this.integrationId) return 'name'
    if (this.addForm === 'source' && !this.isCommandStarted) return this.sourceKind === 'command' ? 'command' : 'source'
    if (this.addForm === 'url') return 'address'
    const integration = this.integration
    return integration ? new IntegrationLabels(integration).connectStep(mcpStore.integrations.connection(this.serverId, integration.id)) : 'adding'
  }

  /** The reason the last Add stopped, while no record exists. */
  get addError(): string {
    if (this.method === 'cli') return this.integrationId ? '' : this.cliAddError
    const state = this.catalog.installs.get(this.target.url)
    return !this.integrationId && state?.kind === 'failed' ? state.message : ''
  }

  /**
   * What the person must set up at the vendor before Solus can connect, for
   * "Set up with an agent" (docs/plans/mcp-integrations.md §13.4): from the
   * refused probe while no record exists, else from the record's auth until
   * the person is connected.
   */
  get setupHandoff(): SetupHandoff | null {
    const need = this.setupNeed
    if (!need) return null
    return new SetupHandoff(need, {
      name: this.integration?.name ?? this.target.name,
      url: this.integration?.url ?? this.target.url,
      callbackUrl: need === 'oauth-client' ? INTEGRATION_OAUTH_LOOPBACK_URL : undefined,
      guideUrl: this.request.authHelp,
    })
  }

  private get setupNeed(): IntegrationSetupNeed | null {
    const integration = this.integration
    if (!integration) {
      const state = this.catalog.installs.get(this.target.url)
      return state?.kind === 'failed' ? state.setupNeed ?? null : null
    }
    return new IntegrationSignIn(integration).setupNeedFor(mcpStore.integrations.connection(this.serverId, integration.id))
  }

  /**
   * Hand the setup to an agent: keep a server this run added, so the person
   * finds it waiting in Settings, and close. The caller opens the conversation.
   */
  keepForHandoff(): void {
    this.addedHere = false
  }

  get isAdding(): boolean {
    const state = this.catalog.installs.get(this.target.url)
    return !this.integrationId && !!state && state.kind !== 'failed'
  }

  /** A save, the values, or the start of the command runs. */
  get isStartingCommand(): boolean {
    const id = this.integrationId
    return !!this.command?.isSaving || this.isSendingValues || (!!id && !!this.processes?.isStarting(id))
  }

  private isSendingValues = $state(false)

  private get processes() {
    return mcpStore.integrations.states.get(this.serverId)?.processes
  }

  /**
   * Start and test (§7.7): add the command, or save its changes, hand over the
   * values the person typed, then start it and list its tools. A step that
   * fails leaves the form open with the reason; the record stays until the
   * dialog closes, and the next try changes it.
   */
  async startCommand(): Promise<void> {
    const form = this.command
    if (!form || this.isStartingCommand) return
    const integration = await form.save(this.integration)
    if (!integration) return
    if (!this.integrationId) {
      this.addedHere = true
      this.integrationId = integration.id
    }
    const values = form.takeValues()
    const hasValues = mcpStore.integrations.connection(this.serverId, integration.id)?.status === 'connected'
    if (values) {
      this.isSendingValues = true
      const saved = await mcpStore.integrations.submitValues(this.serverId, integration.id, values)
      this.isSendingValues = false
      if (!saved) {
        const flow = mcpStore.integrations.connectFlow(this.serverId, integration.id)
        form.problem = { field: 'envNames', reason: flow?.kind === 'values' && flow.error ? flow.error : 'The host did not save the values.' }
        await mcpStore.integrations.cancel(this.serverId, integration.id)
        return
      }
    } else if (envNamesOf(integration).length > 0 && !hasValues) {
      form.problem = { field: 'envNames', reason: 'Enter a value for each environment variable.' }
      return
    }
    if (await this.processes?.start(integration.id)) {
      this.isCommandStarted = true
      this.seedDraft(integration)
    }
  }

  /** Cancel of a start that runs: the host stops the process (§7.7). */
  async cancelCommandStart(): Promise<void> {
    if (this.integrationId) await this.processes?.stop(this.integrationId)
  }

  /**
   * The person typed or pasted in the one field. Pasted JSON becomes the
   * address or the command line it names, and fills the rest of the form: the
   * name, the folder, the variables and their values, the headers, and a
   * static OAuth client ID. Typing changes only the address or the line.
   */
  setSource(text: string): void {
    if (this.addForm !== 'source') return
    this.sourceProblem = null
    const read: ServerSource = this.integrationId ? { kind: 'command', line: text, env: [] } : readServerSource(text)
    const isConfig = /^\s*[{"]/.test(text) && (read.kind === 'url' || read.kind === 'command')
    this.source = isConfig && read.kind === 'url' ? read.url : isConfig && read.kind === 'command' ? read.line : text
    if (read.kind === 'command' && this.command) this.fillCommand(read, isConfig)
    if (read.kind === 'url') this.fillAddress(read, isConfig)
    if (isConfig) this.isFilledFromConfig = true
    else if (read.kind === 'empty') this.isFilledFromConfig = false
  }

  private fillCommand(read: Extract<ServerSource, { kind: 'command' }>, isConfig: boolean): void {
    const form = this.command
    if (!form) return
    form.line = read.line
    if (!isConfig) return
    form.name = read.name ?? ''
    form.cwd = read.cwd ?? ''
    form.setVariables(read.env)
  }

  private fillAddress(read: Extract<ServerSource, { kind: 'url' }>, isConfig: boolean): void {
    const form = this.addressForm
    form.address = read.url
    if (!isConfig) return
    form.name = read.name ?? ''
    form.clientId = read.clientId ?? ''
    form.authKind = read.headers.length > 0 ? 'headers' : 'automatic'
    form.headers = read.headers.length > 0 ? read.headers.map((header) => ({ name: header.name, value: header.value ?? '' })) : [{ name: '', value: '' }]
  }

  /**
   * Continue on the one field: an address goes to the check and the sign-in,
   * as a catalog entry does; a command starts and lists its tools. The
   * sign-in method is chosen after the check, and only when the host refused.
   */
  async continueFromSource(): Promise<void> {
    if (this.addForm !== 'source') return
    const read = readServerSource(this.source)
    if (this.sourceKind === 'command') return this.startCommand()
    if (read.kind === 'invalid') {
      this.sourceProblem = read.reason
      return
    }
    if (read.kind !== 'url') return
    this.addForm = 'url'
    await this.continueWithAddress()
  }

  /** "Change" on the done server step, before the end: back to the one field, and what this run added is taken back. */
  get canChangeServer(): boolean {
    return !!this.request.addsServer && !this.isDone && (this.addForm === null || this.isCommandStarted)
  }

  async changeServer(): Promise<void> {
    if (!this.canChangeServer) return
    await this.dismiss()
    if (this.target.url) this.catalog.dismiss(this.target.url)
    this.addedHere = false
    this.integrationId = null
    this.isCommandStarted = false
    this.disabledDraft.clear()
    this.target = { name: '', url: '' }
    this.addForm = 'source'
  }

  /**
   * The address form's Continue: the dialog goes on as it does for a catalog
   * entry, to the check, the sign-in, and the tools. An address the host has
   * already goes to that server's sign-in, as the page's search does.
   */
  async continueWithAddress(): Promise<void> {
    if (this.addForm !== 'url') return
    const check = this.addressForm.check()
    if (!check) return
    const known = mcpStore.integrations.states.get(this.serverId)?.integrations?.find((integration) => integration.url === check.url) ?? null
    this.target = { name: known?.name ?? check.name, url: check.url }
    this.addForm = null
    this.addressForm.takeSecrets()
    if (known) {
      this.integrationId = known.id
      this.seedDraft(known)
      return
    }
    this.pendingAuth = check.auth
    this.pendingValues = check.values
    await this.start()
  }

  /** Back to the whole address form after the host refused the address: change it, or choose how it signs in. */
  editAddress(): void {
    if (this.integrationId || !this.request.addsServer) return
    this.catalog.dismiss(this.target.url)
    this.target = { name: '', url: '' }
    this.pendingAuth = undefined
    this.pendingValues = []
    this.addForm = 'url'
  }

  /**
   * The person chose how the Atlassian entry connects. The Rovo MCP server
   * goes on as each catalog entry does. The Atlassian CLI adds its own record
   * and starts the install at once: the person installs nothing by hand.
   */
  async chooseMethod(method: AtlassianConnectionMethod): Promise<void> {
    if (this.step !== 'method') return
    this.method = method
    if (method === 'rovo' && this.request.integrationId) {
      this.integrationId = this.request.integrationId
      if (this.integration) this.seedDraft(this.integration)
    }
    await this.start()
  }

  /** "Change" on the done method step, before the end: back to the question, and what this run added is taken back. */
  get canChangeMethod(): boolean {
    return !!this.request.asksConnectionMethod && !!this.method && !this.isDone && !this.isAddingCliServer
  }

  async changeMethod(): Promise<void> {
    if (!this.canChangeMethod) return
    await this.dismiss()
    this.catalog.dismiss(this.target.url)
    this.addedHere = false
    this.integrationId = null
    this.cliAddError = ''
    this.disabledDraft.clear()
    this.method = null
  }

  /** The record of the Atlassian CLI server: the one the host has, else a new one. Then its setup starts. */
  private async startCliServer(): Promise<void> {
    if (this.isAddingCliServer) return
    let integration = mcpStore.integrations.states.get(this.serverId)?.integrations?.find((item) => item.url === ATLASSIAN_CLI_SERVER_ADDRESS) ?? null
    if (!integration) {
      this.isAddingCliServer = true
      this.cliAddError = ''
      const request: IntegrationUrlCreateRequest = { name: ATLASSIAN_CLI_NAME, url: ATLASSIAN_CLI_SERVER_ADDRESS, slug: ATLASSIAN_CLI_SLUG }
      if (this.request.place) Object.assign(request, this.request.place.place)
      integration = await mcpStore.integrations.create(this.serverId, request)
      this.isAddingCliServer = false
      if (!integration) {
        this.cliAddError = mcpStore.integrations.states.get(this.serverId)?.writeError || 'Another change is saving. Try again.'
        mcpStore.integrations.clearWriteError(this.serverId)
        return
      }
      this.addedHere = true
    }
    this.integrationId = integration.id
    this.seedDraft(integration)
    await mcpStore.cliSetups.start(this.serverId, integration.id)
  }

  /** Adds the server when the dialog opened for a catalog entry, or the person gave its address. */
  async start(): Promise<void> {
    if (this.addForm || this.step === 'method' || this.step === 'name') return
    if (this.integrationId) {
      // The dialog opened for a server that runs a CLI: its setup starts with the person's click on Connect.
      if (this.step === 'cli') await mcpStore.cliSetups.start(this.serverId, this.integrationId)
      return
    }
    if (this.method === 'cli') return this.startCliServer()
    const integration = await this.catalog.install(this.target.name, this.target.url, this.pendingAuth, this.request.place?.place, this.namedSlug)
    if (!integration) return
    this.addedHere = true
    this.integrationId = integration.id
    this.seedDraft(integration)
    this.pendingAuth = undefined
    const values = this.pendingValues
    this.pendingValues = []
    // A failed save leaves the values flow open with the reason, in the sign-in step.
    if (values.length > 0) await mcpStore.integrations.submitValues(this.serverId, integration.id, values)
  }

  /** Names the new server with the person's words after the base name and prefix, then adds it. */
  async confirmName(label: string): Promise<void> {
    const base = this.request.nameBase
    if (!base) return
    this.target = { ...this.target, name: serverName(base, label) }
    this.namedSlug = serverSlug(base, label)
    this.isNamed = true
    await this.start()
  }

  setTool(toolName: string, isOn: boolean): void {
    if (isOn) this.disabledDraft.delete(toolName)
    else this.disabledDraft.add(toolName)
  }

  /** Saves the tools that are off; the dialog then says what is ready. */
  async finish(): Promise<void> {
    const integration = this.integration
    if (!integration || this.isSaving) return
    this.isSaving = true
    this.saveError = ''
    const saved = await mcpStore.integrations.update(this.serverId, { id: integration.id, disabledTools: [...this.disabledDraft] })
    this.isSaving = false
    if (!saved) {
      this.saveError = mcpStore.integrations.states.get(this.serverId)?.writeError || 'Could not save the tools. Try again.'
      mcpStore.integrations.clearWriteError(this.serverId)
      return
    }
    this.addedHere = false
    this.isDone = true
  }

  /** Ends a sign-in that runs, and removes the server when this run added it and did not finish. */
  async dismiss(): Promise<void> {
    if (this.isDone) return
    const id = this.integrationId
    if (!id) {
      if (this.target.url) this.catalog.dismiss(this.target.url)
      return
    }
    // Remove stops the process too; a command kept stops only a start that runs.
    if (this.command && !this.addedHere && this.processes?.isStarting(id)) await this.processes.stop(id)
    const flow = mcpStore.integrations.connectFlow(this.serverId, id)
    if (flow && flow.kind !== 'failed') await mcpStore.integrations.cancel(this.serverId, id)
    // A sign-in of the CLI ends with the dialog. A download continues: it is the host's.
    await mcpStore.cliSetups.cancelSignIn(this.serverId, id)
    if (this.addedHere) await mcpStore.integrations.remove(this.serverId, id)
  }

  private seedDraft(integration: Integration): void {
    this.disabledDraft.clear()
    for (const name of integration.disabledTools) this.disabledDraft.add(name)
  }
}
