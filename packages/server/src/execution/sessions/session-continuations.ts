import type { DatabaseSync } from 'node:sqlite'
import { Readable } from 'node:stream'
import { z } from 'zod'
import type { SessionContinuation, SessionContinuationFailure, SessionContinuationStep, SessionContinuationTarget, SessionContinueRequest } from '@solus/contracts/session-continuation'
import type { AgentId, IpcContext, SessionRunInput, StatusCardState, WireNormalizedEvent } from '@solus/contracts/types'
import { AGENT_BIN, isSessionBusyStatus, SETUP_AGENT_LABELS, type SetupAgent } from '@solus/contracts/types'
import { SESSION_SYNC_SETUP_STEP } from '@solus/contracts/setup-card'
import { sessionSyncEnd } from '@solus/client-core/session-sync-card'
import type { Actor } from '../../admission/actor'
import { getDb } from '../../db'
import { createLogger } from '../../logger'
import { SESSION_BUNDLE_CONTENT_TYPE, SESSION_BUNDLE_ROUTE_PREFIX, type SessionBundleTransfers } from '../../sync/sessions/session-bundle-transfers'
import type { ListedRemoteHost, ReachRequest, RemoteHost, RemoteHosts } from '../orchestration/remote-hosts'
import type { SessionRuntime } from '../session-runtime'

const log = createLogger('SessionContinuations', 'session-continuations.ts')

/** How long the run follows the target's sync before it gives up. */
const SYNC_FOLLOW_MS = 30 * 60_000
/** How long the target list waits for one host's readiness. */
const READINESS_MS = 3_000

/** What holds the session now: a continuation starts only at `idle` (decision 6). */
export type SessionActivity = 'idle' | 'turn' | 'background'

/** What holds a session on this host now, from its run, its status, and its queue. */
export function continuationActivity(rt: Pick<SessionRuntime, 'activeRunRequests' | 'activeSessions' | 'launcher' | 'scheduler'>, sessionId: string): SessionActivity {
  if (rt.activeRunRequests.has(sessionId) || rt.launcher.pendingSetupControllers.has(sessionId)) return 'turn'
  // A queued prompt that the scheduler took runs before its run is registered (a turn a restart continues, a queue drain).
  if (rt.scheduler.requestQueue.isRunning(sessionId)) return 'turn'
  const status = rt.activeSessions.get(sessionId)?.status
  if (status === 'background') return 'background'
  if (status && isSessionBusyStatus(status)) return 'turn'
  // A queued prompt starts the next turn at once.
  return rt.scheduler.queuedPromptsForSession(sessionId).length > 0 ? 'turn' : 'idle'
}

export interface SessionContinuationDeps {
  database?: () => DatabaseSync
  now?: () => number
  activity(sessionId: string): SessionActivity
  /** Writes the live code state of the session to its repository (decision 10). */
  checkpoint(sessionId: string): Promise<void>
  /** The local session repository; null when this host has none. */
  repository(sessionId: string): { repository: string; head: string | null } | null
  bundles: Pick<SessionBundleTransfers, 'start' | 'download'>
  /** The connection to `targetHostId`, dialed as `actor` (decision 5). */
  connect(actor: Actor, targetHostId: string): Promise<RemoteHost | { error: string }>
  /** What the target runs `nextPrompt` with: the session as its last run had it. */
  runInput(sessionId: string): Promise<SessionRunInput>
  /** The note that `hostId` holds a newer copy (decision 14). */
  markNewerCopy(sessionId: string, hostId: string): void
  publish(sessionId: string, continuation: SessionContinuation | null): void
  /** This host's installation id: the target names it as the source. */
  selfHostId(): string
  fetchImpl?: typeof fetch
  syncFollowMs?: number
}

class ContinuationFailure extends Error {
  constructor(readonly reason: SessionContinuationFailure, message: string) { super(message) }
}

const rowSchema = z.object({
  continuation: z.string(),
  actor: z.string(),
  next_prompt: z.string().nullable(),
})

interface Row {
  continuation: SessionContinuation
  actor: Actor
  nextPrompt?: string
}

/**
 * The continuation of each session on its source host (docs/plans/continue-on-another-host.md
 * decisions 4 to 9): one durable row per session. A request while a turn or background
 * work holds the session is `pending` and starts at idle; a prompt after it cancels it.
 * The run takes a checkpoint, pushes the session repository to the target, starts the
 * target's sync, follows it to its end, and writes `continued` or `failed`. A failure
 * leaves the session here, unchanged.
 */
