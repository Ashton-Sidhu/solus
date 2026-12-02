import { cp, mkdir, mkdtemp, rm } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Actor } from '../../admission/actor'
import type { Principal } from '../../admission/principal'
import type { StatusCardState, StatusCardStepStatus, StatusCardSubstep, AgentId, DispatchRepository, GitCheckout, PromptOptions } from '@solus/contracts/types'
import { agentIdSchema, encodePathAsFolder } from '@solus/contracts/types'
import type { SessionPrepareRequest, SessionPrepareResult, SessionSyncFailure } from '@solus/contracts/rpc'
import { getDb } from '../../db'
import { getSessionRecord, upsertOwnSessionRecord } from '../../data/sessions/session-records'
import { readSessionStorage } from '../../data/sessions/session-storage'
import { existingDispatchCheckout } from '../../project-config/dispatch-checkouts'
import { projectsRootFor, chatFolderFor } from '../../workspace'
import { restoreSessionCode, CodeRestoreError } from '../../git/session-code-restore'
import { writeMissingCopiedFiles } from '../../git/worktree-include'
import { runAsync } from '../../git/exec'
import { createLogger } from '../../logger'
import { checkpointIsNewer, lastHeadOf, workingRepositoryOf, type SessionManifest, type SessionManifestRepository, type SessionManifestUnchangedMember } from '../../sync/sessions/session-manifest'
import { createRestoredSessionWorktree } from '../../git/worktree-manager'
import { NO_REMOTE_DETAIL } from './dispatch-codebase'
import { SessionBundleDivergedError, SessionRepositories, sessionRepositoryName, type SessionRepository } from '../../sync/sessions/session-repository'
import { SeatRequiredError } from '../seats/seat-manager'
import type { TurnSeat } from '../seats/seat-manager'
import type { PrepareDispatchCheckout } from './dispatch-repository'
import type { SessionRuntime } from '../session-runtime'

const log = createLogger('SessionSync', 'session-sync.ts')

/** The sub-steps of the `sync` setup step (`SESSION_SYNC_SETUP_STEP`), in order. */
const SYNC_STEPS = [
  { id: 'fetch', label: 'Fetching session repository' },
  { id: 'preflight', label: 'Checking provider' },
  { id: 'checkout', label: 'Restoring code' },
  { id: 'thread', label: 'Importing thread files' },
  { id: 'records', label: 'Adopting session records' },
] as const
type Step = typeof SYNC_STEPS[number]['id']

export type SourceBundle =
  | { state: 'ready'; repositoryPath: string; head: string; source?: 'cloud' | 'host' | 'push' }
  | { state: 'current' | 'diverged' | 'no-repository' | 'commit-failed' }

/** What a host asks a source of a session repository for. */
export interface SessionSourceRequest {
  sessionId: string
  /** The head of the local copy; null when this host has none. */
  have: string | null
  /** The head the client named; null when it named none. */
  wantedHead: string | null
  /** The host to pull from: the newer copy note's host, else the last run host the client named. */
  sourceHostId: string | undefined
  /** Where the source writes what it fetched. */
  outFile: string
  signal: AbortSignal
  actor: Actor
}

/** A place a session repository comes from: the cloud copy or the last run host. */
export type SessionSource = (request: SessionSourceRequest) => Promise<SourceBundle>

/** What a host needs to make itself current: the prepare request, or the options of a prompt. */
export interface SessionSyncRequest {
  sessionId: string
  knownHead: string | null
  sourceHostId?: string
  receivedTransferId?: string
  /** The project's repository, when the client named one: a host with no checkout clones it. */
  repository?: DispatchRepository
}

/** Where the session is on this host after a sync that changed it. */
export interface SyncedSession {
  head: string
  cwd: string
  projectRoot: string | null
  checkout: GitCheckout | null
  provider: AgentId
  threadId: string
  /** The project folder of the session on its last host, when it differs from here. */
  pathNote?: { from: string; to: string }
}

export type SessionSyncResult =
  | { state: 'current'; head: string | null; synced?: SyncedSession }
  | { state: 'failed'; reason: SessionSyncFailure; message: string }

