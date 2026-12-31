import { StdioClientTransport } from '@modelcontextprotocol/client/stdio'
import { ProtocolError, SdkError, SdkErrorCode, type GetPromptResult, type FetchLike, type SdkHttpError, type ReadResourceResult, type PriorDiscovery } from '@modelcontextprotocol/client'
import { DEFAULT_IDLE_STOP_MINUTES, type Integration, type IntegrationConnectNeeded, type IntegrationCustomServerNeeded, type IntegrationEnvValue, type IntegrationFacts, type IntegrationProcessFacts, type IntegrationStopReason, type IntegrationToolSummary } from '@solus/contracts/integration-types'
import { ANY_ORGANIZATION } from '../admission/principal'
import { createLogger } from '../logger'
import { currentPersonKey } from '../connection-credentials/acting-scope'
import type { AgentToolContext, AgentToolResult } from '../execution/agents/tools/agent-tool'
import type { AtlassianCliCalls } from './atlassian-cli/atlassian-cli-server'
import type { IntegrationCredentials } from './connections'
import { retiredGoogleConnectorMessage } from './google-workspace'
import { protectHostCredentials, resolveHostCredentials } from './host-credentials'
import type { IntegrationStore } from './integration-store'
import { toolSummary } from './integration-tools'
import { agentResultOf, outputSchemaRefusal } from './result-content'
import type { SavedServerFacts, ServerFactsKey, ServerFactsStore } from './server-facts-store'
import type { IntegrationIcons } from './integration-icons'
import { commandStartRefusal, type CommandStarter } from './command-admission'
import { listUpstreamResources, NO_RESOURCES, type UpstreamResourceLists } from './resource-lists'
import { listUpstreamPrompts, listUpstreamTools, serverCapabilitiesOf } from './upstream-lists'
import { STDERR_TAIL_BYTES, STDIO_START_TIMEOUT_MS, SYSTEM_CLOCK, type GatewayClock } from './stdio-process'
import { StderrTail } from '../platform/stderr-tail'
import { KnownServer } from './known-server'
import { CALL_MAX_TOTAL_MS, CALL_TIMEOUT_MS, CallLimits, ProgressEvents, SYSTEM_CALL_CLOCK, type CallClock, type CallLimit } from './call-progress'
import { endSolusSpan } from '../execution/observability/tracer'
import { callRequest, callSpanStatus, elicitFromCall, startCallSpan, type TurnContextOf } from './integration-call'
import { MCP_TASKS_EXTENSION, ServerStoppedError, ServerTask, taskHandleOf, TaskAwareClient, type HeldMcpTask, type McpTaskCalls } from './mcp-task-requests'
import type { ResourceWatchCalls } from './resource-subscriptions'
import {
  callFailureText,
  ConnectionRequiredError,
  errorText,
  isAuthFailure,
  isLostResponse,
  httpCredentialFor,
  promptNames,
  promptsKept,
  refusedInFirstCall,
  refusedMessage,
  sessionKey,
  stoppedWhileRunning,
  toolNames,
  upstreamTransport,
  type ActiveCall,
  type AppToolResult,
  type IntegrationAppCapture,
  type ServerFacts,
  type ToolArguments,
  type UpstreamAddress,
  type UpstreamPrompt,
  type UpstreamSession,
  type UpstreamTool,
} from './upstream-session'

export type { IntegrationAppCapture, ToolArguments, UpstreamPrompt, UpstreamTool } from './upstream-session'

const log = createLogger('integrations', 'gateway.ts')

const SDK_TIMEOUT_OFF_MS = 24 * 60 * 60 * 1000
const AUTHORIZATION_MAX_AGE_MS = 50 * 60 * 1000
const LEGACY_VERDICT_MAX_AGE_MS = 24 * 60 * 60 * 1000
const STDIO_VERDICT_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000
const STDIO_SESSION_LIMIT = 16
const TOOLS_CHANGED_NOTICE_MS = 300

interface SessionUse {
  starter?: CommandStarter
  allowAnonymous?: boolean
}

export interface IntegrationConnectionReport {
  status: 'connected' | 'needs-sign-in' | 'not-connected'
  label: string | null
  signInRequired: boolean
}

export class IntegrationGateway {
  private readonly sessions = new Map<string, UpstreamSession>()
  private readonly knownServers = new Map<string, KnownServer>()
  private readonly revisions = new Map<string, { prior: PriorDiscovery; checkedAt: number }>()
  private readonly listeners: Array<(integrationId: string) => void> = []
  private readonly toolWatchers = new Set<(integrationId: string) => void>()
  private readonly toolRevisions = new Map<string, number>()
  private readonly toolNotices = new Map<string, ReturnType<typeof setTimeout>>()
  private readonly factsListeners: Array<(integrationId: string) => void> = []
  private readonly connectNeededListeners: Array<(request: IntegrationConnectNeeded) => void> = []
  private readonly customServerNeededListeners: Array<(request: IntegrationCustomServerNeeded) => void> = []
  private readonly opening = new Map<string, Promise<UpstreamSession>>()
  private credentials: IntegrationCredentials | null = null
  private captureApp: ((call: IntegrationAppCapture) => Promise<void>) | null = null
  private stdioStarting = 0
  private turnContextOf: TurnContextOf | null = null
  private mcpTasks: McpTaskCalls | null = null
  private watches: ResourceWatchCalls | null = null