export class SessionContinuations {
  private readonly database: () => DatabaseSync
  private readonly now: () => number
  /** The runs in this process. A row in `continuing` with no run here is one a restart stopped. */
  private readonly running = new Map<string, Promise<void>>()

  constructor(private readonly deps: SessionContinuationDeps) {
    this.database = deps.database ?? getDb
    this.now = deps.now ?? Date.now
  }

  current(sessionId: string): SessionContinuation | null {
    return this.read(sessionId)?.continuation ?? null
  }

  /**
   * Starts a continuation now when the session is idle, else makes it `pending`.
   * Refused while one is `pending` or `continuing`.
   */
  async continue(request: SessionContinueRequest, actor: Actor): Promise<SessionContinuation> {
    const { sessionId, targetHostId } = request
    const existing = this.current(sessionId)
    if (existing?.state === 'pending' || existing?.state === 'continuing') {
      throw new Error(`This session already continues on ${existing.targetLabel}.`)
    }
    if (targetHostId === this.deps.selfHostId()) throw new Error('The session already runs on this host.')
    const remote = await this.deps.connect(actor, targetHostId)
    if ('error' in remote) throw new Error(remote.error)
    const continuation: SessionContinuation = {
      state: 'pending', targetHostId, targetLabel: remote.label, acceptedAt: this.now(),
      ...(request.questionId && { questionId: request.questionId }),
      ...(request.nextPrompt?.trim() && { nextPrompt: request.nextPrompt.trim() }),
    }
    this.write(sessionId, { continuation, actor, nextPrompt: continuation.nextPrompt })
    log.info('continuation_accepted', { sessionId, targetHostId, activity: this.deps.activity(sessionId) })
    this.startIfIdle(sessionId)
    return this.current(sessionId) ?? continuation
  }

  /** Keep it here: cancels a `pending` continuation. */
  cancel(sessionId: string): void {
    const existing = this.current(sessionId)
    if (existing?.state === 'continuing') throw new Error('The session is continuing now. It cannot be kept here.')
    if (existing?.state !== 'pending') return
    this.clear(sessionId)
    log.info('continuation_cancelled', { sessionId })
  }

  /** Clears a `failed` or `continued` row. */
  dismiss(sessionId: string): void {
    const existing = this.current(sessionId)
    if (existing?.state !== 'failed' && existing?.state !== 'continued') return
    this.clear(sessionId)
  }

  /**
   * A prompt for the session arrived here: new instructions win over a `pending`
   * continuation. A prompt while the session is continuing is refused: its turn
   * would split the histories.
   */
  admitPrompt(sessionId: string): void {
    const existing = this.current(sessionId)
    if (existing?.state === 'continuing') throw new Error(`This session is continuing on ${existing.targetLabel}. Send the prompt there.`)
    if (existing?.state !== 'pending') return
    this.clear(sessionId)
    log.info('continuation_cancelled_by_prompt', { sessionId })
  }

  /** The session's status or its queue changed. A `pending` continuation starts when the session is idle. */
  sessionStatusChanged(sessionId: string): void {
    // After the status, the turn's own work goes: its run request, then the next queued prompt.
    setTimeout(() => this.startIfIdle(sessionId), 0).unref?.()
  }

  /** After a restart: a `pending` row of an idle session starts; a `continuing` row starts again. */
  recover(): void {
    const rows = z.object({ session_id: z.string() }).array().parse(this.database().prepare('SELECT session_id FROM session_continuations').all())
    for (const { session_id: sessionId } of rows) {
      const continuation = this.current(sessionId)
      if (continuation?.state === 'continuing') this.start(sessionId)
      else if (continuation?.state === 'pending') this.startIfIdle(sessionId)
    }
  }

  /** Settles when the run of `sessionId` in this process ends. */
  async settled(sessionId: string): Promise<void> {
    await this.running.get(sessionId)
  }

  private startIfIdle(sessionId: string): void {
    if (this.current(sessionId)?.state !== 'pending') return
    if (this.deps.activity(sessionId) !== 'idle') return
    this.start(sessionId)
  }