export class SessionSyncError extends Error {
  constructor(readonly reason: SessionSyncFailure, message: string) { super(message) }
}

export interface SessionSyncDeps {
  repositories: SessionRepositories
  providerInstalled(provider: AgentId): Promise<boolean>
  /** The cloud copy, else the host the request names. */
  fetchBundle: SessionSource
  /** The bundle file of a push this host received; null when it has none with that id for the session. */
  receivedBundle?(transferId: string, sessionId: string): string | null
  /** Tell the host this sync pulled from that this host has the newer copy now. Best effort. */
  sessionNewerCopy?(sourceHostId: string, sessionId: string, actor: Actor): Promise<void>
  prepareCheckout: PrepareDispatchCheckout
  claimSession?: (sessionId: string, principal: Principal, isProject: boolean) => Promise<void>
  /** Make a restored member a folder of the session on this host. */
  adoptFolder?: (sessionId: string, path: string, actor: Actor) => Promise<void>
}

/** A change of the sub-steps, for the card that shows the sync. */
export type SyncProgress = (substeps: StatusCardSubstep[], failure?: SessionSyncFailure) => void

/**
 * Makes one host current for a session (docs/plans/continue-on-another-host.md
 * decision 13). A turn that needs it runs it as its `sync` setup step
 * (`run-launcher.ts`); `sessionPrepare` runs it only to warm a host. Two syncs
 * of one session run one after the other: the second finds the host current.
 */
export class SessionSync {
  /** The last sync of each session, which the next one waits for. */
  private readonly tails = new Map<string, Promise<unknown>>()
  /** The syncs that `prepare` started, so Stop can end them. */
  private readonly warmups = new Map<string, { id: string; controller: AbortController }>()

  constructor(private readonly rt: SessionRuntime, private readonly deps: SessionSyncDeps) {}

  localHead(sessionId: string): string | null {
    return readSessionStorage(sessionId)?.head ?? null
  }

  /**
   * Note that another host has a newer copy of the session (docs/plans/continue-on-another-host.md
   * decision 14): this host served or pushed it there. A prompt here syncs from that host first.
   * A host with no copy of the session keeps no note.
   */
  markNewerCopy(sessionId: string, hostId: string): void {
    getDb().prepare('UPDATE session_storage SET newer_copy_host_id = ? WHERE session_id = ?').run(hostId, sessionId)
  }

  /** The host with a newer copy of the session; null when this host has no note. */
  newerCopyOf(sessionId: string): string | null {
    return readSessionStorage(sessionId)?.newerCopyHostId ?? null
  }

  /** Whether a turn with these options must sync first: a pushed file, the newer copy note, or a head this host does not have. */
  isBehind(sessionId: string, options: Pick<PromptOptions, 'knownHead' | 'receivedTransferId'>): boolean {
    if (options.receivedTransferId || this.newerCopyOf(sessionId)) return true
    return !!options.knownHead && options.knownHead !== this.localHead(sessionId)
  }

  /** Warm this host before a prompt. The prompt itself syncs as its own setup when the host is still behind. */
  prepare(request: SessionPrepareRequest, actor: Actor, deviceId?: string): SessionPrepareResult {
    const { sessionId } = request
    if (!this.isBehind(sessionId, request)) return { state: 'current', head: this.localHead(sessionId) }
    if (!this.warmups.has(sessionId)) {
      const warmup = { id: crypto.randomUUID(), controller: new AbortController() }
      this.warmups.set(sessionId, warmup)
      void this.sync(request, actor, deviceId, warmup.controller.signal, this.warmupCard(sessionId, request.sourceHostId))
        .finally(() => { if (this.warmups.get(sessionId) === warmup) this.warmups.delete(sessionId) })
    }
    return { state: 'started' }
  }

  stopTarget(sessionId: string): string | undefined {
    return this.warmups.get(sessionId)?.id
  }