  constructor(
    readonly store: Pick<IntegrationStore, 'get' | 'list'> & Partial<Pick<IntegrationStore, 'hostCredentialReferences' | 'needsCommandApproval' | 'approveCommand'>>,
    private readonly callClock: CallClock = SYSTEM_CALL_CLOCK,
    private readonly options: {
      clock?: GatewayClock
      savedFacts?: ServerFactsStore
      icons?: Pick<IntegrationIcons, 'refresh' | 'remove'>
      fetchFor?: (integration: Integration) => FetchLike | undefined
    } = {},
  ) {}

  private get clock(): GatewayClock {
    return this.options.clock ?? SYSTEM_CLOCK
  }

  useCredentials(credentials: IntegrationCredentials): void {
    this.credentials = credentials
  }

  useAppCapture(capture: (call: IntegrationAppCapture) => Promise<void>): void {
    this.captureApp = capture
  }

  useTurnContext(turnContextOf: TurnContextOf): void {
    this.turnContextOf = turnContextOf
  }

  useMcpTasks(mcpTasks: McpTaskCalls): void {
    this.mcpTasks = mcpTasks
  }

  useResourceWatches(watches: ResourceWatchCalls): void {
    this.watches = watches
  }

  get resourceWatches(): ResourceWatchCalls | null {
    return this.watches
  }

  async withBackgroundSession<T>(address: UpstreamAddress, use: (client: TaskAwareClient) => Promise<T>, starter: CommandStarter = null): Promise<T> {
    const integration = this.store.get(address.integrationId, ANY_ORGANIZATION)
    if (!integration) throw new ServerStoppedError('The MCP server was removed.')
    if (integration.kind === 'stdio' && !starter && !this.sessions.get(sessionKey(address))?.stdio) throw new ServerStoppedError('The server stopped.')
    return this.onSession(address, { starter }, (session) => use(session.client))
  }

  async readResource(integrationId: string, uri: string, starter: CommandStarter, options: { signal?: AbortSignal; timeout?: number } = {}): Promise<ReadResourceResult> {
    return this.onSession({ integrationId, personKey: currentPersonKey() }, { starter }, ({ client }) => client.readResource({ uri }, { timeout: options.timeout ?? CALL_TIMEOUT_MS, signal: options.signal }))
  }

  async callAppTool(integrationId: string, name: string, input: ToolArguments, starter: CommandStarter): Promise<AppToolResult> {
    return this.onSession({ integrationId, personKey: currentPersonKey() }, { starter }, async ({ client }) => {
      try {
        return await client.callTool({ name, arguments: input }, { timeout: CALL_TIMEOUT_MS })
      } catch (error) {
        const handle = taskHandleOf(error)
        if (!handle) throw error
        void new ServerTask(client, handle.taskId, { traceparent: null, timeout: CALL_TIMEOUT_MS }).cancel().catch(() => undefined)
        throw new Error(`${name} runs as an MCP task, and an MCP App cannot wait for one. Ask the agent to run ${name}.`)
      }
    })
  }

  async resourcesFor(integrationId: string, personKey: string | null, starter: CommandStarter): Promise<UpstreamResourceLists> {
    const known = this.known(integrationId, personKey)
    const fresh = known.resourcesWhileFresh(this.clock.now())
    if (fresh) return fresh
    if (!starter && this.isStoppedCommand(integrationId, personKey)) return NO_RESOURCES
    return this.onSession({ integrationId, personKey }, { starter }, async (session) => {
      const lists = await listUpstreamResources(session.client, this.clock.now())
      if (this.sessions.get(session.key) === session) known.resources = lists
      log.info('integration_resources_listed', { integrationId, resources: lists.resources.length, templates: lists.templates.length })
      return lists
    })
  }

  async tools(integrationId: string): Promise<IntegrationToolSummary[]> {
    return (await this.toolsFor(integrationId, currentPersonKey())).map(toolSummary)
  }

  async facts(integrationId: string): Promise<IntegrationFacts> {
    return this.factsFor(integrationId, currentPersonKey())
  }

  async factsFor(integrationId: string, personKey: string | null): Promise<IntegrationFacts> {
    await this.toolsFor(integrationId, personKey)
    return this.savedFactsFor(integrationId, personKey)
  }

  savedFactsFor(integrationId: string, personKey: string | null): IntegrationFacts {
    const facts = this.known(integrationId, personKey).facts
    const answer: IntegrationFacts = facts
      ? { era: facts.era, instructions: facts.instructions, capabilities: facts.capabilities }
      : { era: null, instructions: null, capabilities: { prompts: false, resources: false, resourceSubscribe: false, tasks: false } }
    const integration = this.store.get(integrationId, ANY_ORGANIZATION)
    if (integration?.kind === 'stdio') answer.process = this.processFacts(integrationId, personKey)
    if (integration && this.store.needsCommandApproval?.(integration)) answer.needsApproval = true
    return answer
  }

  private processFacts(integrationId: string, personKey: string | null): IntegrationProcessFacts {
    for (const session of this.sessions.values()) {
      if (session.integrationId === integrationId && session.personKey === personKey && session.stdio && !session.stdio.ended) return { state: 'running' }
    }
    return this.known(integrationId, personKey).process.facts()
  }

  async startProcess(integrationId: string, starter: CommandStarter, recheck = false): Promise<IntegrationFacts> {
    const personKey = currentPersonKey()
    if (personKey === null) throw new Error('A command runs for a person, and this connection acts for none.')
    const integration = this.store.get(integrationId, ANY_ORGANIZATION)
    if (integration && !commandStartRefusal(integration, personKey, starter) && this.store.needsCommandApproval?.(integration)) {
      this.store.approveCommand?.(personKey, integration.url)
      log.info('project_command_approved', { integrationId, personKey })
      this.factsChanged(integrationId)
    }
    if (recheck) {
      this.options.savedFacts?.dropVerdicts(integrationId)
      await this.stopProcess(integrationId)
    }
    this.known(integrationId, personKey).process.clear()
    try {
      await this.session({ integrationId, personKey }, { starter })
      await this.list(integrationId, personKey)
    } catch (error) {
      if (error instanceof ConnectionRequiredError) throw new Error(`Give the environment values of ${integration?.name ?? 'this server'} first.`)
      throw error
    }
    return this.factsFor(integrationId, personKey)
  }

