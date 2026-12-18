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
import { restoreChatFolder } from '../../git/chat-folder-bundle'
import { CODE_BUNDLE_MAX_BYTES } from '../../git/session-code-bundle'
import { writeMissingCopiedFiles } from '../../git/worktree-include'
import { runAsync } from '../../git/exec'
import { createLogger } from '../../logger'
import { checkpointIsNewer, lastHeadOf, workingRepositoryOf, type SessionManifest, type SessionManifestRepository, type SessionManifestUnchangedMember } from '../../sync/sessions/session-manifest'
import { createRestoredSessionWorktree } from '../../git/worktree-manager'
import { NO_REMOTE_DETAIL } from './dispatch-project'
import { SessionBundleDivergedError, SessionRepositories, sessionRepositoryName, type SessionRepository } from '../../sync/sessions/session-repository'
import { SeatRequiredError } from '../seats/seat-manager'
import type { TurnSeat } from '../seats/seat-manager'
import type { PrepareDispatchCheckout } from './dispatch-repository'
import type { SessionRuntime } from '../session-runtime'

const log = createLogger('SessionSync', 'session-sync.ts')

const SYNC_STEPS = [
  { id: 'fetch', label: 'Fetching session repository' },
  { id: 'preflight', label: 'Checking provider' },
  { id: 'checkout', label: 'Restoring code' },
  { id: 'thread', label: 'Importing thread files' },
  { id: 'records', label: 'Adopting session records' },
] as const
type Step = typeof SYNC_STEPS[number]['id']

export type SourceBundle =
  | { state: 'ready'; repositoryPath: string; head: string; source?: 'cloud' | 'host' | 'push'; isPrivate?: boolean }
  | { state: 'current' | 'diverged' | 'no-repository' | 'commit-failed' }

export interface SessionSourceRequest {
  sessionId: string
  have: string | null
  wantedHead: string | null
  sourceHostId: string | undefined
  outFile: string
  signal: AbortSignal
  actor: Actor
}

export type SessionSource = (request: SessionSourceRequest) => Promise<SourceBundle>

export interface SessionSyncRequest {
  sessionId: string
  knownHead: string | null
  sourceHostId?: string
  receivedTransferId?: string
  repository?: DispatchRepository
}

export interface SyncedSession {
  head: string
  cwd: string
  projectRoot: string | null
  checkout: GitCheckout | null
  provider: AgentId
  threadId: string
  pathNote?: { from: string; to: string }
}

export type SessionSyncResult =
  | { state: 'current'; head: string | null; synced?: SyncedSession }
  | { state: 'failed'; reason: SessionSyncFailure; message: string }

export class SessionSyncError extends Error {
  constructor(readonly reason: SessionSyncFailure, message: string) { super(message) }
}

export interface SyncedSessionOrigin {
  isFromCloud: boolean
  sharesWithOrganization: boolean
}

export interface SessionSyncDeps {
  repositories: SessionRepositories
  providerInstalled(provider: AgentId): Promise<boolean>
  fetchBundle: SessionSource
  receivedBundle?(transferId: string, sessionId: string): string | null
  sessionNewerCopy?(sourceHostId: string, sessionId: string, actor: Actor): Promise<void>
  prepareCheckout: PrepareDispatchCheckout
  claimSession?: (sessionId: string, principal: Principal, origin: SyncedSessionOrigin) => Promise<void>
  adoptFolder?: (sessionId: string, path: string, actor: Actor) => Promise<void>
}

export type SyncProgress = (substeps: StatusCardSubstep[], failure?: SessionSyncFailure) => void

export class SessionSync {
  private readonly tails = new Map<string, Promise<unknown>>()
  private readonly warmups = new Map<string, { id: string; controller: AbortController }>()

  constructor(private readonly rt: SessionRuntime, private readonly deps: SessionSyncDeps) {}

  localHead(sessionId: string): string | null {
    return readSessionStorage(sessionId)?.head ?? null
  }

  markNewerCopy(sessionId: string, hostId: string): void {
    getDb().prepare('UPDATE session_storage SET newer_copy_host_id = ? WHERE session_id = ?').run(hostId, sessionId)
  }