  /** Stop a sync that `prepare` started. False when none runs. */
  stopWarmup(sessionId: string): boolean {
    const controller = this.warmups.get(sessionId)?.controller
    if (!controller) return false
    controller.abort(new Error('Interrupted'))
    return true
  }

  /** Make this host current for the session. It never throws: a failure is its result. */
  async sync(request: SessionSyncRequest, actor: Actor, deviceId: string | undefined, signal: AbortSignal, progress: SyncProgress): Promise<SessionSyncResult> {
    const { sessionId } = request
    const previous = this.tails.get(sessionId)
    const run = (async () => {
      await previous?.catch(() => {})
      return this.run(request, actor, deviceId, signal, progress)
    })()
    this.tails.set(sessionId, run)
    try {
      return await run
    } finally {
      if (this.tails.get(sessionId) === run) this.tails.delete(sessionId)
    }
  }

  /** The card of a sync that `prepare` started: no turn owns it. */
  private warmupCard(sessionId: string, sourceHostId: string | undefined): SyncProgress {
    return (substeps, failure) => {
      const isDone = substeps.every((substep) => substep.status === 'done' || substep.status === 'skipped' || substep.status === 'warning')
      const card: StatusCardState = {
        id: `session-sync-${sessionId}`, title: failure ? 'Session sync failed' : isDone ? 'Session ready' : `Syncing from ${sourceHostId ?? 'another host'}…`,
        icon: 'server', status: failure ? 'error' : isDone ? 'done' : 'active', steps: substeps.map((substep) => ({ ...substep })),
      }
      if (failure) card.syncFailureReason = failure
      this.rt.publish(sessionId, { type: 'status_card', card })
    }
  }