  async stopProcess(integrationId: string): Promise<boolean> {
    const personKey = currentPersonKey()
    const keys = [...this.sessions].filter(([, session]) => session.integrationId === integrationId && session.personKey === personKey).map(([key]) => key)
    await Promise.all(keys.map((key) => this.closeSession(key, 'stop')))
    return keys.length > 0
  }

  async promptsFor(integrationId: string, personKey: string | null): Promise<UpstreamPrompt[]> {
    if (this.isStoppedCommand(integrationId, personKey)) return this.savedFacts(integrationId, personKey)?.prompts?.prompts ?? []
    await this.upstreamTools(integrationId, personKey)
    const known = this.known(integrationId, personKey)
    if (!known.facts?.capabilities.prompts) return []
    return known.promptsWhileFresh(this.clock.now()) ?? known.listPrompts(() => this.listPrompts(integrationId, personKey))
  }

  async getPrompt(integrationId: string, name: string, args: Record<string, string>, starter: CommandStarter): Promise<GetPromptResult> {
    return this.onSession({ integrationId, personKey: currentPersonKey() }, { starter }, ({ client }) => client.getPrompt({ name, arguments: args }, { timeout: CALL_TIMEOUT_MS }))
  }

  async toolsFor(integrationId: string, personKey: string | null): Promise<UpstreamTool[]> {
    try {
      return await this.upstreamTools(integrationId, personKey)
    } catch (error) {
      if (!(error instanceof ConnectionRequiredError)) throw error
      const cached = this.anyCachedTools(integrationId)
      if (cached) return cached
      return this.upstreamTools(integrationId, personKey, true).catch((retried) => {
        if (retried instanceof ConnectionRequiredError) return []
        throw retried
      })
    }
  }

  private anyCachedTools(integrationId: string): UpstreamTool[] | undefined {
    for (const known of this.knownServers.values()) {
      if (known.integrationId === integrationId && known.facts) return known.facts.tools
    }
    return undefined
  }

  async call(integrationId: string, tool: string, input: ToolArguments, context: AgentToolContext, starter: CommandStarter): Promise<AgentToolResult> {
    const integration = this.store.get(integrationId, ANY_ORGANIZATION)
    if (!integration) return { ok: false, text: 'This integration was removed.' }
    const retired = retiredGoogleConnectorMessage(integration.url)
    if (retired) return { ok: false, text: retired }
    if (integration.disabledTools.includes(tool)) return { ok: false, text: `The ${tool} tool of ${integration.name} is turned off in Settings → MCP.` }
    return this.callAs(integration, tool, input, context, starter)
  }

  private async callAs(integration: Integration, tool: string, input: ToolArguments, context: AgentToolContext, starter: CommandStarter, retried = false): Promise<AgentToolResult> {
    const integrationId = integration.id
    const timeout = new AbortController()
    let reachedLimit: CallLimit | null = null
    const limits = new CallLimits(this.callClock, (limit) => { reachedLimit = limit; timeout.abort(new Error('timeout')) })
    const progress = new ProgressEvents(this.callClock, context)
    const call: ActiveCall = { integrationName: integration.name, context, pauseTimeout: () => limits.pause(), resumeTimeout: () => limits.start() }
    const trace = startCallSpan(this.turnContextOf, integration, tool, context)
    let session: UpstreamSession | null = null
    let ended: AgentToolResult | null = null
    try {
      session = await this.session({ integrationId, personKey: currentPersonKey() }, { starter })
      session.calls.push(call)
      limits.start()
      const result = await session.client.callTool(
        callRequest(tool, input, trace),
        {
          signal: AbortSignal.any([context.abortSignal, timeout.signal]),
          timeout: SDK_TIMEOUT_OFF_MS,
          onprogress: (update) => { limits.progressed(); progress.report(update) },
        },
      )
      if (this.captureApp && !('isError' in result && result.isError)) await this.saveApp(this.captureApp, { integration, tool, input, result, context })
      const facts = this.known(integrationId, session.personKey).facts
      const mapped = await agentResultOf(result, {
        tool,
        outputSchema: this.anyCachedTools(integrationId)?.find((candidate) => candidate.name === tool)?.outputSchema,
        resourceServer: facts?.capabilities.resources ? integration.slug : undefined,
      })
      if (refusedInFirstCall(session, mapped, retried)) {
        this.readHeaderAgain(session)
        return this.callAs(integration, tool, input, context, starter, true)
      }
      return ended = mapped
    } catch (error) {
      if (error instanceof ConnectionRequiredError) return this.connectionRequired(integration, context)
      const handle = taskHandleOf(error)
      if (handle && session) {
        limits.pause()
        return ended = await this.heldTask(session, { integration, tool, personKey: session.personKey, handle, context, traceparent: trace?.traceparent ?? null })
      }
      if (stoppedWhileRunning(session)) return { ok: false, text: `${integration.name} stopped while it ran ${tool}.` }
      if (session?.authorized && isAuthFailure(error)) {
        if (!retried) {
          this.readHeaderAgain(session)
          return this.callAs(integration, tool, input, context, starter, true)
        }
        this.signInRefused(session, integration, error)
        return this.connectionRequired(integration, context)
      }
      if (context.abortSignal.aborted) return { ok: false, text: `The ${integration.name} call was stopped.` }
      if (reachedLimit === 'total') return ended = { ok: false, text: `${integration.name} did not finish ${tool} within ${CALL_MAX_TOTAL_MS / 60_000} minutes, so Solus stopped the call.` }
      if (timeout.signal.aborted) return ended = { ok: false, text: `${integration.name} did not answer within ${CALL_TIMEOUT_MS / 1000} seconds.` }
      const refusal = error instanceof ProtocolError ? outputSchemaRefusal(tool, error) : null
      if (refusal) return ended = refusal
      log.warn('integration_call_failed', { integrationId, tool, error: errorText(error) })
      if (session?.client.getProtocolEra() === 'modern' && isLostResponse(error)) {
        void this.closeSession(session.key)
        return { ok: false, text: `${integration.name} lost the response for ${tool}. The request may have run, so Solus did not send it again.` }
      }
      if (session && !(error instanceof SdkError)) void this.closeSession(session.key)
      return { ok: false, text: callFailureText(integration, tool, error) }
    } finally {
      limits.pause()
      progress.end()
      if (trace) endSolusSpan(trace.span, { endedAt: Date.now(), status: callSpanStatus(ended, context) })
      if (session) {
        const index = session.calls.indexOf(call)
        if (index >= 0) session.calls.splice(index, 1)
        if (session.retired) {
          if (!session.calls.length) void session.client.close().catch(() => undefined)
        } else this.touch(session.key)
      }
    }
  }

