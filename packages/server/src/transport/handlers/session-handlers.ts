import { claudeConfigDir } from '../../execution/agents/claude/claude-agent'
import { CLAUDE_TURN_SETTING_SOURCES, claudeAutoModeRestriction } from '../../execution/agents/claude/claude-auto-mode'
import { claudeSeatForRun } from '../../execution/agents/claude/claude-backend'
import { governedInstance, instanceRuntime } from '../../execution/seats/provider-runtime'
import { resolveProjectRoot } from '../../project-config/project-config'
import { isInsideRoot, realPathOf } from '../../paths'
import { memberFolderFor } from '../../host/member-folders'
import { SessionViewer } from '../../data/sessions/session-states'
import { readSessionExecution } from '../../data/sessions/session-executions'
import { NOT_CONNECTED_REASON, agentForProject } from '@solus/contracts/provider-instance-models'
import { privateProviderInstances } from '../../execution/seats/provider-instances'
import { isInstanceProvider } from '@solus/contracts/provider-instances'
import { captureActingScope } from '../../connection-credentials/acting-scope'
import { randomUUID } from 'crypto'
import { homedir } from 'os'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs'
import { isDispatchClone } from '../../project-config/dispatch-checkouts'
import { basename, join, isAbsolute } from 'path'
import { execFile } from 'child_process'
import { promisify } from 'util'
import { z } from 'zod'
import type { SessionRuntime } from '../../execution/session-runtime'
import { compactSession } from '../../execution/sessions/session-compaction'
import type { SessionOrchestrator } from '../../execution/orchestration/session-orchestrator'
import { activityLeases } from '../../execution/activity-leases'
import { queuedComposerSchema } from '@solus/contracts/session-queue'
import { AGENT_IDS, PERMISSION_MODES, reasoningEffortSchema, type AgentId, type AgentMetadata, type HeadlessPromptRequest, type HeadlessPromptResult, type IpcContext, type PromptDispatchResult, type PromptOptions } from '@solus/contracts/types'
import type { ExchangeUpdate } from '@solus/contracts/session-exchange'
import { forwardedMessageSchema } from '@solus/contracts/user'
import { remoteSenderKey, senderSessionOf } from '../../execution/orchestration/exchange'
import type { SessionExchanges } from '../../execution/orchestration/session-exchanges'
import { planIsolatedWorkspace } from '../../execution/sessions/isolated-workspace'
import type { SessionChildColumns } from '../../data/sessions/session-delegations'
import { enforce, hostPolicies } from '../../host/policy/host-policy-store'
import { getSessionRecord, organizationOfSession, readVisibleSessionRecord } from '../../data/sessions/session-records'
import { forkSessionFromResponse, mayFork, responseForkStart } from '../../execution/sessions/session-forks'
import { sessionReadsFor } from './session-reads'
import { LOCAL_ORGANIZATION_ID } from '../../host/machine-kind'
import { AGENT_BIN } from '@solus/contracts/types'
import { configuredAntigravityPath, resolveHostAntigravity, agentExecutables, findOnPath, launchProcess, warmCliPath } from '../../cli-env'
import { seatMetadata, type CatalogSeats } from '../../execution/agents/reported-models'
import { antigravityRuntimeRefusal } from '../../updates/antigravity-software-adapter'
import { createLogger } from '../../logger'
import { appVersion, resolveHomePath, solusDir } from '../../platform/paths'
import { warmFinder } from '../../files/file-finder'
import type { SolusServer } from '../server'
import type { HandlerCtx } from '../server'
import type { ShareManager } from '../../sharing/share-manager'
import type { ClientEventRegistry } from '../events/client-event-registry'
import { mayAnswerFor } from '../../execution/sessions/turn-organization'
import { isOrganizationSpace, organizationForNew, recordScopeOf, type Principal } from '../../admission/principal'
import { ownerKeyOf, type Actor } from '../../admission/actor'
import { RequestNotAnswerableError } from '../../execution/sessions/pending-input'
import { chatFolderFor, chatHomeFor, projectsRootFor, setupProjectsRoot } from '../../workspace'
import { actingPreferences } from '../../execution/person-settings'
import { isChat, NEW_CHAT_DIRECTORY } from '@solus/contracts/chat'
import { resolveSessionLineageById, workspaceThreadWasMoved } from '../../data/sessions/session-lineage'
import { sessionWorkspace } from '../../execution/sessions/session-workspace'
import { sessionStarterFromHostSchema } from '@solus/contracts/session-starter'
import { recordingRetention } from '../../browser/recording-retention'
import { sessionIdentityOf } from '../../data/sessions/session-identity'
import { getIndexedSession } from '../../db/session-indexer'
import { ORCHESTRATION_LIMITS } from '@solus/contracts/session-exchange'
import { promptImageRefSchema } from '../../data/assets/attachment-store'
import { receiveSessionProject } from './project-handlers'

const log = createLogger('main', 'session-handlers')
const execFileAsync = promisify(execFile)

const imageRefsSchema = z.array(promptImageRefSchema).optional()
const permissionFeedbackSchema = z.string().trim().min(1).optional()

const claudeAutoModeTargetSchema = z.object({
  cwd: z.string().min(1).max(4096).optional(),
  sessionId: z.string().min(1).max(200).optional(),
})

const headlessPromptSchema = z.object({
  sessionId: z.string().min(1).max(200),
  prompt: z.string(),
  delivery: z.enum(['queue', 'steer', 'auto']),
  promptId: z.string().min(1).max(200),
  forwarded: forwardedMessageSchema.optional(),
  imageAttachmentRefs: imageRefsSchema,
  sender: z.string().min(1).max(300).optional(),
  permissionMode: z.enum(PERMISSION_MODES).optional(),
  model: z.object({ provider: z.enum(AGENT_IDS), modelId: z.string().min(1).max(200), reasoningEffort: reasoningEffortSchema }).strict().optional(),
  releaseRateLimit: z.boolean().optional(),
}).strict().refine((request) => request.prompt.length > 0 || !!(request.sender && request.forwarded && request.imageAttachmentRefs?.length), 'A message or forwarded image is required.')

const sessionRequestAnswerSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('permission'), optionId: z.string().min(1), updatedPlan: z.string().optional(), feedback: permissionFeedbackSchema }).strict(),
  z.object({ kind: z.literal('question'), answers: z.record(z.string(), z.string()) }).strict(),
])

const headlessExchangeSchema = z.object({
  exchangeId: z.string().min(1).max(200),
  sender: z.string().min(1).max(300),
  place: z.object({ rootSessionId: z.string().min(1).max(200), depth: z.number().int().min(1).max(100) }).strict().optional(),
}).strict().optional()

export interface SessionDeps {
  sessionRuntime: SessionRuntime
  orchestrator: Pick<SessionOrchestrator, 'mayAnswer' | 'remoteHostFor'>
  exchanges: {
    received: Pick<SessionExchanges, 'accept' | 'launch' | 'settle' | 'watch' | 'decidePlan'>
    send(clientId: string, update: ExchangeUpdate): void
  }
  agentIdFromContext(ctx?: IpcContext): AgentId
  seats?: CatalogSeats
  shares?: ShareManager
  clientEvents?: Pick<ClientEventRegistry, 'delivered'>
  onResponseForkCreated?(sessionId: string): void
}

const _agentBinaryCache = new Map<AgentId, string | null>()



const SOLUS_DIR = solusDir()
const AGENT_BINARIES_FILE = join(SOLUS_DIR, 'agent-binaries.json')
type PersistedAgentBinaries = Partial<Record<AgentId, string | null>>
const persistedAgentBinariesSchema = z.object({
  'claude-code': z.string().nullable().optional(),
  codex: z.string().nullable().optional(),
  opencode: z.string().nullable().optional(),
}).strict()
let _persistedBinaries: PersistedAgentBinaries | null = null

function loadPersistedBinaries(): PersistedAgentBinaries {
  if (_persistedBinaries) return _persistedBinaries
  try {
    _persistedBinaries = persistedAgentBinariesSchema.parse(JSON.parse(readFileSync(AGENT_BINARIES_FILE, 'utf8')))
  } catch {
    _persistedBinaries = {}
  }
  return _persistedBinaries
}

export function invalidateAgentBinaries(): void {
  _agentBinaryCache.clear()
  _persistedBinaries = {}
  savePersistedBinaries()
}

function savePersistedBinaries(): void {
  try {
    mkdirSync(SOLUS_DIR, { recursive: true })
    writeFileSync(AGENT_BINARIES_FILE, JSON.stringify(_persistedBinaries ?? {}))
  } catch (err) {
    log.warn('agent_binaries_persist_failed', { error: String(err) })
  }
}

async function probeAgentBinary(agentId: AgentId): Promise<string | null> {
  const bin = AGENT_BIN[agentId]
  if (!bin) return null
  const path = await warmCliPath()
  if (process.platform === 'win32') return findOnPath(bin, path)
  try {
    const run = launchProcess('which', [bin])
    const { stdout } = await execFileAsync(run.file, run.args, { encoding: 'utf8', env: run.env, timeout: 3000 })
    const result = stdout.trim()
    if (result) {
      log.info('agent_binary_which_hit', { agentId, bin, result })
      return result
    }
    log.warn('agent_binary_which_empty', { agentId, bin, path })
  } catch (err) {
    log.warn('agent_binary_which_failed', { agentId, bin, path, error: String(err) })
  }
  const scanned = findOnPath(bin, path)
  log.info('agent_binary_path_scan', { agentId, bin, result: scanned ?? null })
  return scanned
}

async function resolveAgentBinary(agentId: AgentId): Promise<string | null> {
  const bin = AGENT_BIN[agentId]
  if (bin === 'agy') return resolveHostAntigravity()
  if (bin === 'claude' || bin === 'codex') {
    const selected = findOnPath(bin, await warmCliPath())
    if (selected) {
      _agentBinaryCache.set(agentId, selected)
      return selected
    }
  }
  const cached = _agentBinaryCache.get(agentId)
  if (cached !== undefined) {
    log.info('agent_binary_memory_cache_hit', { agentId, path: cached ?? null })
    return cached
  }

  const persisted = loadPersistedBinaries()
  const persistedPath = persisted[agentId]
  if (persistedPath && existsSync(persistedPath)) {
    _agentBinaryCache.set(agentId, persistedPath)
    log.info('agent_binary_persisted_cache_hit', { agentId, path: persistedPath })
    void probeAgentBinary(agentId).then((fresh) => {
      if (persisted === _persistedBinaries && fresh && fresh !== persistedPath) {
        _agentBinaryCache.set(agentId, fresh)
        persisted[agentId] = fresh
        savePersistedBinaries()
      }
    })
    return persistedPath
  }

  log.info('agent_binary_cache_miss', { agentId, persistedPath: persistedPath ?? null })
  const result = await probeAgentBinary(agentId)
  if (persisted === _persistedBinaries && result) {
    _agentBinaryCache.set(agentId, result)
    persisted[agentId] = result
    savePersistedBinaries()
  }
  return result
}

function managedRuntimeRefusal(provider: AgentId, binaryPath: string | null): string | null {
  if (provider !== 'antigravity' || !binaryPath || !agentExecutables.agy.owns(binaryPath)) return null
  return antigravityRuntimeRefusal(agentExecutables.agy.selection?.version)
}