  // The ordered sync owns its cleanup across all five stages.
  // eslint-disable-next-line complexity
  private async run(request: SessionSyncRequest, actor: Actor, deviceId: string | undefined, signal: AbortSignal, progress: SyncProgress): Promise<SessionSyncResult> {
    const { sessionId } = request
    const substeps: StatusCardSubstep[] = SYNC_STEPS.map((step) => ({ ...step, status: 'pending' }))
    const set = (step: Step, status: StatusCardStepStatus, detail?: string, failure?: SessionSyncFailure): void => {
      const substep = substeps.find((entry) => entry.id === step)!
      const at = Date.now()
      substep.status = status
      if (status === 'active') substep.startedAt ??= at
      else if (substep.startedAt !== undefined) substep.endedAt = at
      if (detail) substep.detail = detail
      progress(substeps.map((entry) => ({ ...entry })), failure)
      log.info('session_sync_step', { sessionId, step, status })
    }
    const scratch = await mkdtemp(join(tmpdir(), 'solus-session-sync-'))
    const local = readSessionStorage(sessionId)
    const stagingRoot = join(scratch, 'repositories')
    const sourceHostId = this.newerCopyOf(sessionId) ?? request.sourceHostId
    let currentStep: Step = 'fetch'
    const newWorktrees: Array<{ projectRoot: string; path: string }> = []
    try {
      // The manifest is in the source bundle. Nothing local changes before it is read.
      set('fetch', 'active')
      signal.throwIfAborted()
      const fetched = await this.fetch(request, sourceHostId, local?.head ?? null, join(scratch, 'source.bundle'), signal, actor)
      signal.throwIfAborted()
      if (fetched.state === 'current' && local?.head) {
        clearNewerCopy(sessionId)
        for (const step of SYNC_STEPS.slice(1)) substeps.find((entry) => entry.id === step.id)!.status = 'skipped'
        set('fetch', 'done')
        return { state: 'current', head: local.head }
      }
      // Where the bytes came from: a pushed file, the cloud copy, or a host this one dialed.
      if (fetched.state === 'ready') log.info('session_sync_fetched', { sessionId, source: fetched.source, sourceHostId: fetched.source === 'host' ? sourceHostId ?? null : null })
      if (fetched.state !== 'ready') throw new SessionSyncError(fetched.state === 'diverged' ? 'diverged' : fetched.state === 'commit-failed' ? 'commit-failed' : 'no-repository', `The source returned ${fetched.state}.`)
      const repository = local?.repository ?? sessionRepositoryName('staging', sessionId)
      const staged = new SessionRepositories(stagingRoot).named(repository, signal)
      const localPath = this.deps.repositories.named(repository).path
      if (existsSync(localPath)) {
        await mkdir(stagingRoot, { recursive: true })
        await cp(localPath, staged.path, { recursive: true })
      }
      const wasRefused = !!readSessionStorage(sessionId)?.pushRefusedHead && fetched.source === 'cloud'
      const head = await staged.fetchBundle(fetched.repositoryPath, wasRefused)
      const manifest = await staged.readManifest(head).catch((error) => {
        throw new SessionSyncError('failed', `The session repository has a manifest this host cannot read: ${error instanceof Error ? error.message : String(error)}`)
      })
      if (manifest.session.id !== sessionId) throw new SessionSyncError('diverged', 'The bundle names another session.')
      if (local && repository !== sessionRepositoryName(manifest.session.organizationId, sessionId)) throw new SessionSyncError('diverged', 'The bundle names another organization.')
      set('fetch', 'done')

      currentStep = 'preflight'
      set('preflight', 'active')
      signal.throwIfAborted()
      const active = manifest.lineage.at(-1) ?? manifest.threads.at(-1)
      if (!active) throw new SessionSyncError('failed', 'The session has no thread.')
      const seats = await this.preflight(manifest, actor)
      signal.throwIfAborted()
      set('preflight', 'done')

      currentStep = 'checkout'
      set('checkout', 'active')
      signal.throwIfAborted()
      const working = workingRepositoryOf(manifest)
      let cwd = working ? '' : chatFolderFor(sessionId, actor.principal)
      let projectRoot: string | null = null
      let gitCheckout: GitCheckout | null = null
      const previousManifest = local?.head ? await this.deps.repositories.named(local.repository, signal).readManifest(local.head).catch(() => null) : null
      const members: string[] = []
      // The working repository first: a member that cannot be restored must not leave the session without its own.
      for (const entry of [...manifest.repositories].sort((a, b) => Number(b.working) - Number(a.working))) {
        const root = await this.checkoutOf(entry, request, actor, deviceId, signal)
        if (!root) {
          if (entry.working) throw new SessionSyncError('no-project-checkout', 'This host has no checkout of the project.')
          throw new SessionSyncError('code-restore', `This host cannot copy ${entry.name}: it has no remote and no bundle of its history.`)
        }
        const restored = await this.restore(manifest, entry, staged, root, join(scratch, `code-${entry.name}`), signal, sessionId,
          entry.working ? await this.previousWorktree(sessionId, manifest.session.organizationId, previousManifest, entry.name, !!local?.head) : undefined)
        if (!restored.reusedWorktree) newWorktrees.push({ projectRoot: root, path: restored.worktreePath })
        if (entry.working) {
          projectRoot = root
          cwd = restored.worktreePath
          gitCheckout = restored.checkout
          if (request.repository?.files?.length) await writeMissingCopiedFiles(cwd, request.repository.files)
        } else {
          members.push(restored.worktreePath)
        }
      }
      // A member the session never changed is copied from its remote at the commit it had (decision 11).
      // One that cannot be is a warning row: the session goes on without it.
      for (const member of manifest.unchangedMembers) {
        const copied = await this.copyUnchanged(member, sessionId, actor, deviceId, signal)
        if (copied.made) newWorktrees.push(copied.made)
        if (copied.path) members.push(copied.path)
        if (copied.warning) {
          substeps.splice(substeps.findIndex((entry) => entry.id === 'thread'), 0, { id: `member:${member.name}`, label: member.name, status: 'warning', detail: copied.warning })
          log.info('session_sync_member_warning', { sessionId, member: member.name, warning: copied.warning })
        }
      }
      signal.throwIfAborted()
      set('checkout', 'done')

      currentStep = 'thread'
      set('thread', 'active')
      signal.throwIfAborted()
      await this.importThreads(manifest, staged, head, scratch, cwd, seats, wasRefused, signal)
      signal.throwIfAborted()
      set('thread', 'done')

      currentStep = 'records'
      set('records', 'active')
      signal.throwIfAborted()
      await this.deps.claimSession?.(sessionId, actor.principal, !!projectRoot)
      signal.throwIfAborted()
      const workingHead = working ? lastHeadOf(manifest, working.name) : null
      await upsertOwnSessionRecord({
        sessionId, provider: providerOf(active.provider), projectPath: encodePathAsFolder(cwd), cwd, projectRoot,
        title: manifest.session.title ?? null, model: manifest.session.model ?? null,
        reasoningEffort: manifest.session.reasoningEffort ?? null,
        startedBy: manifest.session.startedBy ?? null,
        parentSessionId: manifest.session.parentSessionId ?? null, rootSessionId: manifest.session.rootSessionId ?? null,
        isWorktree: !!projectRoot, branch: workingHead?.branch ?? null,
        lastActivityAt: manifest.turns.at(-1)?.endedAt ?? Date.now(),
      }, { bornSettled: true })
      if (manifest.session.permissionMode) this.rt.sessionPermissionModes.set(sessionId, manifest.session.permissionMode)
      for (const path of members) {
        await this.deps.adoptFolder?.(sessionId, path, actor).catch((error) => log.warn('session_sync_member_adopt_failed', { sessionId, path, error: error instanceof Error ? error.message : String(error) }))
      }
      signal.throwIfAborted()
      const finalRepository = local?.repository ?? sessionRepositoryName(manifest.session.organizationId, sessionId)
      await this.deps.repositories.named(finalRepository, signal).fetchBundle(fetched.repositoryPath, wasRefused)
      getDb().prepare('INSERT INTO session_storage (session_id, repository, head, turn_count) VALUES (?, ?, ?, ?) ON CONFLICT(session_id) DO UPDATE SET head = excluded.head, turn_count = excluded.turn_count')
        .run(sessionId, finalRepository, head, manifest.turns.length)
      // A fetched cloud head is already pushed, with all the bytes of its history.
      if (fetched.source === 'cloud') {
        const pushedBytes = await this.deps.repositories.named(finalRepository, signal).newObjectBytes(null, head)
        getDb().prepare('UPDATE session_storage SET pushed_head = ?, reported_head = ?, pushed_bytes = ?, push_refused_head = NULL, push_error_reason = NULL WHERE session_id = ?').run(head, head, pushedBytes, sessionId)
      }
      clearNewerCopy(sessionId)
      if (gitCheckout) this.rt.sessionCheckouts.setSessionGitEnvironment(sessionId, cwd, gitCheckout)
      // The source keeps running only what it ran before: it holds a note that this host is newer now.
      if (fetched.source === 'host' && sourceHostId) {
        void this.deps.sessionNewerCopy?.(sourceHostId, sessionId, actor).catch((error) => log.warn('session_newer_copy_report_failed', { sessionId, sourceHostId, error: error instanceof Error ? error.message : String(error) }))
      }
      set('records', 'done')
      const synced: SyncedSession = { head, cwd, projectRoot, checkout: gitCheckout, provider: providerOf(active.provider), threadId: active.threadId }
      if (manifest.lastProjectRoot && manifest.lastProjectRoot !== (projectRoot ?? cwd)) synced.pathNote = { from: manifest.lastProjectRoot, to: projectRoot ?? cwd }
      return { state: 'current', head, synced }
    } catch (error) {
      const reason: SessionSyncFailure = signal.aborted ? 'interrupted' : error instanceof SessionSyncError ? error.reason : error instanceof SessionBundleDivergedError ? 'diverged' : error instanceof CodeRestoreError ? 'code-restore' : 'failed'
      const message = error instanceof Error ? error.message : String(error)
      set(currentStep, 'error', message, reason)
      for (const made of newWorktrees) await runAsync('git', ['worktree', 'remove', '--force', made.path], made.projectRoot).catch(() => {})
      log.info('session_sync_failed', { sessionId, reason, message })
      return { state: 'failed', reason, message }
    } finally {
      await rm(scratch, { recursive: true, force: true })
    }
  }