  private async heldTask(session: UpstreamSession, call: HeldMcpTask): Promise<AgentToolResult> {
    if (this.mcpTasks) return this.mcpTasks.hold(call)
    void new ServerTask(session.client, call.handle.taskId, { traceparent: call.traceparent, timeout: CALL_TIMEOUT_MS }).cancel().catch(() => undefined)
    return { ok: false, text: `${call.integration.name} runs ${call.tool} as an MCP task, and this host cannot follow one.` }
  }

  forget(integrationId: string): void {
    this.options.savedFacts?.removeAllFor(integrationId)
    this.options.icons?.remove(integrationId)
    this.invalidate(integrationId)
  }

  invalidate(integrationId: string): void {
    this.revisions.delete(integrationId)
    for (const [key, known] of this.knownServers) {
      if (known.integrationId === integrationId) this.knownServers.delete(key)
    }
    for (const [key, session] of this.sessions) {
      if (session.integrationId === integrationId) void this.closeSession(key)
    }
  }

  accountOf(integrationId: string, personKey: string | null): string | null {
    if (personKey === null) return null
    const connection = this.credentials?.statusFor?.(integrationId, personKey)
    return connection?.status === 'connected' ? connection.label : null
  }

  async connectionStatus(integrationId: string, personKey = currentPersonKey()): Promise<IntegrationConnectionReport> {
    const integration = this.store.get(integrationId, ANY_ORGANIZATION)
    if (!integration || integration.auth.kind === 'none') return { status: 'connected', label: null, signInRequired: false }
    if (personKey === null) return { status: 'not-connected', label: null, signInRequired: true }
    if (integration.auth.kind === 'headers' && integration.usesHostCredentials && personKey === integration.ownerKey) {
      try {
        await httpCredentialFor(integration, { integrationId, personKey }, this.credentials, this.store)
        return { status: 'connected', label: null, signInRequired: false }
      } catch {
        return { status: 'not-connected', label: null, signInRequired: false }
      }
    }
    if (this.credentials?.statusFor) {
      const connection = this.credentials.statusFor(integrationId, personKey)
      if (!connection) return { status: 'not-connected', label: null, signInRequired: true }
      if (connection.status === 'connected') return { status: 'connected', label: connection.label, signInRequired: true }
      return { status: 'needs-sign-in', label: null, signInRequired: true }
    }
    const authorization = await this.credentials?.authorizationFor(integrationId, personKey)
    return { status: authorization ? 'connected' : 'not-connected', label: null, signInRequired: true }
  }

  askToConnect(integration: Pick<Integration, 'id' | 'name'>, sessionId: string): void {
    const request: IntegrationConnectNeeded = { integrationId: integration.id, integrationName: integration.name, sessionId }
    for (const listener of this.connectNeededListeners) listener(request)
  }

  askForCustomServer(request: IntegrationCustomServerNeeded): void {
    for (const listener of this.customServerNeededListeners) listener(request)
  }

  async warmFor(integrationId: string, personKey: string): Promise<void> {
    try {
      await this.upstreamTools(integrationId, personKey)
      this.notify(integrationId)
    } catch (error) {
      log.warn('integration_warm_failed', { integrationId, personKey, error: errorText(error) })
    }
  }

  async close(): Promise<void> {
    for (const timer of this.toolNotices.values()) this.clock.clearTimeout(timer)
    this.toolNotices.clear()
    await Promise.all([...this.sessions.keys()].map((key) => this.closeSession(key)))
  }

  onToolsChanged(listener: (integrationId: string) => void): void {
    this.listeners.push(listener)
  }

  toolRevision(integrationId: string): number {
    return this.toolRevisions.get(integrationId) ?? 0
  }

  watchTools(watcher: (integrationId: string) => void): () => void {
    this.toolWatchers.add(watcher)
    return () => { this.toolWatchers.delete(watcher) }
  }

  onFactsChanged(listener: (integrationId: string) => void): void {
    this.factsListeners.push(listener)
  }

  onConnectNeeded(listener: (request: IntegrationConnectNeeded) => void): void {
    this.connectNeededListeners.push(listener)
  }