  private start(sessionId: string): void {
    if (this.running.has(sessionId)) return
    const run = this.run(sessionId).finally(() => this.running.delete(sessionId))
    this.running.set(sessionId, run)
  }

  private async run(sessionId: string): Promise<void> {
    const row = this.read(sessionId)
    if (!row || (row.continuation.state !== 'pending' && row.continuation.state !== 'continuing')) return
    const { targetHostId, targetLabel } = row.continuation
    const step = (next: SessionContinuationStep): void => {
      this.write(sessionId, { ...row, continuation: { state: 'continuing', targetHostId, targetLabel, step: next } })
    }
    try {
      step('checkpoint')
      try { await this.deps.checkpoint(sessionId) }
      catch (error) { throw new ContinuationFailure('commit-failed', `The checkpoint failed: ${(error instanceof Error ? error.message : String(error))}`) }
      step('transfer')
      const remote = await this.deps.connect(row.actor, targetHostId)
      if ('error' in remote) throw new ContinuationFailure('target-unreachable', remote.error)
      const pushed = await this.push(sessionId, remote)
      step('sync')
      await this.syncTarget(sessionId, remote, pushed, row.nextPrompt)
      this.write(sessionId, { ...row, continuation: { state: 'continued', targetHostId, targetLabel, at: this.now() } })
      this.deps.markNewerCopy(sessionId, targetHostId)
      log.info('continuation_continued', { sessionId, targetHostId })
    } catch (error) {
      const reason: SessionContinuationFailure = error instanceof ContinuationFailure ? error.reason : 'failed'
      const message = (error instanceof Error ? error.message : String(error))
      log.info('continuation_failed', { sessionId, targetHostId, reason, message })
      this.write(sessionId, { ...row, continuation: { state: 'failed', targetHostId, targetLabel, reason, message } })
    }
  }

  /** Sends the commits that the target does not have. No `transferId` when it has them all. */
  private async push(sessionId: string, remote: RemoteHost): Promise<{ head: string; transferId?: string }> {
    const storage = this.deps.repository(sessionId)
    if (!storage?.head) throw new ContinuationFailure('no-repository', 'This host has no session repository for the session.')
    const [info] = await this.call(remote, 'its copy of the session', () => remote.api.getSessionInfos([sessionId]))
    const have = info?.head ?? null
    if (have === storage.head) return { head: storage.head }
    const bundle = await this.deps.bundles.start(sessionId, storage.repository, have)
    if (bundle.state === 'current') return { head: storage.head }
    if (bundle.state === 'diverged') throw new ContinuationFailure('diverged', `The copy on ${remote.label} has turns that this host does not have.`)
    if (bundle.state !== 'ready' || !bundle.downloadSecret) throw new ContinuationFailure('no-repository', 'The session bundle could not be made.')
    const receipt = await this.call(remote, 'the push', () => remote.api.sessionRepositoryReceive({ sessionId, size: bundle.size, head: bundle.head }))
    const download = this.deps.bundles.download(bundle.transferId, bundle.downloadSecret, 0)
    if (download.kind !== 'stream') throw new ContinuationFailure('failed', 'The session bundle could not be read.')
    const url = `${remote.httpUrl().replace(/\/+$/, '')}${SESSION_BUNDLE_ROUTE_PREFIX}${encodeURIComponent(receipt.transferId)}`
    let response: Response
    try {
      // SAFETY: `duplex` is a field of Node's fetch that the DOM `RequestInit` type does not list; a stream body needs it.
      response = await (this.deps.fetchImpl ?? fetch)(url, {
        method: 'PUT',
        headers: { authorization: `Bearer ${receipt.uploadSecret}`, 'content-type': SESSION_BUNDLE_CONTENT_TYPE, 'content-length': String(bundle.size) },
        // SAFETY: a file read stream gives only bytes, so its web stream is a stream of Uint8Array.
        body: Readable.toWeb(download.stream) as ReadableStream<Uint8Array>,
        duplex: 'half',
      } as RequestInit)
    } catch (error) {
      download.stream.destroy()
      throw new ContinuationFailure('target-unreachable', `${remote.label} did not take the session: ${(error instanceof Error ? error.message : String(error))}`)
    }
    await response.body?.cancel()
    if (!response.ok) throw new ContinuationFailure('failed', `${remote.label} refused the session bundle with HTTP ${response.status}.`)
    return { head: bundle.head, transferId: receipt.transferId }
  }