  /** The bundle of the sync: a pushed file this host received, else the cloud copy or the host that has the newer copy. */
  private async fetch(request: SessionSyncRequest, sourceHostId: string | undefined, have: string | null, outFile: string, signal: AbortSignal, actor: Actor) {
    const { sessionId, receivedTransferId } = request
    if (!receivedTransferId) return this.deps.fetchBundle({ sessionId, have, wantedHead: request.knownHead, sourceHostId, outFile, signal, actor })
    const path = this.deps.receivedBundle?.(receivedTransferId, sessionId) ?? null
    if (!path) throw new SessionSyncError('no-repository', 'The pushed session is not on this host.')
    return { state: 'ready' as const, repositoryPath: path, head: '', source: 'push' as const }
  }

  /** Each provider of the session's threads can take its thread here, and the person has a seat for it. */
  private async preflight(manifest: SessionManifest, actor: Actor): Promise<Map<AgentId, TurnSeat | null>> {
    const active = manifest.lineage.at(-1) ?? manifest.threads.at(-1)!
    const metadata = this.rt.getMetadataFor(providerOf(active.provider))
    if (!metadata) throw new SessionSyncError('provider-unavailable', `The ${active.provider} provider is not installed on this host.`)
    const model = manifest.session.model
    if (model && metadata.models?.length && !metadata.models.some((entry) => entry.id === model) && !metadata.modelProfiles?.[model]) {
      throw new SessionSyncError('model-unavailable', `The ${model} model is not available on this host.`)
    }
    const seats = new Map<AgentId, TurnSeat | null>()
    for (const thread of manifest.threads) {
      const provider = providerOf(thread.provider)
      if (seats.has(provider)) continue
      const threadMetadata = this.rt.getMetadataFor(provider)
      if (!threadMetadata || threadMetadata.available === false || !await this.deps.providerInstalled(provider) || !this.rt.backendFor(provider).importThread) {
        throw new SessionSyncError('provider-unavailable', `The ${provider} provider is not installed on this host.`)
      }
      try { seats.set(provider, await this.rt.seatForTurn(actor, provider)) }
      catch (error) { if (error instanceof SeatRequiredError) throw new SessionSyncError('seat-required', error.message); throw error }
    }
    return seats
  }