  onCustomServerNeeded(listener: (request: IntegrationCustomServerNeeded) => void): void {
    this.customServerNeededListeners.push(listener)
  }

  private async upstreamTools(integrationId: string, personKey: string | null, allowAnonymous = false): Promise<UpstreamTool[]> {
    if (this.isStoppedCommand(integrationId, personKey)) return this.savedFacts(integrationId, personKey)?.tools ?? []
    const known = this.known(integrationId, personKey)
    const now = this.clock.now()
    const fresh = known.toolsWhileFresh(now)
    if (fresh) return fresh
    const old = known.toolsWhileUnexpired(now)
    const listed = known.listTools(() => this.list(integrationId, personKey, allowAnonymous))
    if (!old) return listed
    listed.catch((error) => log.warn('integration_relist_failed', { integrationId, error: errorText(error) }))
    return old
  }

  private async onSession<T>(address: UpstreamAddress, how: SessionUse, use: (session: UpstreamSession) => Promise<T>, retried = false): Promise<T> {
    const session = await this.session(address, how)
    try {
      return await use(session)
    } catch (error) {
      if (!session.authorized || !isAuthFailure(error)) throw error
      if (!retried) {
        this.readHeaderAgain(session)
        return this.onSession(address, how, use, true)
      }
      const integration = this.store.get(address.integrationId, ANY_ORGANIZATION)
      if (integration) this.signInRefused(session, integration, error)
      throw new ConnectionRequiredError()
    } finally {
      this.touch(session.key)
    }
  }

  private async list(integrationId: string, personKey: string | null, allowAnonymous = false): Promise<UpstreamTool[]> {
    const { toolChanges } = this.known(integrationId, personKey)
    const { session, listed: { tools, expiresAt } } = await this.onSession({ integrationId, personKey }, { allowAnonymous }, async (session) => ({ session, listed: await listUpstreamTools(session.client, this.clock.now()) }))
    const known = this.known(integrationId, personKey)
    if (known.toolChanges !== toolChanges) return tools
    const previous = known.facts
    const instructions = session.client.getInstructions() ?? null
    known.facts = {
      tools, stale: false, expiresAt, prompts: promptsKept(previous),
      era: session.client.getProtocolEra() ?? null, instructions, capabilities: serverCapabilitiesOf(session.client),
    }
    this.saveListed(session, known.facts)
    void this.options.icons?.refresh(integrationId, session.client.getServerVersion()?.icons)
    if (previous?.instructions !== instructions) {
      log.info('integration_instructions_changed', { integrationId, length: instructions?.length ?? 0 })
      this.factsChanged(integrationId)
    }
    log.info('integration_tools_listed', { integrationId, count: tools.length })
    if (previous && toolNames(previous.tools) !== toolNames(tools)) this.notify(integrationId)
    return tools
  }

  private async listPrompts(integrationId: string, personKey: string | null): Promise<UpstreamPrompt[]> {
    const { session, listed: { prompts, expiresAt } } = await this.onSession({ integrationId, personKey }, {}, async (session) => ({ session, listed: await listUpstreamPrompts(session.client, this.clock.now()) }))
    const facts = this.known(integrationId, personKey).facts
    const previous = facts?.prompts?.prompts
    if (facts) facts.prompts = { prompts, expiresAt }
    this.saveListed(session, facts)
    log.info('integration_prompts_listed', { integrationId, count: prompts.length })
    if (previous && promptNames(previous) !== promptNames(prompts)) this.factsChanged(integrationId)
    return prompts
  }

  private known(integrationId: string, personKey: string | null): KnownServer {
    const key = sessionKey({ integrationId, personKey })
    let known = this.knownServers.get(key)
    if (!known) {
      known = new KnownServer(integrationId, () => this.clock.now())
      this.knownServers.set(key, known)
    }
    return known
  }

  private isStoppedCommand(integrationId: string, personKey: string | null): boolean {
    return !this.sessions.has(sessionKey({ integrationId, personKey })) && this.store.get(integrationId, ANY_ORGANIZATION)?.kind === 'stdio'
  }

  private async session(address: UpstreamAddress, { allowAnonymous = false, starter = null }: SessionUse = {}): Promise<UpstreamSession> {
    const key = sessionKey(address)
    const open = this.sessions.get(key)
    if (open && this.isCurrent(open)) {
      await open.connected
      return open
    }
    let opening = this.opening.get(key)
    if (!opening) {
      opening = this.open(address, allowAnonymous, starter).finally(() => this.opening.delete(key))
      this.opening.set(key, opening)
    }
    const session = await opening
    if (!allowAnonymous && !this.isCurrent(session)) throw new ConnectionRequiredError()
    return session
  }

  private isCurrent(session: UpstreamSession): boolean {
    if (!session.authorized) {
      const integration = this.store.get(session.integrationId, ANY_ORGANIZATION)
      return integration?.kind === 'stdio' || integration?.auth.kind === 'none'
    }
    return this.clock.now() - session.openedAt < AUTHORIZATION_MAX_AGE_MS
  }

