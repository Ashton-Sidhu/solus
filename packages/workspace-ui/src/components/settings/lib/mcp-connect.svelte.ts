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

export interface ConnectRequest {
  name: string
  url: string
  icon?: string
  integrationId?: string
  authHelp?: string
  addsServer?: boolean
  source?: string
  place?: { place: IntegrationPlace; name: string }
  asksConnectionMethod?: boolean
  nameBase?: ServerNameBase
}

export type AddForm = 'source' | 'url'

export class McpConnect {
  integrationId = $state<string | null>(null)
  readonly disabledDraft = new SvelteSet<string>()
  isDone = $state(false)
  isSaving = $state(false)
  saveError = $state('')
  readonly command: McpCommandForm | null
  addForm = $state<AddForm | null>(null)
  source = $state('')
  sourceProblem = $state<string | null>(null)
  isFilledFromConfig = $state(false)
  target = $state({ name: '', url: '' })
  readonly addressForm = new McpAddressForm()
  private pendingAuth: IntegrationAuthChoice | undefined
  private pendingValues: IntegrationEnvValue[] = []
  isCommandStarted = $state(false)
  method = $state<AtlassianConnectionMethod | null>(null)
  private isNamed = $state(false)
  private namedSlug: string | undefined
  isAddingCliServer = $state(false)
  private cliAddError = $state('')
  private addedHere = false

  constructor(
    private readonly serverId: string,
    readonly request: ConnectRequest,
    private readonly catalog: McpCatalog,
    mayRunCommands: () => boolean = () => true,
  ) {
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

  get addError(): string {
    if (this.method === 'cli') return this.integrationId ? '' : this.cliAddError
    const state = this.catalog.installs.get(this.target.url)
    return !this.integrationId && state?.kind === 'failed' ? state.message : ''
  }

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

  keepForHandoff(): void {
    this.addedHere = false
  }

  get isAdding(): boolean {
    const state = this.catalog.installs.get(this.target.url)
    return !this.integrationId && !!state && state.kind !== 'failed'
  }

  get isStartingCommand(): boolean {
    const id = this.integrationId
    return !!this.command?.isSaving || this.isSendingValues || (!!id && !!this.processes?.isStarting(id))
  }

  private isSendingValues = $state(false)

  private get processes() {
    return mcpStore.integrations.states.get(this.serverId)?.processes
  }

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

  async cancelCommandStart(): Promise<void> {
    if (this.integrationId) await this.processes?.stop(this.integrationId)
  }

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

  editAddress(): void {
    if (this.integrationId || !this.request.addsServer) return
    this.catalog.dismiss(this.target.url)
    this.target = { name: '', url: '' }
    this.pendingAuth = undefined
    this.pendingValues = []
    this.addForm = 'url'
  }

  async chooseMethod(method: AtlassianConnectionMethod): Promise<void> {
    if (this.step !== 'method') return
    this.method = method
    if (method === 'rovo' && this.request.integrationId) {
      this.integrationId = this.request.integrationId
      if (this.integration) this.seedDraft(this.integration)
    }
    await this.start()
  }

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

  async start(): Promise<void> {
    if (this.addForm || this.step === 'method' || this.step === 'name') return
    if (this.integrationId) {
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
    if (values.length > 0) await mcpStore.integrations.submitValues(this.serverId, integration.id, values)
  }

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

  async dismiss(): Promise<void> {
    if (this.isDone) return
    const id = this.integrationId
    if (!id) {
      if (this.target.url) this.catalog.dismiss(this.target.url)
      return
    }
    if (this.command && !this.addedHere && this.processes?.isStarting(id)) await this.processes.stop(id)
    const flow = mcpStore.integrations.connectFlow(this.serverId, id)
    if (flow && flow.kind !== 'failed') await mcpStore.integrations.cancel(this.serverId, id)
    await mcpStore.cliSetups.cancelSignIn(this.serverId, id)
    if (this.addedHere) await mcpStore.integrations.remove(this.serverId, id)
  }

  private seedDraft(integration: Integration): void {
    this.disabledDraft.clear()
    for (const name of integration.disabledTools) this.disabledDraft.add(name)
  }
}