  newerCopyOf(sessionId: string): string | null {
    return readSessionStorage(sessionId)?.newerCopyHostId ?? null
  }

  isBehind(sessionId: string, options: Pick<PromptOptions, 'knownHead' | 'receivedTransferId'>): boolean {
    if (options.receivedTransferId || this.newerCopyOf(sessionId)) return true
    return !!options.knownHead && options.knownHead !== this.localHead(sessionId)
  }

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

  stopWarmup(sessionId: string): boolean {
    const controller = this.warmups.get(sessionId)?.controller
    if (!controller) return false
    controller.abort(new Error('Interrupted'))
    return true
  }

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
      for (const member of manifest.unchangedMembers) {
        const copied = await this.copyUnchanged(member, sessionId, actor, deviceId, signal)
        if (copied.made) newWorktrees.push(copied.made)
        if (copied.path) members.push(copied.path)
        if (copied.warning) {
          substeps.splice(substeps.findIndex((entry) => entry.id === 'thread'), 0, { id: `member:${member.name}`, label: member.name, status: 'warning', detail: copied.warning })
          log.info('session_sync_member_warning', { sessionId, member: member.name, warning: copied.warning })
        }
      }
      if (!working) {
        const warning = await this.restoreFolder(manifest, staged, cwd, join(scratch, 'folder'))
        if (warning) substeps.splice(substeps.findIndex((entry) => entry.id === 'thread'), 0, { id: 'folder', label: 'Files', status: 'warning', detail: warning })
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
      await this.deps.claimSession?.(sessionId, actor.principal, { isFromCloud: fetched.source === 'cloud', sharesWithOrganization: !local && !!projectRoot && !fetched.isPrivate })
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
      if (fetched.source === 'cloud') {
        const pushedBytes = await this.deps.repositories.named(finalRepository, signal).newObjectBytes(null, head)
        getDb().prepare('UPDATE session_storage SET pushed_head = ?, reported_head = ?, pushed_bytes = ?, push_refused_head = NULL, push_error_reason = NULL WHERE session_id = ?').run(head, head, pushedBytes, sessionId)
      }
      clearNewerCopy(sessionId)
      if (gitCheckout) this.rt.sessionCheckouts.setSessionGitEnvironment(sessionId, cwd, gitCheckout)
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

  private async fetch(request: SessionSyncRequest, sourceHostId: string | undefined, have: string | null, outFile: string, signal: AbortSignal, actor: Actor) {
    const { sessionId, receivedTransferId } = request
    if (!receivedTransferId) return this.deps.fetchBundle({ sessionId, have, wantedHead: request.knownHead, sourceHostId, outFile, signal, actor })
    const path = this.deps.receivedBundle?.(receivedTransferId, sessionId) ?? null
    if (!path) throw new SessionSyncError('no-repository', 'The pushed session is not on this host.')
    return { state: 'ready' as const, repositoryPath: path, head: '', source: 'push' as const }
  }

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

  private async checkoutOf(entry: SessionManifestRepository, request: SessionSyncRequest, actor: Actor, deviceId: string | undefined, signal: AbortSignal): Promise<string | null> {
    const existing = entry.repositoryKey ? await existingDispatchCheckout(projectsRootFor(actor.principal), entry.repositoryKey) : null
    if (existing) return existing
    const repository = entry.working && request.repository ? request.repository : entry.remoteUrl ? { cloneUrl: entry.remoteUrl } : null
    if (repository) return this.deps.prepareCheckout(repository, { principal: actor.principal, deviceId }, { signal, onOutput: () => {} }, 'repository')
    if (entry.working) return null
    const root = join(projectsRootFor(actor.principal), `${entry.name}-${request.sessionId.slice(0, 8)}`)
    if (!existsSync(join(root, '.git'))) {
      await mkdir(root, { recursive: true })
      await runAsync('git', ['init', '--quiet', '--initial-branch=solus/unborn', root], root, { signal })
    }
    return root
  }

  private async copyUnchanged(member: SessionManifestUnchangedMember, sessionId: string, actor: Actor, deviceId: string | undefined, signal: AbortSignal): Promise<{ path?: string; made?: { projectRoot: string; path: string }; warning?: string }> {
    const existing = member.repositoryKey ? await existingDispatchCheckout(projectsRootFor(actor.principal), member.repositoryKey) : null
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

  private async previousWorktree(sessionId: string, organizationId: string, previousManifest: SessionManifest | null, name: string, hasLocalHead: boolean): Promise<{ path: string; treeSha: string } | undefined> {
    const previousCode = previousManifest ? lastTreeOf(previousManifest, name) : null
    if (!previousCode) return undefined
    const previousCheckout = this.rt.sessionCheckouts.getGitContext(sessionId)
    const previousRecord = hasLocalHead ? await getSessionRecord(organizationId, sessionId) : null
    const path = previousCheckout?.worktreePath ?? previousRecord?.cwd
    return path ? { path, treeSha: previousCode } : undefined
  }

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
      sessionPaths: entry.sessionPaths.sessionChangedFiles, checkpointTreeSha: checkpoint?.treeSha, checkpointIndexTreeSha: checkpoint?.indexTreeSha, signal, previousWorktree,
    })
  }

  private async restoreFolder(manifest: SessionManifest, staged: SessionRepository, cwd: string, scratch: string): Promise<string | null> {
    const folder = checkpointIsNewer(manifest) ? manifest.checkpoint!.folder : undefined
    if (!folder) return null
    if (folder.bundle.kind === 'too-large') return `The files of the folder are larger than ${CODE_BUNDLE_MAX_BYTES / 1024 / 1024} MB. They stay on the first host.`
    if (folder.bundle.kind !== 'stored' || !await staged.hasCodeBundle(folder.bundle.sha256)) throw new SessionSyncError('code-restore', 'The files of the session folder are missing.')
    await mkdir(scratch, { recursive: true })
    const file = join(scratch, 'folder.bundle')
    await staged.writeCodeBundle(folder.bundle.sha256, file)
    await restoreChatFolder(file, cwd, join(scratch, 'git')).catch((error) => {
      throw new SessionSyncError('code-restore', `The files of the session folder could not be restored: ${error instanceof Error ? error.message : String(error)}`)
    })
    return null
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

async function unchangedCommitIn(root: string, member: SessionManifestUnchangedMember, signal: AbortSignal): Promise<{ sha: string | null; warning?: string }> {
  if (member.headSha && await commitIn(root, member.headSha, signal)) return { sha: member.headSha }
  const short = member.headSha?.slice(0, 7) ?? 'of the member'
  const tip = member.branch ? await commitIn(root, `refs/remotes/origin/${member.branch}`, signal) ?? await commitIn(root, `refs/heads/${member.branch}`, signal) : null
  return tip
    ? { sha: tip, warning: `Commit ${short} is not on the remote. It uses the tip of ${member.branch}.` }
    : { sha: null, warning: `Commit ${short} is not on the remote. The member stays as this host has it.` }
}

async function commitIn(root: string, revision: string, signal: AbortSignal): Promise<string | null> {
  return runAsync('git', ['rev-parse', '--verify', '--quiet', `${revision}^{commit}`], root, { signal }).then((sha) => sha || null, () => null)
}

function clearNewerCopy(sessionId: string): void {
  getDb().prepare('UPDATE session_storage SET newer_copy_host_id = NULL WHERE session_id = ?').run(sessionId)
}

function providerOf(name: string): AgentId {
  const parsed = agentIdSchema.safeParse(name)
  if (!parsed.success) throw new SessionSyncError('provider-unavailable', `The ${name} provider is not supported on this host.`)
  return parsed.data
}

function lastTreeOf(manifest: SessionManifest, name: string): string | null {
  const checkpoint = checkpointIsNewer(manifest) ? manifest.checkpoint!.code.find((code) => code.repository === name) : undefined
  if (checkpoint) return checkpoint.treeSha
  return manifest.turns.flatMap((turn) => turn.code.filter((code) => code.repository === name)).flatMap((code) => code.snapshots).at(-1)?.toTreeSha ?? null
}