  /**
   * Starts the target's sync, as a prompt when the agent named the next step, else
   * as a prepare, and follows it through the target's events to its end (decision 4).
   */
  private async syncTarget(sessionId: string, remote: RemoteHost, pushed: { head: string; transferId?: string }, nextPrompt: string | undefined): Promise<void> {
    const sync = { knownHead: pushed.head, sourceHostId: this.deps.selfHostId(), ...(pushed.transferId && { receivedTransferId: pushed.transferId }) }
    let settle: (outcome: SyncOutcome) => void = () => {}
    const ended = new Promise<SyncOutcome>((resolve) => { settle = resolve })
    const unsubscribe = remote.events.subscribe('session.eventReceived', (payload) => {
      if (payload.sessionId !== sessionId) return
      const outcome = syncOutcomeOf(sessionId, payload.event)
      if (outcome) settle(outcome)
    })
    const stopRewatch = remote.onReconnected(() => { void remote.api.watchSession({ sessionId }).catch(() => {}) })
    const timer = setTimeout(() => settle({ kind: 'failed', reason: 'failed', message: `${remote.label} did not finish its sync in time.` }), this.deps.syncFollowMs ?? SYNC_FOLLOW_MS)
    timer.unref?.()
    try {
      // The watch comes first, so an event of a sync that ends at once is not lost.
      await this.call(remote, 'the session watch', () => remote.api.watchSession({ sessionId }))
      if (nextPrompt) {
        const ctx = promptContextOf(sessionId, await this.deps.runInput(sessionId))
        await this.call(remote, 'the next prompt', () => remote.api.prompt(ctx, { prompt: nextPrompt, promptSource: 'agent', ...sync }))
      } else {
        const prepared = await this.call(remote, 'the sync', () => remote.api.sessionPrepare({ sessionId, ...sync }))
        if (prepared.state === 'current') settle({ kind: 'done' })
      }
      const outcome = await ended
      if (outcome.kind === 'failed') throw new ContinuationFailure(outcome.reason, outcome.message)
    } finally {
      clearTimeout(timer)
      unsubscribe()
      stopRewatch()
      void remote.api.unwatchSession(sessionId).catch(() => {})
    }
  }

  private async call<T>(remote: RemoteHost, what: string, request: () => Promise<T>): Promise<T> {
    try { return await remote.call(what, request) }
    catch (error) { throw new ContinuationFailure('target-unreachable', (error instanceof Error ? error.message : String(error))) }
  }

  private read(sessionId: string): Row | null {
    const raw = this.database().prepare('SELECT continuation, actor, next_prompt FROM session_continuations WHERE session_id = ?').get(sessionId)
    if (!raw) return null
    const row = rowSchema.parse(raw)
    return {
      // SAFETY: only `write` puts this column, from a `SessionContinuation`.
      continuation: JSON.parse(row.continuation) as SessionContinuation,
      // SAFETY: only `write` puts this column, from an `Actor`.
      actor: JSON.parse(row.actor) as Actor,
      ...(row.next_prompt !== null && { nextPrompt: row.next_prompt }),
    }
  }

  private write(sessionId: string, row: Row): void {
    this.database().prepare(`INSERT INTO session_continuations (session_id, continuation, actor, next_prompt, updated_at) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(session_id) DO UPDATE SET continuation = excluded.continuation, actor = excluded.actor, next_prompt = excluded.next_prompt, updated_at = excluded.updated_at`)
      .run(sessionId, JSON.stringify(row.continuation), JSON.stringify(row.actor), row.nextPrompt ?? null, this.now())
    this.deps.publish(sessionId, row.continuation)
  }

  private clear(sessionId: string): void {
    this.database().prepare('DELETE FROM session_continuations WHERE session_id = ?').run(sessionId)
    this.deps.publish(sessionId, null)
  }
}

type SyncOutcome = { kind: 'done' } | { kind: 'failed'; reason: SessionContinuationFailure; message: string }

