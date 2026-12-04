import { claudeConfigDir } from '../../execution/agents/claude/claude-agent'
import { CLAUDE_TURN_SETTING_SOURCES, claudeAutoModeRestriction } from '../../execution/agents/claude/claude-auto-mode'
import { claudeSeatForRun } from '../../execution/agents/claude/claude-backend'
import { governedInstance, instanceRuntime } from '../../execution/seats/provider-runtime'
import { resolveProjectRoot } from '../../project-config/project-config'
import { isInsideRoot, realPathOf } from '../../paths'
import { memberFolderFor } from '../../host/member-folders'
import { readSessionExecution } from '../../data/sessions/session-executions'
import { NOT_CONNECTED_REASON, agentForProject } from '@solus/contracts/provider-instance-models'
import { privateProviderInstances } from '../../execution/seats/provider-instances'
import { isInstanceProvider } from '@solus/contracts/provider-instances'
import { captureActingScope } from '../../vault/acting-scope'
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
import type { SessionExchanges } from '../../execution/orchestration/session-exchanges'
import { planIsolatedWorkspace } from '../../execution/sessions/isolated-workspace'
import type { SessionChildColumns } from '../../data/sessions/session-delegations'
import { enforce, hostPolicies } from '../../host/policy/host-policy-store'
import { getSessionRecord, organizationOfSession } from '../../data/sessions/session-records'
import { forkSessionFromResponse, mayFork, responseForkStart } from '../../execution/sessions/session-forks'
import { sessionReadsFor } from './session-reads'
import { LOCAL_ORGANIZATION_ID } from '../../host/machine-kind'
import { AGENT_BIN } from '@solus/contracts/types'
import { findOnPath, launchProcess, warmCliPath } from '../../cli-env'
import { createLogger } from '../../logger'
import { appVersion, resolveHomePath, solusDir } from '../../platform/paths'
import { warmFinder } from '../../files/file-finder'
import type { SolusServer } from '../server'
import type { HandlerCtx } from '../server'
import type { ShareManager } from '../../sharing/share-manager'
import type { ClientEventRegistry } from '../events/client-event-registry'
import { mayAnswerFor } from '../../execution/sessions/turn-organization'
import { isOrganizationSpace, organizationForNew, recordScopeOf, type Principal } from '../../admission/principal'
import type { Actor } from '../../admission/actor'
import { RequestNotAnswerableError } from '../../execution/sessions/pending-input'
import { chatFolderFor, chatHomeFor, projectsRootFor, setupProjectsRoot } from '../../workspace'
import { actingPreferences } from '../../execution/person-settings'
import { isChat, NEW_CHAT_DIRECTORY } from '@solus/contracts/chat'
import { resolveSessionLineageById, workspaceThreadWasMoved } from '../../data/sessions/session-lineage'
import { sessionWorkspace } from '../../execution/sessions/session-workspace'
import { sessionStarterFromHostSchema } from '@solus/contracts/session-starter'
import { recordingRetention } from '../../browser/recording-retention'
import { getIndexedSession } from '../../db/session-indexer'
import { ORCHESTRATION_LIMITS } from '@solus/contracts/session-exchange'
import { promptImageRefSchema } from '../../data/assets/attachment-store'
import { receiveSessionCodebase } from './codebase-handlers'

const log = createLogger('main', 'session-handlers')
const execFileAsync = promisify(execFile)

/** Images another host uploaded here. The run reads only files inside this
 *  host's attachment store (`resolvePromptImages`), so a path is checked there. */
const imageRefsSchema = z.array(promptImageRefSchema).optional()
/** A denial's message to the agent that asked: text, never blank. */
const permissionFeedbackSchema = z.string().trim().min(1).optional()

const claudeAutoModeTargetSchema = z.object({
  cwd: z.string().min(1).max(4096).optional(),
  sessionId: z.string().min(1).max(200).optional(),
})