  /**
   * The checkout of a repository on this host: the one it has, else a clone of
   * the project the client named, else a clone of its remote. A repository with
   * no remote starts empty: its bundles carry its whole history.
   */
  private async checkoutOf(entry: SessionManifestRepository, request: SessionSyncRequest, actor: Actor, deviceId: string | undefined, signal: AbortSignal): Promise<string | null> {
    const existing = entry.repositoryKey ? existingDispatchCheckout(projectsRootFor(actor.principal), entry.repositoryKey) : null
    if (existing) return existing
    const repository = entry.working && request.repository ? request.repository : entry.remoteUrl ? { cloneUrl: entry.remoteUrl } : null
    if (repository) return this.deps.prepareCheckout(repository, { principal: actor.principal, deviceId }, { signal, onOutput: () => {} }, 'repository')
    if (entry.working) return null
    // A member with no remote gets a repository of its own on this host, next to the clones. Its
    // folder stays on an unborn branch of its own, so the session's worktree can take any branch.
    const root = join(projectsRootFor(actor.principal), `${entry.name}-${request.sessionId.slice(0, 8)}`)
    if (!existsSync(join(root, '.git'))) {
      await mkdir(root, { recursive: true })
      await runAsync('git', ['init', '--quiet', '--initial-branch=solus/unborn', root], root, { signal })
    }
    return root
  }