/** The end of the target's sync in one of its events; null while it runs. */
function syncOutcomeOf(sessionId: string, event: WireNormalizedEvent): SyncOutcome | null {
  // A provider that starts means the sync setup before it ended.
  if (event.type === 'status_change' && event.status === 'running') return { kind: 'done' }
  if (event.type !== 'status_card') return null
  const card: StatusCardState = event.card
  // The `session-sync-<id>` card of a prepare, or the `sync` setup step of the turn that `nextPrompt` started (decision 13).
  const end = sessionSyncEnd(card, sessionId)
  if (end === 'done') return { kind: 'done' }
  if (end !== 'error') return null
  const step = card.steps?.find((entry) => entry.id === SESSION_SYNC_SETUP_STEP.id)
  return { kind: 'failed', reason: card.syncFailureReason ?? 'failed', message: step?.detail ?? failedDetail(card) }
}

function failedDetail(card: StatusCardState): string {
  return card.steps?.find((entry) => entry.status === 'error')?.detail ?? card.title
}

/** The context that the target runs `nextPrompt` with. Its sync setup gives the turn its folder there. */
export function promptContextOf(sessionId: string, input: SessionRunInput): IpcContext {
  return {
    session: {
      sessionId, provider: input.provider, agentSessionId: input.agentSessionId, status: 'idle',
      workingDirectory: input.workingDirectory, projectPath: input.projectPath, codebaseId: input.codebaseId ?? null,
      preferredModel: input.preferredModel, reasoningEffort: input.reasoningEffort, contextWindow: input.contextWindow,
      fastMode: input.fastMode, permissionMode: input.permissionMode, gitContext: input.gitContext,
      worktreeBaseBranch: input.worktreeBaseBranch, worktreeRepositories: input.worktreeRepositories ?? null, readOnlyReason: null,
    },
    statusBar: {
      workingDirectory: input.workingDirectory, activeAgent: input.provider, permissionMode: input.permissionMode,
      model: input.model, reasoningEffort: input.reasoningEffort, defaultReasoningEffort: input.reasoningEffort,
      reasoningLevels: [input.reasoningEffort], supportsFastMode: false, fastMode: input.fastMode,
      contextWindows: input.contextWindow ? [input.contextWindow] : [],
    },
  }
}

const OS_OF_PLATFORM = new Map<string, SessionContinuationTarget['os']>([['darwin', 'macos'], ['win32', 'windows'], ['linux', 'linux']])

/** A disabled target's reason, in the words every client shows on its row: "Offline", "Not reachable", or "{Agent} not signed in". */
const REASON_OF_STATUS = {
  'unreachable': 'Offline',
  'auth-required': 'Not reachable',
  'not-ready': 'Offline',
  'not-paired': 'Not reachable',
} as const satisfies Record<Exclude<ListedRemoteHost['status'], 'online'>, string>

/**
 * The hosts the session can continue on, as this host reaches them for the caller
 * (decision 5): each with its operating system and, when it cannot take the
 * session, the reason in words.
 */
export async function continuationTargets(
  hosts: Pick<RemoteHosts, 'summaries' | 'connectTo'>,
  reach: ReachRequest,
  provider: AgentId | null,
  selfHostId: string,
): Promise<SessionContinuationTarget[]> {
  const listed = (await hosts.summaries(reach)).filter((host) => host.installationId !== selfHostId)
  const agent = provider ? AGENT_BIN[provider] : undefined
  return Promise.all(listed.map(async (host): Promise<SessionContinuationTarget> => {
    const target: SessionContinuationTarget = { hostId: host.installationId, label: host.name, os: null, reason: null }
    if (host.status !== 'online') return { ...target, reason: REASON_OF_STATUS[host.status] }
    const remote = await hosts.connectTo(reach, host.installationId)
    if ('error' in remote) return { ...target, reason: 'Not reachable' }
    const readiness = await within(remote.call('its readiness', () => remote.api.setupHostReadiness()), READINESS_MS).catch(() => null)
    if (!readiness) return target
    const os = OS_OF_PLATFORM.get(readiness.platform) ?? null
    const setupAgent = setupAgentOf(agent)
    const state = setupAgent ? readiness.agents[setupAgent] : null
    if (!setupAgent || !state || state.signedIn) return { ...target, os }
    const label = SETUP_AGENT_LABELS[setupAgent]
    return { ...target, os, reason: state.installed ? `${label} not signed in` : `${label} not installed` }
  }))
}

function setupAgentOf(binary: string | undefined): SetupAgent | null {
  return binary === 'claude' || binary === 'codex' || binary === 'agy' ? binary : null
}

function within<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  return Promise.race([work, new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('Timed out.')), ms) })])
    .finally(() => clearTimeout(timer))
}