export async function enrichAgentMetadata(hostMetadata: AgentMetadata, runtime: Pick<SessionRuntime, 'needsConnection' | 'backendFor'>, seats?: CatalogSeats): Promise<AgentMetadata> {
  if (!AGENT_BIN[hostMetadata.id]) return hostMetadata
  const binaryPath = await resolveAgentBinary(hostMetadata.id)
  const scope = captureActingScope()
  const seatCatalog = scope && seats ? seatMetadata(runtime.backendFor(hostMetadata.id), seats, scope.identity.seat) : hostMetadata
  const runtimeRefusal = managedRuntimeRefusal(hostMetadata.id, binaryPath)
  const metadata = runtimeRefusal ? { ...seatCatalog, runtimeRefusal } : seatCatalog
  const needsConnection = scope ? await runtime.needsConnection(scope.identity.seat, metadata.id) : false
  const personKey = scope?.personKey
  const provider = metadata.id
  if (personKey && isInstanceProvider(provider)) {
    const snapshot = privateProviderInstances().snapshot(personKey)
    const cliPath = await warmCliPath()
    const home = scope?.identity.launchOptionsSync().env.HOME
    let activeBinary = binaryPath
    const instances = snapshot.instances.filter((instance) => instance.provider === provider).map((instance) => {
      const path = instance.binaryPath.startsWith('~/') && home ? join(home, instance.binaryPath.slice(2)) : instance.binaryPath
      let customBinary = binaryPath
      if (path && instance.provider === 'antigravity') {
        activeBinary = configuredAntigravityPath(path, home, cliPath)
        customBinary = activeBinary
      } else if (path) {
        customBinary = isAbsolute(path) ? existsSync(path) ? path : null : findOnPath(path, cliPath)
      }
      const { id, provider, displayName, enabled, customModels, hiddenModels, favoriteModels, modelOrder, modelGroups } = instance
      return { id, provider, displayName, enabled, customModels, hiddenModels, favoriteModels, modelOrder, modelGroups, binaryAvailable: !!customBinary }
    })
    return agentForProject({ ...metadata, runtimeRefusal: activeBinary === binaryPath ? metadata.runtimeRefusal : managedRuntimeRefusal(provider, activeBinary) ?? undefined, binaryPath: activeBinary ?? undefined, needsConnection, instancePreferences: { selected: snapshot.selected[provider] ?? provider, instances, projects: snapshot.projects } })
  }
  return {
    ...metadata,
    available: !!binaryPath && !needsConnection && !runtimeRefusal,
    binaryPath: binaryPath ?? undefined,
    needsConnection,
    unavailableReason: !binaryPath ? `${AGENT_BIN[metadata.id]} binary not found` : runtimeRefusal ?? (needsConnection ? NOT_CONNECTED_REASON : undefined),
  }
}

async function claudeSettingsContext(
  runtime: SessionRuntime,
  actor: Actor,
  { cwd: requestedPath, sessionId }: z.infer<typeof claudeAutoModeTargetSchema>,
) {
  const { principal } = actor
  const record = sessionId ? await readVisibleSessionRecord(actor, sessionId) : null
  const active = record ? runtime.activeSessions.get(record.sessionId) : undefined
  const path = active?.runInput?.workingDirectory ?? record?.cwd ?? requestedPath
  const cwd = path && isAbsolute(path) ? await realPathOf(path) : undefined
  if (principal.kind !== 'org-member') return { record, cwd }
  const scopeRoot = await realPathOf(join(setupProjectsRoot(), memberFolderFor(principal.userId, principal.displayName)))
  return { record, scopeRoot, cwd: cwd && isInsideRoot(scopeRoot, cwd) ? cwd : undefined }
}

export type StartPromptTurn = (ctx: IpcContext, options: PromptOptions, handlerCtx: HandlerCtx) => Promise<PromptDispatchResult>

export interface SessionTurnStart {
  startPromptTurn: StartPromptTurn
}