  private async open(address: UpstreamAddress, allowAnonymous: boolean, starter: CommandStarter): Promise<UpstreamSession> {
    const { integrationId, personKey } = address
    const integration = this.store.get(integrationId, ANY_ORGANIZATION)
    if (!integration) throw new Error('This integration was removed.')
    const retired = retiredGoogleConnectorMessage(integration.url)
    if (retired) throw new Error(retired)
    if (integration.kind === 'stdio') return this.openStdio(integration, address, starter)
    const { credential, hostCredential } = await httpCredentialFor(integration, address, this.credentials, this.store)
    const cliCalls = this.cliCallsFor(integration, personKey)
    const connected = !!credential || cliCalls !== null
    const key = sessionKey(address)
    this.retire(key)
    if (integration.auth.kind !== 'none' && !connected && !allowAnonymous) throw new ConnectionRequiredError()
    const session = this.newSession(address, connected)
    const client = session.client
    const prior = this.priorFor(integrationId)
    const transport = upstreamTransport(integration, personKey, credential, [], this.credentials, cliCalls, this.options.fetchFor?.(integration))
    protectHostCredentials(transport, hostCredential?.redact)
    session.connected = client.connect(transport, prior ? { prior } : undefined)
    this.sessions.set(key, session)
    try {
      await session.connected
      const discover = client.getDiscoverResult()
      this.revisions.set(integrationId, { prior: discover ? { kind: 'modern', discover } : { kind: 'legacy' }, checkedAt: this.clock.now() })
    } catch (error) {
      if (this.sessions.get(key) === session) this.sessions.delete(key)
      void client.close().catch(() => undefined)
      if (hostCredential) {
        log.warn('integration_host_credential_session_failed', { integrationId })
        throw new Error(`${integration.name} could not connect with credentials from the Solus host environment.`)
      }
      log.warn('integration_session_failed', { integrationId, personKey, authorized: !!credential, error: errorText(error) })
      if (credential && personKey !== null && isAuthFailure(error)) {
        this.credentials?.markNeedsSignIn(integrationId, personKey, refusedMessage(integration, error))
        throw new ConnectionRequiredError()
      }
      throw new Error(`connection failed (${errorText(error)})`, { cause: error })
    }
    log.info('integration_session_opened', { integrationId, personKey, authorized: session.authorized })
    this.touch(key)
    if (this.knownServers.get(key)?.stale) void this.list(integrationId, personKey, allowAnonymous).catch((error) => log.warn('integration_relist_failed', { integrationId, error: errorText(error) }))
    return session
  }

  private cliCallsFor(integration: Integration, personKey: string | null): AtlassianCliCalls | null {
    if (integration.auth.kind !== 'cli' || personKey === null) return null
    return this.credentials?.cliCallsFor?.(integration.id, personKey) ?? null
  }

  private newSession(address: UpstreamAddress, authorized: boolean): UpstreamSession {
    const { integrationId, personKey } = address
    const key = sessionKey(address)
    const client = new TaskAwareClient({ name: 'solus', version: '1.0.0' }, {
      versionNegotiation: { mode: 'auto' },
      capabilities: { elicitation: { form: {}, url: {} }, extensions: { 'io.modelcontextprotocol/ui': {}, [MCP_TASKS_EXTENSION]: {} } },
      listChanged: {
        tools: { autoRefresh: false, debounceMs: 0, onChanged: () => {
          if (this.sessions.get(key) !== session) return
          this.known(integrationId, personKey).toolsChanged()
          this.toolsMoved(integrationId)
          this.noticeSoon(integrationId)
        } },
        prompts: { autoRefresh: false, onChanged: () => {
          if (this.sessions.get(key) !== session) return
          const facts = this.known(integrationId, personKey).facts
          if (facts) facts.prompts = null
          this.factsChanged(integrationId)
        } },
        resources: { autoRefresh: false, onChanged: () => {
          if (this.sessions.get(key) !== session) return
          this.known(integrationId, personKey).resources = null
          this.factsChanged(integrationId)
        } },
      },
    })
    const session: UpstreamSession = {
      key, integrationId, personKey, client, connected: Promise.resolve(), idleTimer: null, calls: [],
      authorized, openedAt: this.clock.now(), retired: false, closing: false, lastUsedAt: this.clock.now(), stdio: null,
    }
    client.setRequestHandler('elicitation/create', (request) => elicitFromCall(session.calls.at(-1), request))
    client.setNotificationHandler('notifications/resources/updated', (notification) => this.watches?.updated(session, notification.params.uri))
    return session
  }

  private async openStdio(integration: Integration, { personKey }: UpstreamAddress, starter: CommandStarter): Promise<UpstreamSession> {
    const notAllowed = commandStartRefusal(integration, personKey, starter)
    if (notAllowed) throw new Error(notAllowed)
    if (this.store.needsCommandApproval?.(integration)) throw new Error(`${integration.name} is a command of the project. Approve it before it runs.`)
    if (personKey === null) throw new Error(`${integration.name} is a command, and the host's own work starts no command.`)
    const refusal = this.known(integration.id, personKey).process.refusal()
    if (refusal) throw new Error(refusal)
    const references = this.store.hostCredentialReferences?.(integration.id, integration.organizationId) ?? []
    const hostCredential = references.length ? await resolveHostCredentials(references) : null
    const environment = integration.auth.kind === 'env' ? this.credentials?.environmentFor?.(integration.id, personKey) ?? null : []
    if (!environment) throw new ConnectionRequiredError()
    const address: ServerFactsKey = { integrationId: integration.id, personKey }
    this.retire(sessionKey(address))
    this.stdioStarting++
    try {
      await this.makeRoomForStdio()
      return await this.connectStdio(integration, address, [...environment, ...(hostCredential?.values ?? [])], false, hostCredential?.redact)
    } finally {
      this.stdioStarting--
    }
  }