const headlessPromptSchema = z.object({
  sessionId: z.string().min(1).max(200),
  prompt: z.string().min(1),
  delivery: z.enum(['queue', 'steer']),
  promptId: z.string().min(1).max(200),
  imageAttachmentRefs: imageRefsSchema,
  sender: z.string().min(1).max(300).optional(),
  permissionMode: z.enum(PERMISSION_MODES).optional(),
  model: z.object({ provider: z.enum(AGENT_IDS), modelId: z.string().min(1).max(200), reasoningEffort: reasoningEffortSchema }).strict().optional(),
  releaseRateLimit: z.boolean().optional(),
}).strict()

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
  /** Decides whether a conversation may answer a question another session asked. */
  orchestrator: Pick<SessionOrchestrator, 'mayAnswer' | 'remoteHostFor'>
  /** The session role of this host, and the way an update reaches the client that the host of a sender connects with. */
  exchanges: {
    received: Pick<SessionExchanges, 'accept' | 'launch' | 'settle' | 'watch' | 'decidePlan'>
    send(clientId: string, update: ExchangeUpdate): void
  }
  agentIdFromContext(ctx?: IpcContext): AgentId
  /** Records who started a session; the first caller to name a new session owns it. */
  shares?: ShareManager
  /** The host's event queues: a watch answers after its replay was sent (docs/plans/running-turn-open.md). */
  clientEvents?: Pick<ClientEventRegistry, 'delivered'>
  onResponseForkCreated?(sessionId: string): void
}

const _agentBinaryCache = new Map<AgentId, string | null>()

// Persisted alongside the in-memory cache so a fresh launch can skip the `which`
// probe (and the async-warmed PATH lookup) entirely when the last-known binary
// still exists on disk. A background re-probe still runs to self-heal moved/upgraded
// binaries without blocking the `start` RPC on it.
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
  // Wait for the async PATH warmup instead of letting launchProcess() fall back to
  // the synchronous login-shell probes, which would block the main process.
  const path = await warmCliPath()
  // Windows has no `which`; the PATH scan below is the whole answer there.
  if (process.platform === 'win32') return findOnPath(bin, path)
  try {
    const run = launchProcess('which', [bin])
    const { stdout } = await execFileAsync(run.file, run.args, { encoding: 'utf8', env: run.env, timeout: 3000 })
    const result = stdout.trim()
    if (result) {
      log.info('agent_binary_which_hit', { agentId, bin, result })
      return result
    }
    // `which` answered "found nothing" without failing — an installed binary has
    // been reported missing this way, so don't take its word for it.
    log.warn('agent_binary_which_empty', { agentId, bin, path })
  } catch (err) {
    log.warn('agent_binary_which_failed', { agentId, bin, path, error: String(err) })
  }
  const scanned = findOnPath(bin, path)
  log.info('agent_binary_path_scan', { agentId, bin, result: scanned ?? null })
  return scanned
}

async function resolveAgentBinary(agentId: AgentId): Promise<string | null> {
  // A native update changes the selected package, never a live executable.
  // Do not keep the old absolute package path in the metadata cache.
  const bin = AGENT_BIN[agentId]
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
    // Self-heal in the background: if the binary moved/upgraded, update the
    // cache and the persisted file for the next lookup/launch. A probe that
    // comes back empty is ignored — the path it would replace demonstrably
    // exists, so the probe is the thing that's wrong.
    void probeAgentBinary(agentId).then((fresh) => {
      if (fresh && fresh !== persistedPath) {
        _agentBinaryCache.set(agentId, fresh)
        persisted[agentId] = fresh
        savePersistedBinaries()
      }
    })
    return persistedPath
  }

  log.info('agent_binary_cache_miss', { agentId, persistedPath: persistedPath ?? null })
  const result = await probeAgentBinary(agentId)
  // Only a hit is remembered. A miss can be the probe's fault rather than the
  // agent's, and caching one strands every agent picker empty — with no way
  // back — for the rest of the app run; the next start() re-probes instead.
  if (result) {
    _agentBinaryCache.set(agentId, result)
    persisted[agentId] = result
    savePersistedBinaries()
  }
  return result
}

/**
 * The agent as the caller can use it on this host: its program, the caller's
 * provider instances, and — on a host with seats — whether the caller has
 * connected their own login for it (`needsConnection`). Every reader of
 * `available` (the picker, the default agent, Auto, the agent tools) then
 * agrees with the turn that the host would refuse.
 */