  /**
   * A copy of a member the session never changed, in a worktree of its own at the
   * commit the member had: the checkout this host has (fetched), else a clone of
   * its remote. A commit that the remote does not have gives the tip of its branch
   * and a warning. A member with no remote stays on its host.
   */
  private async copyUnchanged(member: SessionManifestUnchangedMember, sessionId: string, actor: Actor, deviceId: string | undefined, signal: AbortSignal): Promise<{ path?: string; made?: { projectRoot: string; path: string }; warning?: string }> {
    const existing = member.repositoryKey ? existingDispatchCheckout(projectsRootFor(actor.principal), member.repositoryKey) : null
    if (!existing && !member.remoteUrl) return { warning: NO_REMOTE_DETAIL }
    let root: string
    try {
      root = existing ?? await this.deps.prepareCheckout({ cloneUrl: member.remoteUrl! }, { principal: actor.principal, deviceId }, { signal, onOutput: () => {} }, 'repository')
      if (existing && member.remoteUrl) await runAsync('git', ['fetch', '--quiet', 'origin'], root, { signal }).catch(() => {})
    } catch (error) {
      signal.throwIfAborted()
      return { warning: `Copy failed: ${error instanceof Error ? error.message : String(error)}` }
    }
    const { sha, warning } = await unchangedCommitIn(root, member, signal)
    if (!sha) return { path: root, warning }
    // A branch of this host at another commit is not moved: the session gets a branch of its own.
    const local = member.branch ? await commitIn(root, `refs/heads/${member.branch}`, signal) : null
    const branch = member.branch && (!local || local === sha) ? member.branch : `solus/session-${sessionId}`
    try {
      const checkout = await createRestoredSessionWorktree(root, sessionId, branch, sha, undefined, signal)
      return { path: checkout.worktreePath!, made: { projectRoot: root, path: checkout.worktreePath! }, warning }
    } catch (error) {
      signal.throwIfAborted()
      return { path: root, warning: `Checkout failed: ${error instanceof Error ? error.message : String(error)}` }
    }
  }

  /** The worktree and the tree the working repository had after the last sync to this host. */
  private async previousWorktree(sessionId: string, organizationId: string, previousManifest: SessionManifest | null, name: string, hasLocalHead: boolean): Promise<{ path: string; treeSha: string } | undefined> {
    const previousCode = previousManifest ? lastTreeOf(previousManifest, name) : null
    if (!previousCode) return undefined
    const previousCheckout = this.rt.sessionCheckouts.getGitContext(sessionId)
    const previousRecord = hasLocalHead ? await getSessionRecord(organizationId, sessionId) : null
    const path = previousCheckout?.worktreePath ?? previousRecord?.cwd
    return path ? { path, treeSha: previousCode } : undefined
  }

  /** Restore one repository from its bundles: each turn's, then the checkpoint's when it is newer than the last turn. */
  private async restore(manifest: SessionManifest, entry: SessionManifestRepository, staged: SessionRepository, projectRoot: string, scratch: string, signal: AbortSignal, sessionId: string, previousWorktree: { path: string; treeSha: string } | undefined) {
    const captures = manifest.turns.flatMap((turn) => turn.code.filter((code) => code.repository === entry.name))
    const checkpoint = checkpointIsNewer(manifest) ? manifest.checkpoint!.code.find((code) => code.repository === entry.name) : undefined
    const lastHead = lastHeadOf(manifest, entry.name)
    if (!lastHead?.sha || !lastHead.branch) throw new SessionSyncError('code-restore', `${entry.name} has no branch tip to restore.`)
    await mkdir(scratch, { recursive: true })
    const bundleFiles: string[] = []
    for (const bundle of [...captures, ...checkpoint ? [checkpoint] : []].map((capture) => capture.bundle)) {
      if (bundle?.kind === 'too-large' || bundle?.kind === 'failed') throw new SessionSyncError('code-restore', `A code bundle of ${entry.name} is unavailable.`)
      if (bundle?.kind !== 'stored') continue
      if (!await staged.hasCodeBundle(bundle.sha256)) throw new SessionSyncError('code-restore', `A code bundle of ${entry.name} is missing.`)
      const file = join(scratch, `${bundleFiles.length}.bundle`)
      await staged.writeCodeBundle(bundle.sha256, file)
      bundleFiles.push(file)
    }
    return restoreSessionCode({
      projectRoot, sessionId, bundleFiles, baseSha: entry.baseSha,
      snapshots: captures.flatMap((capture) => capture.snapshots),
      branch: lastHead.branch, headSha: lastHead.sha, ownsWorktree: entry.ownsWorktree,
      sessionPaths: entry.sessionPaths.sessionChangedFiles, checkpointTreeSha: checkpoint?.treeSha, signal, previousWorktree,
    })
  }