export function registerSessionHandlers(server: SolusServer, deps: SessionDeps): SessionTurnStart {
  const { sessionRuntime, agentIdFromContext } = deps

  server.register('sessionWorkspace', ([input], ctx) => {
    const request = z.object({
      sessionId: z.string().min(1).max(200),
      move: z.object({
        from: z.string().min(1).max(4096),
        folder: z.string().min(1).max(4096).nullable(),
        onlyIfMissing: z.boolean().optional(),
      }).strict().optional(),
    }).strict().parse(input)
    return sessionWorkspace(sessionRuntime, request, ctx.actor)
  })

  server.register('claudeAutoModeRestriction', async ([input], ctx) => {
    const scope = captureActingScope()
    if (!scope?.personKey || ctx.principal.kind === 'guest') return null
    const request = claudeAutoModeTargetSchema.parse(input)
    const { record, cwd, scopeRoot } = await claudeSettingsContext(sessionRuntime, ctx.actor, request)
    const organizationId = record?.organizationId ?? organizationForNew(ctx.principal)
    const projectRoot = record?.projectRoot ?? (cwd ? resolveProjectRoot(cwd) : undefined)
    const { instance } = privateProviderInstances().forRun(scope.personKey, 'claude-code',
      record?.sessionId, record?.provider === 'claude-code', projectRoot, false)
    const seat = sessionRuntime.commandSeatFor(ctx.actor, 'claude-code')
    if (!seat && !scope.identity.isHost) return null
    const governed = governedInstance(instance, hostPolicies().forWork(organizationId).launch('claude-code'))
    const runtime = instanceRuntime(governed, seat?.launch, 0, seat?.home)
    const claudeSeat = claudeSeatForRun(seat, runtime)
    return claudeAutoModeRestriction(
      cwd, claudeConfigDir(claudeSeat), runtime.launchArgs, CLAUDE_TURN_SETTING_SOURCES, undefined, scopeRoot,
    )
  })


  const mayAnswer = async (askingSessionId: string, principal: Principal): Promise<boolean> => {
    const admission = sessionRuntime.dispatch.admission
    if (!admission) return true
    const allowed = await mayAnswerFor(principal, askingSessionId, admission)
    if (!allowed) log.info('answer_refused_authority_removed', { sessionId: askingSessionId, principal: principal.kind })
    return allowed
  }

  server.register('start', async (_args, handlerCtx) => {
    log.info('rpc_start')
    const agents = await Promise.all(
      sessionRuntime
        .getBackendIds()
        .map((id) => sessionRuntime.getMetadataFor(id))
        .filter((metadata): metadata is AgentMetadata => metadata !== undefined)
        .map((metadata) => enrichAgentMetadata(metadata, sessionRuntime, deps.seats)),
    )
    if (handlerCtx.principal.kind === 'guest') {
      return { projectPath: '', homePath: '', version: appVersion(), agents: agents.map(({ binaryPath: _binaryPath, ...agent }) => agent) }
    }
    const projectPath = projectsRootFor(handlerCtx.principal)
    const homePath = handlerCtx.principal.kind === 'org-member' ? projectPath : homedir()
    return { projectPath, homePath, version: appVersion(), agents }
  })

  function requireClientId(handlerCtx: HandlerCtx): string {
    if (!handlerCtx.clientId) throw new Error('Watching a session requires a connected client')
    return handlerCtx.clientId
  }

  function resolveChat(ctx: IpcContext, principal: Principal): void {
    const { session } = ctx
    if (!isChat(session.workingDirectory)) return
    if (session.workingDirectory === NEW_CHAT_DIRECTORY) {
      if (!session.sessionId) throw new Error('A new chat has no folder until its session starts')
      session.workingDirectory = chatFolderFor(session.sessionId, principal)
    } else if (!existsSync(session.workingDirectory)) {
      session.workingDirectory = chatFolderFor(basename(session.workingDirectory), principal)
    }
    session.projectPath = session.workingDirectory
  }

  function applyMovedWorkspace(ctx: IpcContext): void {
    const { session } = ctx
    const lineage = resolveSessionLineageById(session.sessionId)
    if (!lineage || !workspaceThreadWasMoved(lineage)) return
    const checkout = sessionRuntime.sessionCheckouts.getGitContext(session.sessionId)
    const workingDirectory = checkout?.worktreePath ?? lineage.active.cwd
    Object.assign(session, { workingDirectory, projectPath: workingDirectory, gitContext: checkout ?? null })
    if (!lineage.active.providerSessionId) session.projectId = null
  }

  async function placeDispatchCheckout(ctx: IpcContext, handlerCtx: HandlerCtx): Promise<void> {
    const repository = ctx.session.repository
    if (!repository) return
    const pathOf = sessionRuntime.launcher.dispatchCheckoutPathOf
    if (!pathOf) throw new Error('This host cannot copy a repository.')
    const checkoutPath = await pathOf(repository, { principal: handlerCtx.actor.principal, deviceId: handlerCtx.deviceId })
    if (!repository.worktreePath && existsSync(checkoutPath) && !await isDispatchClone(checkoutPath)) repository.newWorktree = true
    ctx.session.workingDirectory = checkoutPath
    ctx.session.projectPath = checkoutPath
    ctx.session.gitContext = null
  }

  const sessionsAwaitingFolder = new Set<string>()

  function claimSession(sessionId: string | null | undefined, handlerCtx: HandlerCtx, workingDirectory: string, isContinued = false): Promise<void> {
    const shares = deps.shares
    if (!sessionId || !shares) return Promise.resolve()
    return claimInTurn(sessionId, async () => {
      const shareWithOrganization = !isContinued && !isChat(workingDirectory)
      if (!sessionsAwaitingFolder.delete(sessionId)) {
        await shares.claimSession(sessionId, handlerCtx.principal, { shareWithOrganization })
      } else if (shareWithOrganization && (await sessionIdentityOf(sessionId))?.startedAt == null) {
        await shares.shareWithOrganization({ kind: 'session', id: sessionId }, handlerCtx.principal)
      }
    })
  }

  const claimsInFlight = new Map<string, Promise<void>>()
  function claimInTurn<T>(sessionId: string, claim: () => Promise<T>): Promise<T> {
    const claimed = (claimsInFlight.get(sessionId) ?? Promise.resolve()).catch(() => {}).then(claim)
    const finished = claimed.then(() => {}, () => {})
    claimsInFlight.set(sessionId, finished)
    void finished.then(() => {
      if (claimsInFlight.get(sessionId) === finished) claimsInFlight.delete(sessionId)
    })
    return claimed
  }

  server.register('watchSession', async (args, handlerCtx) => {
    const [input] = args
    const { sessionId } = input
    const startsSession = !sessionRuntime.isKnownSession(sessionId)
    const clientId = requireClientId(handlerCtx)
    const watched = sessionRuntime.watchers.watchSession(input, clientId)
    if (watched.resumed === false) return watched
    log.info('rpc_watch_session', { sessionId })
    const shares = deps.shares
    let pendingClaim: Promise<unknown> | null = null
    if (startsSession && shares && isOrganizationSpace(handlerCtx.principal)) {
      sessionsAwaitingFolder.add(sessionId)
      await claimInTurn(sessionId, () => shares.claimSession(sessionId, handlerCtx.principal, { shareWithOrganization: false }))
    } else if (shares) {
      pendingClaim = claimInTurn(sessionId, () => shares.claimSession(sessionId, handlerCtx.principal))
    }
    const [execution, sessionState] = await Promise.all([
      organizationOfSession(sessionId).then((organizationId) => readSessionExecution(organizationId, sessionId, '')),
      sessionRuntime.sessionFolders.watchReply(sessionId, handlerCtx.actor),
      ...(pendingClaim ? [pendingClaim] : []),
    ])
    await deps.clientEvents?.delivered(clientId)
    const continuation = sessionRuntime.continuations?.current(sessionId)
    const movedWorkspace = workspaceThreadWasMoved(resolveSessionLineageById(sessionId))
      ? await getSessionRecord(recordScopeOf(handlerCtx.principal), sessionId)
      : null
    const workspace = movedWorkspace?.cwd
      ? { cwd: movedWorkspace.cwd, projectRoot: movedWorkspace.projectRoot }
      : undefined
    const personKey = ownerKeyOf(handlerCtx.actor)
    const view = personKey ? await new SessionViewer(sessionId, personKey).view(execution) : undefined
    return { ...watched, ...sessionState, view, ...(workspace && { workspace }), ...(execution && { execution }), ...(continuation && { continuation }) }
  })

  server.register('unwatchSession', (args, handlerCtx) => {
    const [sessionId] = args
    log.info('rpc_unwatch_session', { sessionId })
    sessionsAwaitingFolder.delete(sessionId)
    sessionRuntime.watchers.unwatchSession(sessionId, requireClientId(handlerCtx))
  })

  server.register('createHeadlessSession', async (args, handlerCtx) => {
    const [request] = args
    log.info('rpc_create_headless_session', { provider: request.provider, sessionId: request.sessionId, startedBy: request.startedBy?.hostLabel })
    if (request.sessionId !== undefined) {
      if (!z.uuid().safeParse(request.sessionId).success) throw new Error('createHeadlessSession: sessionId must be a UUID.')
      if (getIndexedSession(request.sessionId) || sessionRuntime.activeSessions.has(request.sessionId)) {
        throw new Error(`Session ${request.sessionId} already exists on this host.`)
      }
    }
    request.permissionMode = z.enum(['supervised', 'accept-edits', 'auto', 'full-access', 'plan']).optional().parse(request.permissionMode)
    if (handlerCtx.principal.kind === 'guest') request.permissionMode = 'supervised'
    request.startedBy = request.startedBy === undefined ? undefined : sessionStarterFromHostSchema.parse(request.startedBy)
    request.cwd = request.cwd === NEW_CHAT_DIRECTORY ? chatFolderFor(randomUUID(), handlerCtx.principal) : resolveHomePath(request.cwd)
    const isolated = z.literal('worktree').optional().parse(request.isolation)
      ? await planIsolatedWorkspace(request.cwd, request.worktreeBaseBranch ?? undefined)
      : null
    if (isolated && 'error' in isolated) throw new Error(isolated.error)
    request.imageAttachmentRefs = imageRefsSchema.parse(request.imageAttachmentRefs)
    request.forwarded = forwardedMessageSchema.optional().parse(request.forwarded)
    request.sessionId ??= randomUUID()
    request.organizationId = z.string().min(1).max(256).optional().parse(request.organizationId)
    request.title = z.string().trim().min(1).max(ORCHESTRATION_LIMITS.title).optional().catch(undefined).parse(request.title)
    await claimSession(request.sessionId, handlerCtx, request.cwd)
    const { project, exchange: sent, isolation: _planned, forwarded, ...order } = { ...request, ...isolated }
    const projectId = await receiveSessionProject(project, handlerCtx)
    const executionPreferences = actingPreferences(request.organizationId)
    const message = headlessExchangeSchema.parse(sent)
    const create = (exchangeIds?: string[]) => sessionRuntime.dispatch.createSession({
      ...order, projectId, executionPreferences,
      sender: forwarded && request.startedBy ? { kind: 'agent', sessionId: request.startedBy.sessionId, hostId: handlerCtx.actingHostId, forwarded } : undefined,
      sourceSessionId: undefined, delegation: undefined, exchangeIds, place: placeUnderSender(message),
    }, handlerCtx.actor)
    if (!message) return create()
    const { received } = deps.exchanges
    const exchange = received.accept({ exchangeId: message.exchangeId, kind: 'create', senderKey: remoteSenderKey(message.sender), sessionId: request.sessionId, provider: request.provider }, exchangeWatcher(handlerCtx))
    return received.launch(exchange, () => create([exchange.exchangeId]))
  })

  function placeUnderSender(message: z.infer<typeof headlessExchangeSchema>): SessionChildColumns | undefined {
    if (!message?.place || getIndexedSession(message.sender)) return undefined
    return { parentSessionId: message.sender, ...message.place }
  }

  function exchangeWatcher(handlerCtx: HandlerCtx): (update: ExchangeUpdate) => void {
    const clientId = requireClientId(handlerCtx)
    return (update) => deps.exchanges.send(clientId, update)
  }

  server.register('readSessionExchanges', (args, handlerCtx) => {
    const [sessionId, exchangeIds] = args
    return deps.exchanges.received.watch(sessionId, z.array(z.string().min(1).max(200)).max(500).parse(exchangeIds), exchangeWatcher(handlerCtx))
  })

  function assertAnswersOnRunSeat(sessionId: string, actor: Actor): void {
    if (!sessionRuntime.sharesRunSeat(sessionId, actor)) throw new Error('This turn runs on another person\'s login. Only that person can answer it.')
  }

  server.register('answerSessionRequest', async (args, handlerCtx) => {
    const [sessionId, questionId, sent] = args
    const answer = sessionRequestAnswerSchema.parse(sent)
    log.info('rpc_answer_session_request', { sessionId, questionId, kind: answer.kind })
    if (!await mayAnswer(sessionId, handlerCtx.principal)) return false
    assertAnswersOnRunSeat(sessionId, handlerCtx.actor)
    const answered = answer.kind === 'permission'
      ? sessionRuntime.inputRequests.respondToPermission(sessionId, questionId, answer.optionId, answer.updatedPlan, handlerCtx.actor, answer.feedback)
      : await sessionRuntime.inputRequests.respondToQuestion(sessionId, questionId, answer.answers, handlerCtx.actor)
    if (!answered) throw new RequestNotAnswerableError()
    return true
  })

  server.register('sessionRequestRemind', async ([sessionId, questionId], handlerCtx) => {
    log.info('rpc_session_request_remind', { sessionId, questionId })
    return sessionRuntime.inputRequests.remindTurnAuthor(sessionId, questionId, handlerCtx.actor)
  })

  server.register('releaseSessionRateLimit', (args, handlerCtx) => {
    const [sessionId] = args
    log.info('rpc_release_session_rate_limit', { sessionId })
    return sessionRuntime.rateLimitPark.releaseHeld(sessionId, handlerCtx.actor)
  })

  server.register('decidePendingPlan', async (args, handlerCtx) => {
    const [sessionId, decision, comment] = args
    if (!await mayAnswer(sessionId, handlerCtx.principal)) return { decided: false }
    assertAnswersOnRunSeat(sessionId, handlerCtx.actor)
    return deps.exchanges.received.decidePlan(sessionId, decision === 'approve' ? 'approve' : 'request_changes', handlerCtx.actor, comment ?? undefined)
  })

  server.register('promptHeadlessSession', async (args, handlerCtx) => {
    const request = headlessPromptSchema.parse(args[0])
    log.info('rpc_prompt_headless_session', { sessionId: request.sessionId, delivery: request.delivery })
    const meta = await sessionRuntime.history.sessionInfoOrRecord(request.sessionId)
    if (!meta && !sessionRuntime.activeSessions.has(request.sessionId)) {
      throw new Error(`Session ${request.sessionId} not found on this host.`)
    }
    const workingDirectory = sessionRuntime.activeSessions.get(request.sessionId)?.runInput?.workingDirectory ?? meta?.cwd ?? ''
    await sessionRuntime.dispatch.admitTurn({ session: { sessionId: request.sessionId, agentSessionId: null, workingDirectory } }, handlerCtx.actor)
    const origin = headlessPromptOrigin(request, handlerCtx)
    const organizationId = await organizationOfSession(request.sessionId)
    const mode = origin.permissionMode ?? sessionRuntime.sessionPermissionModes.get(request.sessionId)
    const provider = sessionRuntime.activeSessions.get(request.sessionId)?.runInput?.provider
    if (mode && provider) enforce(hostPolicies().forWork(organizationId).runDenial({ mode, provider }))
    const prompt = (exchangeIds?: string[]) => sessionRuntime.dispatch.promptSession(request.sessionId, request.prompt, request.delivery, { ...origin, exchangeIds })
    if (!request.sender) return prompt()
    return promptAsExchange({ ...request, sender: request.sender }, provider ?? getIndexedSession(request.sessionId)?.provider ?? deps.agentIdFromContext(), handlerCtx, prompt)
  })

  function headlessPromptOrigin(request: HeadlessPromptRequest, handlerCtx: HandlerCtx): NonNullable<Parameters<SessionRuntime['dispatch']['promptSession']>[3]> {
    const origin: NonNullable<Parameters<SessionRuntime['dispatch']['promptSession']>[3]> = { actor: handlerCtx.actor, clientPromptId: request.promptId }
    const hostId = handlerCtx.actingHostId ?? handlerCtx.deviceId
    const sessionId = request.sender && senderSessionOf(request.sender)
    if (sessionId && request.forwarded) origin.sender = { kind: 'agent', sessionId, hostId: handlerCtx.actingHostId, forwarded: request.forwarded }
    if (hostId && sessionId) origin.linkedSender = { hostId, sessionId }
    if (request.imageAttachmentRefs?.length) origin.imageAttachmentRefs = request.imageAttachmentRefs
    if (request.permissionMode) origin.permissionMode = request.permissionMode
    if (request.model) origin.model = request.model
    if (handlerCtx.principal.kind === 'guest') origin.permissionMode = 'supervised'
    return origin
  }

  async function promptAsExchange(
    request: HeadlessPromptRequest & { sender: string },
    provider: AgentId,
    handlerCtx: HandlerCtx,
    prompt: (exchangeIds: string[]) => Promise<HeadlessPromptResult>,
  ): Promise<HeadlessPromptResult> {
    const { received } = deps.exchanges
    const exchange = received.accept({ exchangeId: request.promptId, kind: 'prompt', senderKey: remoteSenderKey(request.sender), sessionId: request.sessionId, provider }, exchangeWatcher(handlerCtx))
    try {
      const rateLimitReleased = request.releaseRateLimit ? sessionRuntime.rateLimitPark.releaseHeld(request.sessionId, handlerCtx.actor) : undefined
      const result = await prompt([exchange.exchangeId])
      return rateLimitReleased === undefined ? result : { ...result, rateLimitReleased }
    } catch (error) {
      received.settle(exchange, 'failed', '')
      throw error
    }
  }

  server.register('bindRuntimeSession', async (args, handlerCtx) => {
    const [ctx] = args
    log.info('rpc_bind_runtime_session', {
      sessionId: ctx.session.sessionId,
      agentSessionId: ctx.session.agentSessionId,
    })
    applyMovedWorkspace(ctx)
    resolveChat(ctx, handlerCtx.principal)
    await claimSession(ctx.session.sessionId, handlerCtx, ctx.session.workingDirectory)
    return sessionRuntime.watchers.bindRuntimeSession(ctx, requireClientId(handlerCtx))
  })

  server.register('resetSession', (args) => {
    const [ctx] = args
    log.info('rpc_reset_session', { sessionId: ctx.session.sessionId })
    const warmPath =
      sessionRuntime.sessionCheckouts.getGitContext(ctx.session.sessionId)?.worktreePath ?? ctx.session.workingDirectory
    if (warmPath && warmPath !== '~') warmFinder(warmPath)
    return sessionRuntime.resetSession(ctx)
  })

  server.register('acceptPlan', async (args, handlerCtx) => {
    const [ctx, request] = args
    log.info('rpc_accept_plan', { sessionId: ctx.session.sessionId, planId: request.planId, provider: request.provider ?? null })
    const accepted = await sessionRuntime.acceptPlan(ctx, request, handlerCtx.actor)
    // The client sends the implementation prompt on this reply. A reset status that arrives later withdraws that prompt.
    if (handlerCtx.clientId) await deps.clientEvents?.delivered(handlerCtx.clientId)
    return accepted
  })

  server.register('forkSessionFromResponse', async ([input], handlerCtx) => {
    if (!mayFork(handlerCtx.actor)) throw new Error('You do not have permission to start a session on this host.')
    const request = z.strictObject({
      sessionId: z.string().min(1).max(256),
      sourceThreadId: z.string().min(1).max(256),
      targetSessionId: z.uuid(),
      pointId: z.string().min(1).max(256),
    }).parse(input)
    return claimInTurn(request.targetSessionId, () => forkSessionFromResponse(
      sessionRuntime, request, { actor: handlerCtx.actor, reads: sessionReadsFor(server, handlerCtx) }, deps.onResponseForkCreated,
    ))
  })

  async function prepareResponseFork(ctx: IpcContext, handlerCtx: HandlerCtx): Promise<string | undefined> {
    const start = await responseForkStart(sessionRuntime, ctx.session.sessionId, {
      actor: handlerCtx.actor, reads: sessionReadsFor(server, handlerCtx),
    }, ctx.session.provider)
    if (!start) return undefined
    ctx.session.provider = start.provider
    ctx.session.agentSessionId = start.sourceThreadId
    ctx.session.forked = true
    ctx.session.forkExcludeLatestTurn = false
    return start.pointId
  }

  async function startPromptTurn(ctx: IpcContext, options: PromptOptions, handlerCtx: HandlerCtx): Promise<PromptDispatchResult> {
    const sessionId = ctx.session.sessionId
    if (!sessionId) throw new Error('No sessionId provided — prompt rejected')
    if (options.queueComposer !== undefined) options.queueComposer = queuedComposerSchema.parse(options.queueComposer)
    sessionRuntime.continuations?.admitPrompt(sessionId)
    const forkPointId = await prepareResponseFork(ctx, handlerCtx)
    const watchers = sessionRuntime.watchers
    if (handlerCtx.clientId && !watchers.watches.get(sessionId)?.has(handlerCtx.clientId)) {
      watchers.watchSession({ sessionId }, handlerCtx.clientId)
    }
    await placeDispatchCheckout(ctx, handlerCtx)
    applyMovedWorkspace(ctx)
    resolveChat(ctx, handlerCtx.principal)
    if (handlerCtx.principal.kind === 'guest') ctx.session.permissionMode = 'supervised'
    await claimSession(sessionId, handlerCtx, ctx.session.workingDirectory, sessionRuntime.sessionSync?.isBehind(sessionId, options))
    await sessionRuntime.dispatch.admitTurn(ctx, handlerCtx.actor, options)
    await checkTurnPolicy(ctx)
    void recordingRetention().keepRecordingsSentIn(options.prompt).catch((error) => {
      log.warn('browser_recording_keep_failed', { sessionId, message: error instanceof Error ? error.message : String(error) })
    })
    try {
      return await sessionRuntime.dispatch.submitPrompt(ctx, options, {
        clientId: handlerCtx.clientId,
        deviceId: handlerCtx.deviceId,
        actor: handlerCtx.actor,
        forkPointId,
      })
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err)
      log.error('prompt_failed', { sessionId, error: msg })
      throw err
    }
  }

  server.register('prompt', async ([ctx, sent], handlerCtx) => {
    log.info('rpc_prompt', { sessionId: ctx.session.sessionId })
    return startPromptTurn(ctx, withoutClaimedSenders(sent), handlerCtx)
  })

  server.register('activityLease', (args, handlerCtx) => {
    const [foreground] = args
    const hadLease = activityLeases.hasForegroundLease()
    const cameToFront = activityLeases.report(handlerCtx.clientId ?? 'unknown-client', foreground === true)
    if (!hadLease && foreground === true) sessionRuntime.checkouts.flushDeferred()
    if (cameToFront) sessionRuntime.requestSessionIndexRefresh()
    return { ok: true }
  })

  server.register('retry', async (args, handlerCtx) => {
    const [ctx, options] = args
    log.info('rpc_retry', { sessionId: ctx.session.sessionId })
    sessionRuntime.continuations?.admitPrompt(ctx.session.sessionId)
    const forkPointId = await prepareResponseFork(ctx, handlerCtx)
    await placeDispatchCheckout(ctx, handlerCtx)
    applyMovedWorkspace(ctx)
    resolveChat(ctx, handlerCtx.principal)
    if (handlerCtx.principal.kind === 'guest') ctx.session.permissionMode = 'supervised'
    await sessionRuntime.dispatch.admitTurn(ctx, handlerCtx.actor, options)
    await checkTurnPolicy(ctx)
    return sessionRuntime.dispatch.retry(ctx, withoutClaimedSenders(options), handlerCtx.clientId, handlerCtx.actor, handlerCtx.deviceId, forkPointId)
  })

  server.register('respondPermission', async (args, handlerCtx) => {
    const [ctx, askingSessionId, questionId, optionId, sentPlan, sentFeedback] = args
    const updatedPlan = sentPlan ?? undefined
    const feedbackInput = permissionFeedbackSchema.safeParse(sentFeedback ?? undefined)
    if (!feedbackInput.success) throw new Error('Feedback must be text')
    const feedback = feedbackInput.data
    log.info('rpc_respond_permission', { sessionId: ctx.session.sessionId, askingSessionId, questionId, optionId, hasUpdatedPlan: !!updatedPlan, hasFeedback: feedback !== undefined })
    if (!deps.orchestrator.mayAnswer(ctx.session.sessionId, askingSessionId)) return false
    const elsewhere = deps.orchestrator.remoteHostFor(ctx.session.sessionId, askingSessionId)
    if (elsewhere) return elsewhere.call('the answer', () => elsewhere.api.answerSessionRequest(askingSessionId, questionId, { kind: 'permission', optionId, updatedPlan, feedback }))
    if (!await mayAnswer(askingSessionId, handlerCtx.principal)) return false
    assertAnswersOnRunSeat(askingSessionId, handlerCtx.actor)
    if (!sessionRuntime.inputRequests.respondToPermission(askingSessionId, questionId, optionId, updatedPlan, handlerCtx.actor, feedback)) throw new RequestNotAnswerableError()
    return true
  })

  server.register('respondQuestion', async (args, handlerCtx) => {
    const [ctx, askingSessionId, questionId, answers] = args
    log.info('rpc_respond_question', { sessionId: ctx.session.sessionId, askingSessionId, questionId })
    if (!deps.orchestrator.mayAnswer(ctx.session.sessionId, askingSessionId)) return false
    const elsewhere = deps.orchestrator.remoteHostFor(ctx.session.sessionId, askingSessionId)
    if (elsewhere) return elsewhere.call('the answer', () => elsewhere.api.answerSessionRequest(askingSessionId, questionId, { kind: 'question', answers }))
    if (!await mayAnswer(askingSessionId, handlerCtx.principal)) return false
    assertAnswersOnRunSeat(askingSessionId, handlerCtx.actor)
    if (!await sessionRuntime.inputRequests.respondToQuestion(askingSessionId, questionId, answers, handlerCtx.actor)) throw new RequestNotAnswerableError()
    return true
  })

  server.register('rateLimitDecision', (args, handlerCtx) => {
    const [ctx, action] = args
    log.info('rpc_rate_limit_decision', { sessionId: ctx.session.sessionId, action })
    return sessionRuntime.rateLimitPark.resolveRateLimit(ctx, action, handlerCtx.actor)
  })

  server.register('sessionQueue', ([ctx]) => sessionRuntime.scheduler.sessionQueue(ctx))
  server.register('sessionQueueChange', async ([ctx, mutation], handlerCtx) => {
    if (handlerCtx.principal.kind === 'guest') ctx.session.permissionMode = 'supervised'
    await sessionRuntime.dispatch.admitTurn(ctx, handlerCtx.actor)
    await checkTurnPolicy(ctx)
    return sessionRuntime.scheduler.sessionQueueChange(ctx, mutation, handlerCtx.actor)
  })

  server.register('cancelQueuedPrompt', (args, handlerCtx) => {
    const [ctx, queueId] = args
    log.info('rpc_cancel_queued_prompt', { sessionId: ctx.session.sessionId, queueId })
    return sessionRuntime.scheduler.cancelQueuedPrompt(ctx, queueId, handlerCtx.actor)
  })

  server.register('editQueuedPrompt', (args, handlerCtx) => {
    const [ctx, queueId, text] = args
    log.info('rpc_edit_queued_prompt', { sessionId: ctx.session.sessionId, queueId })
    return sessionRuntime.scheduler.editQueuedPrompt(ctx, queueId, text, handlerCtx.actor)
  })

  server.register('getPluginCommands', async (args, handlerCtx) => {
    const [requestedDirectory, ctx] = args
    const workingDirectory = requestedDirectory === NEW_CHAT_DIRECTORY ? chatHomeFor(handlerCtx.principal) : requestedDirectory
    if (ctx?.session.workingDirectory === NEW_CHAT_DIRECTORY) {
      ctx.session.workingDirectory = workingDirectory
      ctx.session.projectPath = workingDirectory
    }
    const agentId = agentIdFromContext(ctx)
    const skillFolders = ctx ? await sessionRuntime.sessionFolders.skillFolders(ctx.session, handlerCtx.actor).catch((error) => {
      log.warn('skill_folders_read_failed', { sessionId: ctx.session.sessionId, error: error instanceof Error ? error.message : String(error) })
      return []
    }) : []
    return sessionRuntime.history.listPluginCommands(agentId, workingDirectory, ctx, sessionRuntime.commandSeatFor(handlerCtx.actor, agentId), skillFolders)
  })

  server.register('compactSession', async ([ctx], handlerCtx) => {
    if (handlerCtx.principal.kind === 'guest') ctx.session.permissionMode = 'supervised'
    await sessionRuntime.dispatch.admitTurn(ctx, handlerCtx.actor)
    await checkTurnPolicy(ctx)
    return compactSession(sessionRuntime, ctx, handlerCtx.actor)
  })

  server.register('getThreadGoal', (args) => {
    const [threadId, ctx, provider] = args
    return sessionRuntime.history.getThreadGoal(provider ?? agentIdFromContext(ctx), threadId)
  })

  server.register('setThreadGoal', (args) => {
    const [request, ctx, provider] = args
    return sessionRuntime.history.setThreadGoal(provider ?? agentIdFromContext(ctx), request)
  })

  server.register('clearThreadGoal', (args) => {
    const [threadId, ctx, provider] = args
    return sessionRuntime.history.clearThreadGoal(provider ?? agentIdFromContext(ctx), threadId)
  })

  return { startPromptTurn }
}

function withoutClaimedSenders(sent: PromptOptions): PromptOptions {
  if (!sent.suggestedBy && !sent.sender) return sent
  const options = { ...sent }
  delete options.suggestedBy
  delete options.sender
  return options
}

async function checkTurnPolicy(ctx: IpcContext): Promise<void> {
  const mode = z.enum(PERMISSION_MODES).optional().parse(ctx.session.permissionMode)
  const organizationId = ctx.session.sessionId ? await organizationOfSession(ctx.session.sessionId) : ctx.session.organizationId ?? LOCAL_ORGANIZATION_ID
  const provider = ctx.session.provider ?? ctx.statusBar.activeAgent
  enforce(hostPolicies().forWork(organizationId).runDenial({ mode: mode ?? 'plan', provider }))
}