export async function enrichAgentMetadata(metadata: AgentMetadata, runtime: Pick<SessionRuntime, 'needsConnection'>): Promise<AgentMetadata> {
  // A backend that runs in the server process (replay) has no binary to find.
  if (!AGENT_BIN[metadata.id]) return metadata
  const binaryPath = await resolveAgentBinary(metadata.id)
  const scope = captureActingScope()
  const needsConnection = scope ? await runtime.needsConnection(scope.identity.seat, metadata.id) : false
  const personKey = scope?.personKey
  const provider = metadata.id
  if (personKey && isInstanceProvider(provider)) {
    const snapshot = privateProviderInstances().snapshot(personKey)
    const cliPath = await warmCliPath()
    const home = scope?.identity.launchOptionsSync().env.HOME
    const instances = snapshot.instances.filter((instance) => instance.provider === provider).map((instance) => {
      const path = instance.binaryPath.startsWith('~/') && home ? join(home, instance.binaryPath.slice(2)) : instance.binaryPath
      const customBinary = path ? isAbsolute(path) ? existsSync(path) ? path : null : findOnPath(path, cliPath) : binaryPath
      const { id, provider, displayName, enabled, customModels, hiddenModels, favoriteModels, modelOrder, modelGroups } = instance
      return { id, provider, displayName, enabled, customModels, hiddenModels, favoriteModels, modelOrder, modelGroups, binaryAvailable: !!customBinary }
    })
    return agentForProject({ ...metadata, binaryPath: binaryPath ?? undefined, needsConnection, instancePreferences: { selected: snapshot.selected[provider] ?? provider, instances, projects: snapshot.projects } })
  }
  return {
    ...metadata,
    available: !!binaryPath && !needsConnection,
    binaryPath: binaryPath ?? undefined,
    needsConnection,
    unavailableReason: !binaryPath ? `${AGENT_BIN[metadata.id]} binary not found` : needsConnection ? NOT_CONNECTED_REASON : undefined,
  }
}

async function claudeSettingsContext(
  runtime: SessionRuntime,
  principal: Principal,
  { cwd: requestedPath, sessionId }: z.infer<typeof claudeAutoModeTargetSchema>,
) {
  const record = sessionId ? await getSessionRecord(recordScopeOf(principal), sessionId) : null
  const active = record ? runtime.activeSessions.get(record.sessionId) : undefined
  const path = active?.runInput?.workingDirectory ?? record?.cwd ?? requestedPath
  const cwd = path && isAbsolute(path) ? await realPathOf(path) : undefined
  if (principal.kind !== 'org-member') return { record, cwd }
  const scopeRoot = await realPathOf(join(setupProjectsRoot(), memberFolderFor(principal.userId, principal.displayName)))
  return { record, scopeRoot, cwd: cwd && isInsideRoot(scopeRoot, cwd) ? cwd : undefined }
}

/** Starts a turn a person asked for, after its entry point checked their access. */
export type StartPromptTurn = (ctx: IpcContext, options: PromptOptions, handlerCtx: HandlerCtx) => Promise<PromptDispatchResult>