  private async connectStdio(integration: Integration, address: ServerFactsKey, environment: IntegrationEnvValue[], retried: boolean, redact?: (text: string) => string): Promise<UpstreamSession> {
    const { personKey } = address
    const prior = retried ? undefined : this.savedPrior(address)
    this.savedFacts(integration.id, personKey)
    const session = this.newSession(address, false)
    const transport = upstreamTransport(integration, personKey, null, environment, this.credentials)
    const stdio = transport instanceof StdioClientTransport ? transport : null
    const stderr = new StderrTail(stdio?.stderr ?? null, redact ? 0 : STDERR_TAIL_BYTES)
    protectHostCredentials(transport, redact)
    const startedAt = this.clock.now()
    session.connected = session.client.connect(transport, prior ? { prior, timeout: STDIO_START_TIMEOUT_MS } : { timeout: STDIO_START_TIMEOUT_MS })
    this.sessions.set(session.key, session)
    try {
      await session.connected
    } catch (error) {
      if (this.sessions.get(session.key) === session) this.sessions.delete(session.key)
      void session.client.close().catch(() => undefined)
      if (prior && error instanceof SdkError && error.code === SdkErrorCode.EraNegotiationFailed) {
        this.options.savedFacts?.dropVerdict(address)
        return this.connectStdio(integration, address, environment, true, redact)
      }
      const failure = this.known(integration.id, personKey).process.startFailed(integration, startedAt, stderr, error)
      this.factsChanged(integration.id)
      throw failure
    }
    session.stdio = { pid: stdio?.pid ?? null, stderr, startedAt, ended: false }
    session.client.onclose = () => this.stdioEnded(session, integration.name)
    if (!prior) {
      const discover = session.client.getDiscoverResult()
      this.options.savedFacts?.saveVerdict(address, discover ? { kind: 'modern', discover } : { kind: 'legacy' }, this.clock.now())
    }
    this.known(integration.id, personKey).process.started()
    log.info('integration_process_started', { integrationId: integration.id, personKey, pid: session.stdio.pid })
    this.touch(session.key)
    this.factsChanged(integration.id)
    if (this.knownServers.get(session.key)?.stale) void this.list(integration.id, personKey).catch((error) => log.warn('integration_relist_failed', { integrationId: integration.id, error: errorText(error) }))
    return session
  }

  private stdioEnded(session: UpstreamSession, integrationName: string): void {
    const child = session.stdio
    if (!child || child.ended || session.closing) return
    child.ended = true
    if (session.retired) {
      log.info('integration_process_stopped', { integrationId: session.integrationId, personKey: session.personKey, pid: child.pid, byItself: false, stderrBytes: child.stderr.bytes })
      return
    }
    if (this.sessions.get(session.key) === session) {
      this.sessions.delete(session.key)
      if (session.idleTimer) this.clock.clearTimeout(session.idleTimer)
      this.knownServers.get(session.key)?.markStale()
    }
    this.mcpTasks?.processEnded(session.integrationId, session.personKey)
    const state = this.known(session.integrationId, session.personKey).process.ended(child.startedAt, `${integrationName} stopped by itself.`, child.stderr.tail)
    log.warn('integration_process_stopped', { integrationId: session.integrationId, personKey: session.personKey, pid: child.pid, byItself: true, state, stderrBytes: child.stderr.bytes })
    this.factsChanged(session.integrationId)
  }

  private async makeRoomForStdio(): Promise<void> {
    const live = [...this.sessions.values()].filter((session) => session.stdio && !session.stdio.ended)
    if (live.length + this.stdioStarting <= STDIO_SESSION_LIMIT) return
    const idle = live.filter((session) => !session.calls.length && !this.holdsUpstream(session) && this.idleStopOf(session) !== 'never').sort((a, b) => a.lastUsedAt - b.lastUsedAt)[0]
    if (!idle) throw new Error('Too many MCP servers are running on this host. Stop one, or set one that never stops to stop without use.')
    log.info('integration_process_evicted', { integrationId: idle.integrationId })
    await this.closeSession(idle.key, 'limit')
  }

  private savedPrior(key: ServerFactsKey): PriorDiscovery | undefined {
    const verdict = this.options.savedFacts?.get(key)?.verdict
    if (!verdict || this.clock.now() - verdict.checkedAt > STDIO_VERDICT_MAX_AGE_MS) return undefined
    return verdict.prior
  }

  private savedFacts(integrationId: string, personKey: string | null): ServerFacts | null {
    const known = this.known(integrationId, personKey)
    if (known.facts) return known.facts
    if (personKey === null) return null
    const saved = this.options.savedFacts?.get({ integrationId, personKey })?.facts
    if (!saved) return null
    const { prompts, ...rest } = saved
    known.facts = { ...rest, prompts: prompts ? { prompts, expiresAt: null } : null, stale: true, expiresAt: null }
    return known.facts
  }

  private saveListed(session: UpstreamSession, facts: ServerFacts | null): void {
    if (!session.stdio || session.personKey === null || !facts) return
    const { tools, era, instructions, capabilities } = facts
    const factsKey: ServerFactsKey = { integrationId: session.integrationId, personKey: session.personKey }
    const saved: SavedServerFacts = { tools, era, instructions, capabilities }
    const prompts = facts.prompts?.prompts ?? this.options.savedFacts?.get(factsKey)?.facts?.prompts
    if (prompts) saved.prompts = prompts
    this.options.savedFacts?.saveFacts(factsKey, saved)
  }

  private factsChanged(integrationId: string): void {
    for (const listener of this.factsListeners) listener(integrationId)
  }

  private priorFor(integrationId: string): PriorDiscovery | undefined {
    const saved = this.revisions.get(integrationId)
    if (!saved) return undefined
    if (saved.prior.kind === 'modern') return saved.prior
    return this.clock.now() - saved.checkedAt < LEGACY_VERDICT_MAX_AGE_MS ? saved.prior : undefined
  }