  private async importThreads(manifest: SessionManifest, staged: SessionRepository, head: string, scratch: string, cwd: string, seats: Map<AgentId, TurnSeat | null>, wasRefused: boolean, signal: AbortSignal): Promise<void> {
    for (const member of manifest.lineage.length ? manifest.lineage : manifest.threads) {
      const provider = providerOf(member.provider)
      const thread = manifest.threads.find((entry) => entry.threadId === member.threadId)
      if (!thread) throw new SessionSyncError('failed', `Thread ${member.threadId} is missing from the manifest.`)
      const files = []
      for (const file of thread.files) {
        const path = join(scratch, `thread-${files.length}-${member.threadId}`)
        await staged.writeThreadFile(head, member.threadId, file, path)
        files.push({ relativePath: file.relativePath, path, whole: file.whole })
      }
      const backend = this.rt.backendFor(provider)
      if (!backend.importThread) throw new SessionSyncError('provider-unavailable', `${provider} cannot import its thread.`)
      const result = await backend.importThread({ sessionId: manifest.session.id, threadId: member.threadId, files, cwd, signal, seat: seats.get(provider) ?? undefined, replaceConflicts: wasRefused })
      if (result.files.some((file) => file.status === 'conflict')) throw new SessionSyncError('thread-conflict', `Thread ${member.threadId} differs on this host.`)
    }
  }
}

/** The commit of an unchanged member to check out in `root`: its own, else the tip of its branch with a warning. */
async function unchangedCommitIn(root: string, member: SessionManifestUnchangedMember, signal: AbortSignal): Promise<{ sha: string | null; warning?: string }> {
  if (member.headSha && await commitIn(root, member.headSha, signal)) return { sha: member.headSha }
  const short = member.headSha?.slice(0, 7) ?? 'of the member'
  const tip = member.branch ? await commitIn(root, `refs/remotes/origin/${member.branch}`, signal) ?? await commitIn(root, `refs/heads/${member.branch}`, signal) : null
  return tip
    ? { sha: tip, warning: `Commit ${short} is not on the remote. It uses the tip of ${member.branch}.` }
    : { sha: null, warning: `Commit ${short} is not on the remote. The member stays as this host has it.` }
}

/** The commit `revision` names in `root`; null when the repository does not have it. */
async function commitIn(root: string, revision: string, signal: AbortSignal): Promise<string | null> {
  return runAsync('git', ['rev-parse', '--verify', '--quiet', `${revision}^{commit}`], root, { signal }).then((sha) => sha || null, () => null)
}

/** This host is current: its newer copy note goes. */
function clearNewerCopy(sessionId: string): void {
  getDb().prepare('UPDATE session_storage SET newer_copy_host_id = NULL WHERE session_id = ?').run(sessionId)
}

/** The provider a manifest names, when this release knows it. */
function providerOf(name: string): AgentId {
  const parsed = agentIdSchema.safeParse(name)
  if (!parsed.success) throw new SessionSyncError('provider-unavailable', `The ${name} provider is not supported on this host.`)
  return parsed.data
}

/** The tree a repository had at the last capture of `manifest`. */
function lastTreeOf(manifest: SessionManifest, name: string): string | null {
  const checkpoint = checkpointIsNewer(manifest) ? manifest.checkpoint!.code.find((code) => code.repository === name) : undefined
  if (checkpoint) return checkpoint.treeSha
  return manifest.turns.flatMap((turn) => turn.code.filter((code) => code.repository === name)).flatMap((code) => code.snapshots).at(-1)?.toTreeSha ?? null
}