/** What the session handlers give the handlers that start turns too: the suggestion Send. */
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
    const { record, cwd, scopeRoot } = await claudeSettingsContext(sessionRuntime, ctx.principal, request)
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


  /** A new approval or answer needs the person's organization authority again (organization-vms §4). */
  const mayAnswer = async (askingSessionId: string, principal: Principal): Promise<boolean> => {
    const admission = sessionRuntime.dispatch.admission
    if (!admission) return true
    const allowed = await mayAnswerFor(principal, askingSessionId, admission)
    if (!allowed) log.info('answer_refused_authority_removed', { sessionId: askingSessionId, principal: principal.kind })
    return allowed
  }

  server.register('start', async (_args, handlerCtx) => {
    log.info('rpc_start')
    // No seq-reset here: `start` runs only at boot, when the renderer is already
    // performing a full bootstrapRuntimeTabs (createTab + bindRuntimeSession per
    // tab). Pushing seq-reset would trigger a redundant resyncRuntime that races
    // that bootstrap — doubling the WS calls and flickering the "Syncing…" badge.
    // Genuine reconnect gaps are still covered by the WS resume protocol
    // (handleResume → seq-reset) in transports/websocket.ts.
    const agents = await Promise.all(
      sessionRuntime
        .getBackendIds()
        .map((id) => sessionRuntime.getMetadataFor(id))
        .filter((metadata): metadata is AgentMetadata => metadata !== undefined)
        .map((metadata) => enrichAgentMetadata(metadata, sessionRuntime)),
    )
    // A guest reads the agents for the composer's picker and nothing of the machine: no paths, no binaries (permissions.md).
    if (handlerCtx.principal.kind === 'guest') {
      return { projectPath: '', homePath: '', version: appVersion(), agents: agents.map(({ binaryPath: _binaryPath, ...agent }) => agent) }
    }
    // A member's home on a shared host is their member folder (managed-hosts.md §3).
    const projectPath = projectsRootFor(handlerCtx.principal)
    const homePath = handlerCtx.principal.kind === 'org-member' ? projectPath : homedir()
    return { projectPath, homePath, version: appVersion(), agents }
  })

  function requireClientId(handlerCtx: HandlerCtx): string {
    if (!handlerCtx.clientId) throw new Error('Watching a session requires a connected client')
    return handlerCtx.clientId
  }

  /**
   * A chat runs in its own folder, which the host names (`chatFolderFor`). A new
   * chat gets one named by its session; a chat whose folder is gone gets it again.
   */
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
    if (!lineage.active.providerSessionId) session.codebaseId = null
  }

  /**
   * A Run on send names its repository, not its folder: the folder the client
   * sends is a path on the client, or `~`. The host decides where the copy goes
   * (`dispatchCheckoutPathOf`), so the claim, the turn admission, and the first
   * recorded facts name that folder, and the copy is made there later. For an
   * existing worktree they name its checkout until the copy step checks that
   * worktree (`resolveDispatchWorktree`): an unchecked path is never recorded.
   *
   * A checkout Solus did not make is a person's own, maybe with their work
   * open in it, so a dispatch there always starts a new worktree
   * (docs/plans/dispatch-clone-folder.md).
   */
  function placeDispatchCheckout(ctx: IpcContext, handlerCtx: HandlerCtx): void {
    const repository = ctx.session.repository
    if (!repository) return
    const pathOf = sessionRuntime.launcher.dispatchCheckoutPathOf
    if (!pathOf) throw new Error('This host cannot copy a repository.')
    const checkoutPath = pathOf(repository, { principal: handlerCtx.actor.principal, deviceId: handlerCtx.deviceId })
    if (!repository.worktreePath && existsSync(checkoutPath) && !isDispatchClone(checkoutPath)) repository.newWorktree = true
    ctx.session.workingDirectory = checkoutPath
    ctx.session.projectPath = checkoutPath
    // The client's view of a checkout it has not made yet; the copy step reads the real one.
    ctx.session.gitContext = null
  }

  /**
   * New sessions a client watched before any request named their folder. They
   * start private; the first request that names the folder decides whether the
   * organization gets its grant. Lost on restart, so such a session stays private.
   */
  const sessionsAwaitingFolder = new Set<string>()

  /**
   * The person who started the session owns it (docs/plans/multiplayer-sharing.md §3.4).
   * A session in a chat folder starts private; a project session starts shared
   * with the organization in an organization space (docs/projects.md, "Chats").
   */
  function claimSession(sessionId: string | null | undefined, handlerCtx: HandlerCtx, workingDirectory: string): Promise<void> {
    const shares = deps.shares
    if (!sessionId || !shares) return Promise.resolve()
    return claimInTurn(sessionId, async () => {
      const shareWithOrganization = !isChat(workingDirectory)
      if (!sessionsAwaitingFolder.delete(sessionId)) {
        await shares.claimSession(sessionId, handlerCtx.principal, { shareWithOrganization })
      } else if (shareWithOrganization) {
        await shares.shareWithOrganization({ kind: 'session', id: sessionId }, handlerCtx.principal)
      }
    })
  }

  /**
   * The claims on one session, run one at a time. A client sends a session's
   * watch and its first prompt together, and the host handles them at the same
   * time. A claim reads the owner before it writes one, so two claims that
   * overlap could both decide; and a prompt can share a session with the
   * organization only after the watch's claim has named the owner.
   */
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
    // Asked before the watch, which makes any session known.
    const startsSession = !sessionRuntime.isKnownSession(sessionId)
    const clientId = requireClientId(handlerCtx)
    const watched = sessionRuntime.watchers.watchSession(input, clientId)
    if (watched.resumed === false) return watched
    log.info('rpc_watch_session', { sessionId })
    // A guest or member can only watch a session that was shared with them, so a
    // claim here never gives them one; it records the owner of a brand-new session.
    // The watch does not know the session's folder, so a new session waits for
    // the prompt that names it before the organization can see it.
    const shares = deps.shares
    if (startsSession && shares && isOrganizationSpace(handlerCtx.principal)) {
      sessionsAwaitingFolder.add(sessionId)
      await claimInTurn(sessionId, () => shares.claimSession(sessionId, handlerCtx.principal, { shareWithOrganization: false }))
    } else if (shares) {
      await claimInTurn(sessionId, () => shares.claimSession(sessionId, handlerCtx.principal))
    }
    const [execution, sessionState] = await Promise.all([
      readSessionExecution(await organizationOfSession(sessionId), sessionId, ''),
      // The folders and the codebase are state: the reply carries them (`SessionFolders.watchReply`).
      sessionRuntime.sessionFolders.watchReply(sessionId, handlerCtx.actor),
    ])
    // The replay waits in this client's queue behind its audience check. Answer
    // after it, so the client holds the replay as the turn so far; an answer
    // first makes the client apply the whole turn as live events.
    await deps.clientEvents?.delivered(clientId)
    const continuation = sessionRuntime.continuations?.current(sessionId)
    const movedWorkspace = workspaceThreadWasMoved(resolveSessionLineageById(sessionId))
      ? await getSessionRecord(recordScopeOf(handlerCtx.principal), sessionId)
      : null
    const workspace = movedWorkspace?.cwd
      ? { cwd: movedWorkspace.cwd, projectRoot: movedWorkspace.projectRoot }
      : undefined
    return { ...watched, ...sessionState, ...(workspace && { workspace }), ...(execution && { execution }), ...(continuation && { continuation }) }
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
    // A chosen id names a new session only: it never takes over one this host has.
    if (request.sessionId !== undefined) {
      if (!z.uuid().safeParse(request.sessionId).success) throw new Error('createHeadlessSession: sessionId must be a UUID.')
      if (getIndexedSession(request.sessionId) || sessionRuntime.activeSessions.has(request.sessionId)) {
        throw new Error(`Session ${request.sessionId} already exists on this host.`)
      }
    }
    request.permissionMode = z.enum(['supervised', 'accept-edits', 'auto', 'full-access', 'plan']).optional().parse(request.permissionMode)
    if (handlerCtx.principal.kind === 'guest') request.permissionMode = 'supervised'
    // Another host's session that starts this one; only shown, never trusted. A caller cannot claim another kind of starter.
    request.startedBy = request.startedBy === undefined ? undefined : sessionStarterFromHostSchema.parse(request.startedBy)
    request.cwd = request.cwd === NEW_CHAT_DIRECTORY ? chatFolderFor(randomUUID(), handlerCtx.principal) : resolveHomePath(request.cwd)
    // The caller asks for a checkout of its own: this host reads the checkout at `cwd` and plans it.
    const isolated = z.literal('worktree').optional().parse(request.isolation)
      ? await planIsolatedWorkspace(request.cwd, request.worktreeBaseBranch ?? undefined)
      : null
    if (isolated && 'error' in isolated) throw new Error(isolated.error)
    request.imageAttachmentRefs = imageRefsSchema.parse(request.imageAttachmentRefs)
    // A new root, admitted as a prompt is, inside `createSession`: the admission names the session before its provider starts.
    request.sessionId ??= randomUUID()
    request.organizationId = z.string().min(1).max(256).optional().parse(request.organizationId)
    request.title = z.string().trim().min(1).max(ORCHESTRATION_LIMITS.title).optional().catch(undefined).parse(request.title)
    // Its owner is claimed before the record is written, so the record is born theirs.
    await claimSession(request.sessionId, handlerCtx, request.cwd)
    // The codebase of the session that starts this one is saved here first, so the new session finds its folders.
    const { codebase, exchange: sent, isolation: _planned, ...order } = { ...request, ...isolated }
    const codebaseId = await receiveSessionCodebase(codebase, handlerCtx)
    // The caller's own preferences, from this host's copy of them.
    const executionPreferences = actingPreferences(request.organizationId)
    const message = headlessExchangeSchema.parse(sent)
    const create = (exchangeIds?: string[]) => sessionRuntime.dispatch.createSession({
      ...order, codebaseId, executionPreferences, sourceSessionId: undefined, delegation: undefined, exchangeIds, place: placeUnderSender(message),
    }, handlerCtx.actor)
    // A start from a sender on another host: this host keeps the exchange, and its run carries it.
    if (!message) return create()
    const { received } = deps.exchanges
    const exchange = received.accept({ ...message, kind: 'create', sessionId: request.sessionId, provider: request.provider }, exchangeWatcher(handlerCtx))
    return received.launch(exchange, () => create([exchange.exchangeId]))
  })

  /**
   * Where a session started by a sender on another host sits: under that sender,
   * at the root and depth its host gave. A parent link names a session on
   * another host only, so a caller cannot put its session in the tree of a
   * session of this host.
   */
  function placeUnderSender(message: z.infer<typeof headlessExchangeSchema>): SessionChildColumns | undefined {
    if (!message?.place || getIndexedSession(message.sender)) return undefined
    return { parentSessionId: message.sender, ...message.place }
  }

  /** Sends each update of an exchange to the client that the host of its sender connects with. */
  function exchangeWatcher(handlerCtx: HandlerCtx): (update: ExchangeUpdate) => void {
    const clientId = requireClientId(handlerCtx)
    return (update) => deps.exchanges.send(clientId, update)
  }

  server.register('readSessionExchanges', (args, handlerCtx) => {
    const [sessionId, exchangeIds] = args
    return deps.exchanges.received.watch(sessionId, z.array(z.string().min(1).max(200)).max(500).parse(exchangeIds), exchangeWatcher(handlerCtx))
  })

  /**
   * An answer continues the waiting turn on its login, so only a person on that
   * login gives it (docs/plans/provider-terms-compliance.md decision 4).
   */
  function assertAnswersOnRunSeat(sessionId: string, actor: Actor): void {
    if (!sessionRuntime.sharesRunSeat(sessionId, actor)) throw new Error('This turn runs on another person\'s login. Only that person can answer it.')
  }

  // The card of a conversation on another host answers for a session of this host. The host of that
  // conversation checked that the conversation sent the session work; this host checks the person.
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

  server.register('decidePendingPlan', (args, handlerCtx) => {
    const [sessionId, decision, comment] = args
    return deps.exchanges.received.decidePlan(sessionId, decision === 'approve' ? 'approve' : 'request_changes', handlerCtx.actor, comment ?? undefined)
  })

  server.register('promptHeadlessSession', async (args, handlerCtx) => {
    const request = headlessPromptSchema.parse(args[0])
    log.info('rpc_prompt_headless_session', { sessionId: request.sessionId, delivery: request.delivery })
    const meta = await sessionRuntime.history.sessionInfoOrRecord(request.sessionId)
    if (!meta && !sessionRuntime.activeSessions.has(request.sessionId)) {
      throw new Error(`Session ${request.sessionId} not found on this host.`)
    }
    // A prompt from another host continues its session under the same admission as a prompt.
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

  /** Who a headless prompt runs for, and what it carries. */
  function headlessPromptOrigin(request: HeadlessPromptRequest, handlerCtx: HandlerCtx): NonNullable<Parameters<SessionRuntime['dispatch']['promptSession']>[3]> {
    const origin: NonNullable<Parameters<SessionRuntime['dispatch']['promptSession']>[3]> = { actor: handlerCtx.actor, clientPromptId: request.promptId }
    if (request.imageAttachmentRefs?.length) origin.imageAttachmentRefs = request.imageAttachmentRefs
    if (request.permissionMode) origin.permissionMode = request.permissionMode
    if (request.model) origin.model = request.model
    // A link visitor's turn keeps tool approvals with the people on the session (host-sharing.md §4.1).
    if (handlerCtx.principal.kind === 'guest') origin.permissionMode = 'supervised'
    return origin
  }

  /** A prompt from a sender on another host: this host keeps the exchange, and its run carries it. */
  async function promptAsExchange(
    request: HeadlessPromptRequest & { sender: string },
    provider: AgentId,
    handlerCtx: HandlerCtx,
    prompt: (exchangeIds: string[]) => Promise<HeadlessPromptResult>,
  ): Promise<HeadlessPromptResult> {
    const { received } = deps.exchanges
    const exchange = received.accept({ exchangeId: request.promptId, kind: 'prompt', sender: request.sender, sessionId: request.sessionId, provider }, exchangeWatcher(handlerCtx))
    try {
      // Released first: the held prompt runs, and this message waits behind it as for any busy session.
      const rateLimitReleased = request.releaseRateLimit ? sessionRuntime.rateLimitPark.releaseHeld(request.sessionId, handlerCtx.actor) : undefined
      const result = await prompt([exchange.exchangeId])
      return rateLimitReleased === undefined ? result : { ...result, rateLimitReleased }
    } catch (error) {
      // Never accepted, so no turn will ever settle it.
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
    // Warm the same path the Files view queries: the worktree root when this
    // session has one, else the project directory. Warming the bare
    // workingDirectory missed entirely for worktree sessions, so their first
    // open paid full scan.
    const warmPath =
      sessionRuntime.sessionCheckouts.getGitContext(ctx.session.sessionId)?.worktreePath ?? ctx.session.workingDirectory
    if (warmPath && warmPath !== '~') warmFinder(warmPath)
    return sessionRuntime.resetSession(ctx)
  })

  server.register('acceptPlan', (args, handlerCtx) => {
    const [ctx, request] = args
    log.info('rpc_accept_plan', { sessionId: ctx.session.sessionId, planId: request.planId, provider: request.provider ?? null })
    return sessionRuntime.acceptPlan(ctx, request, handlerCtx.actor)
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

  /** Keep the selected checkpoint in host state until the fork gets its own provider thread. */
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

  /**
   * Start a turn a person asked for (docs/plans/turn-request.md decision 1): a
   * typed prompt and the Send of a suggestion. Each entry point checks the
   * caller's access before it calls this; the organization and seat checks here
   * read the caller's actor, the authority the turn runs as.
   */
  async function startPromptTurn(ctx: IpcContext, options: PromptOptions, handlerCtx: HandlerCtx): Promise<PromptDispatchResult> {
    const sessionId = ctx.session.sessionId
    if (!sessionId) throw new Error('No sessionId provided — prompt rejected')
    if (options.queueComposer !== undefined) options.queueComposer = queuedComposerSchema.parse(options.queueComposer)
    // New instructions win over a continuation the person accepted before (docs/plans/continue-on-another-host.md decision 6).
    sessionRuntime.continuations?.admitPrompt(sessionId)
    const forkPointId = await prepareResponseFork(ctx, handlerCtx)
    // The sender watches the session before its run can publish. The client
    // sends the prompt without waiting for its watch reply, and the two
    // requests run at the same time here, so the watch can be later.
    const watchers = sessionRuntime.watchers
    if (handlerCtx.clientId && !watchers.watches.get(sessionId)?.has(handlerCtx.clientId)) {
      watchers.watchSession({ sessionId }, handlerCtx.clientId)
    }
    placeDispatchCheckout(ctx, handlerCtx)
    applyMovedWorkspace(ctx)
    resolveChat(ctx, handlerCtx.principal)
    // A link visitor's turn keeps tool approvals with the people on the session (host-sharing.md §4.1).
    if (handlerCtx.principal.kind === 'guest') ctx.session.permissionMode = 'supervised'
    await claimSession(sessionId, handlerCtx, ctx.session.workingDirectory)
    await sessionRuntime.dispatch.admitTurn(ctx, handlerCtx.actor, options)
    await checkTurnPolicy(ctx)
    // A recording sent to an agent is part of the transcript now, so the
    // retention sweep must not delete it. A failure here must not fail the turn.
    void recordingRetention().keepRecordingsSentIn(options.prompt).catch((error) => {
      log.warn('browser_recording_keep_failed', { sessionId, message: error instanceof Error ? error.message : String(error) })
    })
    try {
      // The turn runs on its author's provider seat (Step 2 plan §3.3).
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
    return startPromptTurn(ctx, withoutClaimedPeople(sent), handlerCtx)
  })

  server.register('activityLease', (args, handlerCtx) => {
    const [foreground] = args
    // Foreground evidence gates watch-fired freshness work (dispatch-client
    // step 7); a returning lease flushes whatever went stale in the dark.
    const hadLease = activityLeases.hasForegroundLease()
    const cameToFront = activityLeases.report(handlerCtx.clientId ?? 'unknown-client', foreground === true)
    if (!hadLease && foreground === true) sessionRuntime.checkouts.flushDeferred()
    // A client that comes to the front may list sessions started outside Solus.
    if (cameToFront) sessionRuntime.requestSessionIndexRefresh()
    return { ok: true }
  })

  server.register('retry', async (args, handlerCtx) => {
    const [ctx, options] = args
    log.info('rpc_retry', { sessionId: ctx.session.sessionId })
    sessionRuntime.continuations?.admitPrompt(ctx.session.sessionId)
    const forkPointId = await prepareResponseFork(ctx, handlerCtx)
    placeDispatchCheckout(ctx, handlerCtx)
    applyMovedWorkspace(ctx)
    resolveChat(ctx, handlerCtx.principal)
    if (handlerCtx.principal.kind === 'guest') ctx.session.permissionMode = 'supervised'
    await sessionRuntime.dispatch.admitTurn(ctx, handlerCtx.actor, options)
    await checkTurnPolicy(ctx)
    return sessionRuntime.dispatch.retry(ctx, withoutClaimedPeople(options), handlerCtx.clientId, handlerCtx.actor, handlerCtx.deviceId, forkPointId)
  })

  // A conversation answers its own requests, and the requests of a session it
  // sent work to — the card that shows a child's question answers it for the
  // child. Access to the conversation itself is checked by the access policy.
  server.register('respondPermission', async (args, handlerCtx) => {
    const [ctx, askingSessionId, questionId, optionId, sentPlan, sentFeedback] = args
    // JSON has no `undefined`: an argument a client leaves out arrives as null
    // over the WebSocket and the desktop envelope. Null means "none" here.
    const updatedPlan = sentPlan ?? undefined
    const feedbackInput = permissionFeedbackSchema.safeParse(sentFeedback ?? undefined)
    if (!feedbackInput.success) throw new Error('Feedback must be text')
    const feedback = feedbackInput.data
    log.info('rpc_respond_permission', { sessionId: ctx.session.sessionId, askingSessionId, questionId, optionId, hasUpdatedPlan: !!updatedPlan, hasFeedback: feedback !== undefined })
    if (!deps.orchestrator.mayAnswer(ctx.session.sessionId, askingSessionId)) return false
    // The session that asks runs on another host: that host holds the request, and answers it as the session's own conversation would.
    const elsewhere = deps.orchestrator.remoteHostFor(ctx.session.sessionId, askingSessionId)
    if (elsewhere) return elsewhere.call('the answer', () => elsewhere.api.answerSessionRequest(askingSessionId, questionId, { kind: 'permission', optionId, updatedPlan, feedback }))
    if (!await mayAnswer(askingSessionId, handlerCtx.principal)) return false
    assertAnswersOnRunSeat(askingSessionId, handlerCtx.actor)
    // A caller may not answer: false. The host does not hold the request now: a typed refusal.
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

  server.register('getPluginCommands', (args, handlerCtx) => {
    const [requestedDirectory, ctx] = args
    // A new chat's composer asks before the chat has a folder. It has no
    // project commands, so they are read where the person's chats live.
    const workingDirectory = requestedDirectory === NEW_CHAT_DIRECTORY ? chatHomeFor(handlerCtx.principal) : requestedDirectory
    if (ctx?.session.workingDirectory === NEW_CHAT_DIRECTORY) {
      ctx.session.workingDirectory = workingDirectory
      ctx.session.projectPath = workingDirectory
    }
    const agentId = agentIdFromContext(ctx)
    return sessionRuntime.history.listPluginCommands(agentId, workingDirectory, ctx, sessionRuntime.commandSeatFor(handlerCtx.actor, agentId))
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

/**
 * A client's prompt with no person it claims (docs/plans/turn-request.md
 * decision 3): the caller is its author, and only the host's suggestion Send
 * names whose suggestion a turn is.
 */
function withoutClaimedPeople(sent: PromptOptions): PromptOptions {
  if (!sent.suggestedBy) return sent
  const options = { ...sent }
  delete options.suggestedBy
  return options
}

/**
 * The policy check of a turn, before anything is queued (plans/030 §6.3). The
 * provider start checks again, so this only makes the refusal early and clear.
 * Runs after `admitTurn`, which decides the session's organization.
 */
async function checkTurnPolicy(ctx: IpcContext): Promise<void> {
  const mode = z.enum(PERMISSION_MODES).optional().parse(ctx.session.permissionMode)
  const organizationId = ctx.session.sessionId ? await organizationOfSession(ctx.session.sessionId) : ctx.session.organizationId ?? LOCAL_ORGANIZATION_ID
  const provider = ctx.session.provider ?? ctx.statusBar.activeAgent
  // The model is checked where the provider starts: Auto routing chooses it later.
  enforce(hostPolicies().forWork(organizationId).runDenial({ mode: mode ?? 'plan', provider }))
}