  private readHeaderAgain(session: UpstreamSession): void {
    if (session.personKey !== null) this.credentials?.forgetCached?.(session.integrationId, session.personKey)
    this.retire(session.key)
  }

  private signInRefused(session: UpstreamSession, integration: Pick<Integration, 'name' | 'auth'>, error: SdkHttpError): void {
    void this.closeSession(session.key)
    if (session.personKey !== null) this.credentials?.markNeedsSignIn(session.integrationId, session.personKey, refusedMessage(integration, error))
  }

  private async saveApp(capture: (call: IntegrationAppCapture) => Promise<void>, call: Omit<IntegrationAppCapture, 'tool'> & { tool: string }): Promise<void> {
    try {
      const tool = (await this.toolsFor(call.integration.id, currentPersonKey())).find((entry) => entry.name === call.tool)
      if (tool) await capture({ ...call, tool })
    } catch (error) {
      log.warn('integration_app_capture_failed', { integrationId: call.integration.id, tool: call.tool, error: errorText(error) })
    }
  }

  connectionRequired(integration: Pick<Integration, 'id' | 'name' | 'auth'>, context: AgentToolContext): AgentToolResult {
    const sessionId = context.sessionId()
    if (sessionId) this.askToConnect(integration, sessionId)
    if (integration.auth.kind === 'env') return { ok: false, text: `CONNECTION_REQUIRED: Give the environment values of ${integration.name} in Settings → MCP, then try again.` }
    if (integration.auth.kind === 'headers') return { ok: false, text: `CONNECTION_REQUIRED: Give the header values of ${integration.name} in Settings → MCP, then try again.` }
    if (integration.auth.kind === 'cli') return { ok: false, text: `CONNECTION_REQUIRED: Set up ${integration.name} in Settings → MCP, then try again.` }
    return { ok: false, text: `CONNECTION_REQUIRED: Sign in to ${integration.name} in Settings → MCP, then try again.` }
  }

  tokenRenewed(integrationId: string, personKey: string): void {
    const key = sessionKey({ integrationId, personKey })
    const session = this.sessions.get(key)
    if (session && !this.holdsUpstream(session)) this.retire(key)
  }

  private retire(key: string): void {
    const session = this.sessions.get(key)
    if (!session) return
    if (!session.calls.length) {
      void this.closeSession(key)
      return
    }
    this.sessions.delete(key)
    if (session.idleTimer) this.clock.clearTimeout(session.idleTimer)
    session.retired = true
  }

  private touch(key: string): void {
    const session = this.sessions.get(key)
    if (!session) return
    session.lastUsedAt = this.clock.now()
    this.armIdleStop(session)
  }

  private armIdleStop(session: UpstreamSession): void {
    if (session.idleTimer) this.clock.clearTimeout(session.idleTimer)
    session.idleTimer = null
    const idleStop = this.idleStopOf(session)
    if (idleStop === 'never') return
    session.idleTimer = this.clock.setTimeout(() => {
      if (session.calls.length || this.holdsUpstream(session)) return this.touch(session.key)
      void this.closeSession(session.key, 'idle')
    }, idleStop * 60_000)
    session.idleTimer.unref?.()
  }

  private idleStopOf(session: UpstreamSession): number | 'never' {
    return this.store.get(session.integrationId, ANY_ORGANIZATION)?.idleStop ?? DEFAULT_IDLE_STOP_MINUTES
  }

  idleStopChanged(integrationId: string): void {
    for (const session of this.sessions.values()) {
      if (session.integrationId === integrationId) this.armIdleStop(session)
    }
  }

  private holdsUpstream(session: UpstreamSession): boolean {
    return !!this.mcpTasks?.holdsUpstream(session) || !!this.watches?.holdsUpstream(session)
  }

  private async closeSession(key: string, stopReason?: IntegrationStopReason): Promise<void> {
    const session = this.sessions.get(key)
    if (!session) return
    this.sessions.delete(key)
    if (session.idleTimer) this.clock.clearTimeout(session.idleTimer)
    const known = this.knownServers.get(key)
    known?.markStale()
    if (known) known.resources = null
    session.closing = true
    await session.client.close().catch((error) => log.warn('integration_session_close_failed', { integrationId: session.integrationId, error: errorText(error) }))
    log.info('integration_session_closed', { integrationId: session.integrationId })
    if (session.stdio && !session.stdio.ended) {
      session.stdio.ended = true
      log.info('integration_process_stopped', { integrationId: session.integrationId, personKey: session.personKey, pid: session.stdio.pid, byItself: false, stderrBytes: session.stdio.stderr.bytes })
      this.known(session.integrationId, session.personKey).process.stopped(stopReason)
      this.mcpTasks?.processEnded(session.integrationId, session.personKey)
      this.factsChanged(session.integrationId)
    }
  }

  private notify(integrationId: string): void {
    this.toolsMoved(integrationId)
    for (const listener of this.listeners) listener(integrationId)
  }

  private toolsMoved(integrationId: string): void {
    this.toolRevisions.set(integrationId, this.toolRevision(integrationId) + 1)
    for (const watcher of this.toolWatchers) watcher(integrationId)
  }

  private noticeSoon(integrationId: string): void {
    const waiting = this.toolNotices.get(integrationId)
    if (waiting) this.clock.clearTimeout(waiting)
    this.toolNotices.set(integrationId, this.clock.setTimeout(() => {
      this.toolNotices.delete(integrationId)
      for (const listener of this.listeners) listener(integrationId)
    }, TOOLS_CHANGED_NOTICE_MS))
  }
}
