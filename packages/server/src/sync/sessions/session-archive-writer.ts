import type { DatabaseSync } from 'node:sqlite'
import { randomUUID } from 'node:crypto'
import { copyFile, mkdtemp, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { z } from 'zod'
import type { AgentId, PermissionMode, ReasoningEffort, SessionLineageMember, TurnSnapshot } from '@solus/contracts/types'
import { sessionStarterSchema } from '@solus/contracts/session-starter'
import { ANY_ORGANIZATION } from '../../admission/principal'
import { resolveSessionLineageById } from '../../data/sessions/session-lineage'
import { getSessionRecord } from '../../data/sessions/session-records'
import { readSessionStorage } from '../../data/sessions/session-storage'
import { getDb, withTx } from '../../db'
import { runAsync } from '../../git/exec'
import { resolveRepoRoot, resolveRepositoryKey } from '../../git/git-helpers'
import { checkpointCommit, writeCheckpointCodeBundle, writeTurnCodeBundle, type TurnCodeBundle } from '../../git/session-code-bundle'
import { getSessionBaseSha, getSessionPaths, listTurnSnapshots, snapshotLiveTree } from '../../git/session-snapshots'
import { createLogger } from '../../logger'
import { resolveHomePath } from '../../platform/paths'
import { captureActingScope, withActingScope, withUserScope } from '../../connection-credentials/acting-scope'
import { emptySessionManifest, checkpointIsNewer, lastHeadOf, THREAD_PIECE_BYTES, type SessionManifest, type SessionManifestCheckpointCode, type SessionManifestCodeBundle, type SessionManifestRepositoryCode, type SessionManifestThreadFile, type SessionManifestUnchangedMember, type SessionManifestTurn } from './session-manifest'
import { fileDigest } from './session-repository'
import type { GitFileEntry } from '../git-storage/git-repository'
import { SessionHeadMovedError, sessionRepositoryName, type SessionRepositories, type SessionRepository, type TurnCommit } from './session-repository'
import type { EndedTurn } from '../mirror/turn-diff-mirror'

const log = createLogger('SessionArchive', 'session-archive-writer.ts')

/**
 * Writes each ended turn to the local session repository
 * (docs/plans/portable-sessions.md §7.2). The repository is for a host that
 * continues the session: a turn commit holds the provider thread files and the
 * code state. It holds no rows and no patch; a reader gets those from the
 * transcript mirror (`sync/mirror/`).
 *
 * `turnEnded` records the turn in a durable row and answers; the turn commit is
 * built after that, one at a time on this host, so nothing in a turn waits for
 * Git. The row holds the length of each provider file when the turn ended: a
 * commit that is built while the next turn already runs still ends at the turn
 * boundary.
 *
 * The code state of a session is each repository it works in: its working
 * repository and each `git` session folder (docs/plans/continue-on-another-host.md
 * decision 11). A checkpoint (`checkpoint`) is a commit with the live code state
 * of each repository and no turn (decision 10).
 *
 * The format fits Cloudflare Artifacts (docs/plans/session-storage.md §4): a
 * provider file range goes in pieces of at most `THREAD_PIECE_BYTES`, a commit
 * adds at most `COMMIT_BYTES` of new files, and the code bundle of a turn is
 * under its own ref, not in `main`. A turn with more new bytes is several
 * commits; only the last writes the manifest of the turn.
 */

/** One provider file of a thread, as its adapter names it. */
export interface ThreadFile {
  /** A name for the file inside the session repository: plain characters, no separator. */
  key: string
  /** Where the file is under the provider's own folder for the thread. */
  relativePath: string
  /** Where the file is on this host. */
  path: string
  /** The provider changes the file in place (a database): each capture that changed it carries it all. */
  whole?: boolean
}

/** A `git` session folder at the end of a turn (`SessionFolder` has this shape). */
export interface ArchiveFolder {
  /** Where the session works: the member itself, or its worktree. */
  path: string
  name: string
}

/** Where a session works now, for a checkpoint. */
export interface SessionPlace {
  organizationId: string
  /** The session's checkout; null for a session with no folder. */
  workTree: string | null
  folders: ArchiveFolder[]
}

export interface TurnEnd {
  sessionId: string
  organizationId: string
  provider: AgentId
  threadId: string
  /** The folder the provider keeps the thread under, when it files threads by project. */
  projectPath?: string
  /** The session's checkout on this host; absent for a session with no folder. */
  workTree?: string
  /** The `git` session folders at the end of the turn. */
  folders?: ArchiveFolder[]
  partial: boolean
  /** Wall time at turn settlement, before asynchronous capture can run. */
  endedAt?: number
  model?: string
  reasoningEffort?: ReasoningEffort
  permissionMode?: PermissionMode
}

/** One repository of the session at a capture. */
const repositoryFactsSchema = z.object({
  /** Its name in the manifest. */
  name: z.string(),
  working: z.boolean(),
  workTree: z.string(),
  repoRoot: z.string(),
  snapshotCount: z.number(),
  headSha: z.string().nullable(),
  branch: z.string().nullable(),
  sessionPaths: z.object({ turnPaths: z.array(z.string()), sessionChangedFiles: z.array(z.string()) }),
})

const unchangedMemberSchema = z.object({
  name: z.string(), repositoryKey: z.string().nullable(), remoteUrl: z.string().nullable(), branch: z.string().nullable(), headSha: z.string().nullable(),
})

const pendingTurnSchema = z.object({
  organizationId: z.string(),
  provider: z.string(),
  threadId: z.string(),
  partial: z.boolean(),
  endedAt: z.number(),
  model: z.string().optional(),
  reasoningEffort: z.enum(['none', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra', 'ultracode']).optional(),
  permissionMode: z.enum(['supervised', 'accept-edits', 'auto', 'full-access', 'plan']).optional(),
  title: z.string().nullable().optional(),
  startedBy: sessionStarterSchema.nullable().optional(),
  parentSessionId: z.string().nullable().optional(),
  rootSessionId: z.string().nullable().optional(),
  lineage: z.array(z.object({ threadId: z.string(), provider: z.string(), startedAs: z.enum(['start', 'fork', 'handoff']) })).optional(),
  lastProjectRoot: z.string().nullable().optional(),
  /** A `whole` file is read when its commit is written, not at the turn end: it has no length here. */
  files: z.array(z.object({ key: z.string(), relativePath: z.string(), path: z.string(), length: z.number(), whole: z.boolean().optional() })),
  /** The facts of each repository of the session when the turn ended; the working repository first. */
  repositories: z.array(repositoryFactsSchema),
  /** The `git` session folders with no snapshot base: members the session never changed. */
  unchangedMembers: z.array(unchangedMemberSchema),
})
type PendingTurn = z.infer<typeof pendingTurnSchema>
type RepositoryFacts = z.infer<typeof repositoryFactsSchema>

const pendingRowSchema = z.object({ operation_id: z.string(), facts: z.string() })
const sessionIdRowSchema = z.object({ session_id: z.string() })

export interface SessionArchiveDeps {
  repositories: SessionRepositories
  /** The provider files of a thread on this host; empty for a provider that keeps none. */
  threadFiles(provider: AgentId, threadId: string, projectPath: string | undefined): Promise<ThreadFile[]>
  database?: () => DatabaseSync
  now?: () => number
  /** The wait before a failed turn commit is tried again; it doubles up to `MAX_RETRY_MS`. */
  retryMs?: number
  onCommit?: (sessionId: string) => void
  /** Gives the diff of a committed turn to the mirror (`mirror/turn-diff-mirror.ts`), where a reader with no host online reads it. */
  turnDiff?: (turn: EndedTurn) => Promise<void>
  /** Where a session works now; null for a session this host does not run. A checkpoint reads it. */
  sessionPlace?: (sessionId: string) => Promise<SessionPlace | null>
}

const MAX_RETRY_MS = 30 * 60_000
/** The most new file bytes in one commit. Artifacts refuses a push above 64 MiB. */
const COMMIT_BYTES = 48 * 1024 * 1024

export class SessionArchiveWriter {
  private readonly database: () => DatabaseSync
  private readonly now: () => number
  /** One Git job at a time on a host. */
  private queue: Promise<void> = Promise.resolve()
  private readonly sessionJobs = new Map<string, Promise<void>>()
  private readonly sessionCommits = new Map<string, Promise<void>>()
  private readonly captureErrors = new Set<string>()
  private readonly retries = new Map<string, { timer: ReturnType<typeof setTimeout>; waitMs: number }>()
  private stopped = false

  constructor(private readonly deps: SessionArchiveDeps) {
    this.database = deps.database ?? getDb
    this.now = deps.now ?? Date.now
  }

  /** Record that a turn ended. The turn commit is written in the background. Never rejects: the turn is over. */
  async turnEnded(turn: TurnEnd): Promise<void> {
    turn = { ...turn, endedAt: turn.endedAt ?? this.now() }
    const previous = this.sessionJobs.get(turn.sessionId)
    const work = (async () => {
      if (previous) await previous
      try {
        await (captureActingScope() ? this.record(turn) : withUserScope(null, () => this.record(turn)))
        this.captureErrors.delete(turn.sessionId)
      } catch (error) {
        this.captureErrors.add(turn.sessionId)
        log.warn('session_turn_record_failed', { sessionId: turn.sessionId, error: error instanceof Error ? error.message : String(error) })
      }
    })()
    this.sessionJobs.set(turn.sessionId, work)
    await work
    if (this.sessionJobs.get(turn.sessionId) === work) this.sessionJobs.delete(turn.sessionId)
  }

  private async record(turn: TurnEnd): Promise<void> {
    const pending = await this.capture(turn)
    if (!pending.files.length && !pending.repositories.length) return
    withTx(() => {
      const db = this.database()
      db.prepare('INSERT INTO session_storage (session_id, repository) VALUES (?, ?) ON CONFLICT(session_id) DO NOTHING')
        .run(turn.sessionId, sessionRepositoryName(turn.organizationId, turn.sessionId))
      db.prepare('INSERT INTO session_storage_turns (operation_id, session_id, created_at, facts) VALUES (?, ?, ?, ?)')
        .run(randomUUID(), turn.sessionId, pending.endedAt, JSON.stringify(pending))
    })
    this.schedule(turn.sessionId)
  }

  /** After a restart: write the turns that ended before it and have no commit. */
  resume(): void {
    const rows = sessionIdRowSchema.array().parse(this.database().prepare('SELECT DISTINCT session_id FROM session_storage_turns').all())
    for (const row of rows) this.schedule(row.session_id)
  }

  /** Settles when no turn commit is in progress. */
  async idle(): Promise<void> {
    await this.queue
  }

  /** Wait for this session's capture and commit. False means its pending turn failed or timed out. */
  async waitForSession(sessionId: string, timeoutMs: number): Promise<boolean> {
    const wait = async (): Promise<boolean> => {
      for (;;) {
        const capture = this.sessionJobs.get(sessionId)
        if (capture) await capture
        const commit = this.sessionCommits.get(sessionId)
        if (commit) await commit
        if (capture !== this.sessionJobs.get(sessionId) || commit !== this.sessionCommits.get(sessionId)) continue
        // SAFETY: the query selects only the nullable error column.
        const row = this.database().prepare('SELECT error FROM session_storage WHERE session_id = ?').get(sessionId) as { error: string | null } | undefined
        return !row?.error && !this.captureErrors.has(sessionId)
      }
    }
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      return await Promise.race([wait(), new Promise<false>((resolve) => { timer = setTimeout(() => resolve(false), timeoutMs); timer.unref() })])
    } finally {
      if (timer) clearTimeout(timer)
    }
  }

  /**
   * Write a checkpoint: a commit with the live code state of each repository of
   * the session, untracked files included, ignored files left out, and no turn
   * (docs/plans/continue-on-another-host.md decision 10). Nothing is written when
   * no tree and no branch tip changed after the last capture. It waits for the
   * turns that ended before it, and rejects when the commit fails.
   */
  async checkpoint(sessionId: string): Promise<void> {
    const place = await this.deps.sessionPlace?.(sessionId)
    if (!place) return
    if (!await this.waitForSession(sessionId, 60_000)) throw new Error('The last turn of the session is not in its repository yet.')
    const scope = captureActingScope()
    const job = () => scope ? withActingScope(scope, () => this.writeCheckpoint(sessionId, place)) : withUserScope(null, () => this.writeCheckpoint(sessionId, place))
    const run = this.queue.then(job)
    this.queue = run.then(() => {}, () => {})
    await run
  }

  private async writeCheckpoint(sessionId: string, place: SessionPlace): Promise<void> {
    const db = this.database()
    const storage = readSessionStorage(sessionId, db)
    if (!storage?.head) return
    const repository = this.deps.repositories.named(storage.repository)
    const head = await repository.head()
    if (!head) return
    const manifest = await repository.readManifest(head)
    const at = Math.max(this.now(), (manifest.turns.at(-1)?.endedAt ?? 0) + 1)
    const scratch = await mkdtemp(join(tmpdir(), 'solus-session-checkpoint-'))
    try {
      const code: SessionManifestCheckpointCode[] = []
      const repositories = await repositoryFactsOf(sessionId, place.workTree ?? undefined, place.folders)
      await nameAsInManifest(manifest, repositories)
      for (const facts of repositories) {
        const entry = await checkpointCode(manifest, facts, at, join(scratch, `${code.length}.bundle`), (file) => repository.storeCodeBundle(file))
        if (entry) code.push(entry)
      }
      const unchanged = keptUnchanged(manifest, await unchangedMembersOf(sessionId, place.folders, repositories))
      const membersMoved = JSON.stringify(unchanged) !== JSON.stringify(manifest.unchangedMembers)
      if (!code.length && !membersMoved) return
      manifest.unchangedMembers = unchanged
      // A repository that did not change keeps the state of the last checkpoint, when that is newer than the last turn.
      const kept = checkpointIsNewer(manifest) ? manifest.checkpoint!.code.filter((entry) => !code.some((changed) => changed.repository === entry.repository)) : []
      manifest.checkpoint = { at, code: [...kept, ...code] }
      const commit = await repository.commit({ expectedHead: head, message: `Solus session checkpoint ${at}`, entries: [{ path: 'manifest.json', content: JSON.stringify(manifest) }] })
      db.prepare('UPDATE session_storage SET head = ?, error = NULL WHERE session_id = ?').run(commit, sessionId)
      log.info('session_checkpoint_written', { sessionId, repositories: code.length })
      this.deps.onCommit?.(sessionId)
    } finally {
      await rm(scratch, { recursive: true, force: true })
    }
  }

  /**
   * The changed and untracked files that stay on this host when the session continues
   * on another (docs/plans/continue-on-another-host.md decision 10). A repository where
   * the session has its own worktree travels whole; in a shared checkout only the
   * session's own changed paths travel, so the others stay. Ignored files are not counted.
   */
  async stayingChangedFiles(sessionId: string): Promise<number> {
    const place = await this.deps.sessionPlace?.(sessionId)
    if (!place) return 0
    let count = 0
    for (const facts of await repositoryFactsOf(sessionId, place.workTree ?? undefined, place.folders)) {
      // As the manifest decides `ownsWorktree`, which the restore reads.
      if (facts.workTree !== resolve(facts.repoRoot)) continue
      const own = new Set(facts.sessionPaths.sessionChangedFiles)
      count += (await changedPathsOf(facts.repoRoot)).filter((path) => !own.has(path)).length
    }
    return count
  }

  async stop(): Promise<void> {
    this.stopped = true
    for (const retry of this.retries.values()) clearTimeout(retry.timer)
    this.retries.clear()
    await this.queue
  }

  private async capture(turn: TurnEnd): Promise<PendingTurn> {
    const endedAt = turn.endedAt ?? this.now()
    const record = await getSessionRecord(ANY_ORGANIZATION, turn.sessionId).catch(() => null)
    const files: PendingTurn['files'] = []
    for (const file of await this.deps.threadFiles(turn.provider, turn.threadId, turn.projectPath).catch(() => [])) {
      // A file that cannot be read (it is gone, or it is another user's) is left out.
      const length = await stat(file.path).then((stats) => stats.size, () => null)
      if (length !== null) files.push({ ...file, length: file.whole ? 0 : length })
    }
    const repositories = await repositoryFactsOf(turn.sessionId, turn.workTree, turn.folders ?? []).catch(() => [])
    const unchangedMembers = await unchangedMembersOf(turn.sessionId, turn.folders, repositories).catch(() => [])
    return {
      organizationId: turn.organizationId, provider: turn.provider, threadId: turn.threadId, partial: turn.partial, endedAt, files, repositories, unchangedMembers,
      title: record?.customTitle ?? record?.title ?? null,
      model: turn.model, reasoningEffort: turn.reasoningEffort, permissionMode: turn.permissionMode,
      startedBy: record?.startedBy ?? null, parentSessionId: record?.parentSessionId ?? null, rootSessionId: record?.rootSessionId ?? null,
      lineage: manifestLineage(resolveSessionLineageById(turn.sessionId, this.database())?.members ?? [], turn, !!record?.parentSessionId),
      lastProjectRoot: turn.projectPath ?? null,
    }
  }

  private schedule(sessionId: string): void {
    if (this.stopped) return
    // The job starts processes in the project; they act as whoever ran the turn, or as the host after a restart.
    const scope = captureActingScope()
    const job = () => scope ? withActingScope(scope, () => this.writePending(sessionId)) : withUserScope(null, () => this.writePending(sessionId))
    this.queue = this.queue.then(job).then(
      () => { this.clearRetry(sessionId) },
      (error) => { this.failed(sessionId, error instanceof Error ? error.message : String(error)) },
    )
    const scheduled = this.queue
    this.sessionCommits.set(sessionId, scheduled)
    void scheduled.then(() => { if (this.sessionCommits.get(sessionId) === scheduled) this.sessionCommits.delete(sessionId) })
  }

  private failed(sessionId: string, reason: string): void {
    log.warn('session_turn_commit_failed', { sessionId, error: reason })
    this.database().prepare('UPDATE session_storage SET error = ? WHERE session_id = ?')
      .run('The turn could not be written to the session repository; Solus will try again.', sessionId)
    if (this.stopped) return
    const waitMs = Math.min(MAX_RETRY_MS, (this.retries.get(sessionId)?.waitMs ?? (this.deps.retryMs ?? 30_000) / 2) * 2)
    this.clearRetry(sessionId)
    const timer = setTimeout(() => { this.schedule(sessionId) }, waitMs)
    timer.unref()
    this.retries.set(sessionId, { timer, waitMs })
  }

  private clearRetry(sessionId: string): void {
    const retry = this.retries.get(sessionId)
    if (retry) clearTimeout(retry.timer)
    this.retries.delete(sessionId)
  }

  private async writePending(sessionId: string): Promise<void> {
    const db = this.database()
    for (;;) {
      const storage = readSessionStorage(sessionId, db)
      const row = pendingRowSchema.nullish().parse(db.prepare(
        'SELECT operation_id, facts FROM session_storage_turns WHERE session_id = ? ORDER BY created_at, rowid LIMIT 1').get(sessionId))
      if (!storage || !row) return
      const pending = pendingTurnSchema.parse(JSON.parse(row.facts))
      const repository = this.deps.repositories.named(storage.repository)
      // The repository is the truth for its head: a commit can land before the row that records it.
      const head = await repository.head()
      const manifest = head ? await repository.readManifest(head) : emptySessionManifest(sessionId, pending.organizationId)
      const commit = manifest.turns.some((turn) => turn.operationId === row.operation_id)
        ? head
        : await this.commitTurn(repository, head, manifest, row.operation_id, pending)
      await this.giveTurnDiff(manifest, row.operation_id, pending)
      withTx(() => {
        db.prepare('UPDATE session_storage SET head = ?, turn_count = ?, error = NULL WHERE session_id = ?').run(commit, manifest.turns.length, sessionId)
        db.prepare('DELETE FROM session_storage_turns WHERE operation_id = ?').run(row.operation_id)
      })
      this.deps.onCommit?.(sessionId)
    }
  }

  /**
   * The mirror gets the diff of a committed turn before its pending row goes,
   * so a restart between the two gives it again. A failure leaves the turn
   * with no diff for readers; it never holds the commit back.
   */
  private async giveTurnDiff(manifest: SessionManifest, operationId: string, pending: PendingTurn): Promise<void> {
    const turnIndex = manifest.turns.findIndex((turn) => turn.operationId === operationId)
    const working = pending.repositories.find((repository) => repository.working)
    if (turnIndex < 0 || !working || !this.deps.turnDiff) return
    const sessionId = manifest.session.id
    const snapshots = manifest.turns[turnIndex]!.code.find((code) => code.repository === working.name)?.snapshots ?? []
    await this.deps.turnDiff({ sessionId, turnIndex, endedAt: pending.endedAt, repoRoot: working.repoRoot, snapshots }).catch((error) => {
      log.warn('session_turn_diff_failed', { sessionId, turnIndex, error: error instanceof Error ? error.message : String(error) })
    })
  }

  /** Build and write the commit of one turn; answers the head after it. A turn with nothing new writes no commit. */
  private async commitTurn(repository: SessionRepository, head: string | null, manifest: SessionManifest, operationId: string, pending: PendingTurn): Promise<string | null> {
    const index = manifest.turns.length
    const scratch = await mkdtemp(join(tmpdir(), 'solus-session-turn-'))
    try {
      // The first commit of a turn in several commits needs a manifest: a reader of each head reads one.
      const manifestBefore = head ? null : JSON.stringify(manifest)
      const entries = await threadEntries(manifest, index, pending, scratch)
      const turn: SessionManifestTurn = {
        operationId, endedAt: pending.endedAt, provider: pending.provider, threadId: pending.threadId, partial: pending.partial, code: [],
      }
      await nameAsInManifest(manifest, pending.repositories)
      for (const facts of pending.repositories) {
        const code = await repositoryCode(manifest, facts, join(scratch, `${turn.code.length}.bundle`), (file) => repository.storeCodeBundle(file))
        if (code) turn.code.push(code)
      }
      // A turn that changed files is recorded although no file of the commit is new: its snapshots are in the manifest.
      const changedFiles = turn.code.some((code) => code.snapshots.length > 0 && code.snapshots[0]!.fromTreeSha !== code.snapshots.at(-1)!.toTreeSha)
      if (!entries.length && !changedFiles && !turn.code.some((code) => code.bundle?.kind === 'stored')) return head
      writeSessionFacts(manifest, pending)
      manifest.turns.push(turn)
      try {
        return await repository.commit({ expectedHead: head, ...turnCommits(`Solus session turn ${index} ${operationId}`, entries, manifest, manifestBefore) })
      } catch (error) {
        // Only this writer commits to a local copy. A moved head is a commit of this turn that already landed; the next pass reads it.
        if (error instanceof SessionHeadMovedError) log.warn('session_repository_head_moved', { sessionId: manifest.session.id })
        throw error
      }
    } finally {
      await rm(scratch, { recursive: true, force: true })
    }
  }
}

/** The session facts of the turn that ended last, in the manifest that its commit writes. */
function writeSessionFacts(manifest: SessionManifest, pending: PendingTurn): void {
  Object.assign(manifest.session, {
    title: pending.title ?? null, model: pending.model ?? null,
    reasoningEffort: pending.reasoningEffort ?? null, permissionMode: pending.permissionMode ?? null,
    startedBy: pending.startedBy ?? null, parentSessionId: pending.parentSessionId ?? null,
    rootSessionId: pending.rootSessionId ?? null,
  })
  manifest.lineage = pending.lineage ?? manifest.lineage
  manifest.unchangedMembers = keptUnchanged(manifest, pending.unchangedMembers)
  manifest.lastProjectRoot = pending.lastProjectRoot ?? null
  for (const thread of manifest.threads) thread.startedAs = manifest.lineage.find((member) => member.threadId === thread.threadId)?.startedAs
}

function manifestLineage(members: SessionLineageMember[], turn: TurnEnd, isFork: boolean): NonNullable<PendingTurn['lineage']> {
  if (!members.length) return [{ threadId: turn.threadId, provider: turn.provider, startedAs: isFork ? 'fork' : 'start' }]
  return members.map((member, index) => ({
    threadId: member.providerSessionId ?? (index === members.length - 1 ? turn.threadId : ''),
    provider: member.provider, startedAs: index > 0 ? 'handoff' as const : isFork ? 'fork' as const : 'start' as const,
  })).filter((member) => member.threadId)
}

/**
 * The bytes each provider file gained after the last turn commit, as entries
 * of turn `index` in pieces `<index>.<piece>`. A `whole` file is copied into
 * `scratch` and carried all again when its SHA-256 changed. Updates the files of
 * the thread in `manifest`.
 */
async function threadEntries(manifest: SessionManifest, index: number, pending: PendingTurn, scratch: string): Promise<GitFileEntry[]> {
  const entries: GitFileEntry[] = []
  for (const file of pending.files) {
    let thread = manifest.threads.find((candidate) => candidate.threadId === pending.threadId)
    if (!thread) {
      thread = { threadId: pending.threadId, provider: pending.provider, files: [] }
      manifest.threads.push(thread)
    }
    let known: SessionManifestThreadFile | undefined = thread.files.find((candidate) => candidate.relativePath === file.relativePath)
    if (!known) {
      known = { key: unusedKey(thread.files, file.key), relativePath: file.relativePath, length: 0, parts: [] }
      if (file.whole) known.whole = true
      thread.files.push(known)
    }
    let source = file.path
    let length = file.length
    if (file.whole) {
      // The provider can write the file again before this commit: a copy keeps its bytes and its digest together.
      source = join(scratch, `whole-${entries.length}-${known.key}`)
      if (!await copyFile(file.path, source).then(() => true, () => false)) continue
      const digest = await fileDigest(source)
      if (digest.sha256 === known.sha256) continue
      Object.assign(known, { length: 0, parts: [], sha256: digest.sha256 })
      length = digest.bytes
    } else if (file.length < known.length) {
      // A provider only appends. A shorter file is a new file with the same name, and starts again under a new key.
      Object.assign(known, { key: unusedKey(thread.files, `${file.key}-${index}`), length: 0, parts: [] })
    }
    if (length === known.length) continue
    for (let from = known.length, piece = 0; from < length; from += THREAD_PIECE_BYTES, piece++) {
      entries.push({ path: `threads/${pending.threadId}/${known.key}/${index}.${piece}`, file: source, from, to: Math.min(length, from + THREAD_PIECE_BYTES) })
      known.parts.push(`${index}.${piece}`)
    }
    known.length = length
  }
  return entries
}

/**
 * The facts of each repository of a session: the working directory's, then
 * each `git` session folder's in another repository. A repository with no
 * snapshot base of the session has no code state to carry, so it is left out.
 */
async function repositoryFactsOf(sessionId: string, workTree: string | undefined, folders: readonly ArchiveFolder[]): Promise<RepositoryFacts[]> {
  const places = [
    ...(workTree ? [{ path: workTree, name: null, working: true }] : []),
    ...folders.map((folder) => ({ path: folder.path, name: folder.name, working: false })),
  ]
  const facts: RepositoryFacts[] = []
  for (const place of places) {
    const tree = resolve(resolveHomePath(place.path))
    const repoRoot = await resolveRepoRoot(tree).catch(() => null)
    if (!repoRoot || facts.some((known) => known.repoRoot === repoRoot) || !getSessionBaseSha(repoRoot, sessionId)) continue
    const [snapshots, headSha, branch, sessionPaths] = await Promise.all([
      listTurnSnapshots(repoRoot, sessionId),
      runAsync('git', ['rev-parse', '--verify', '--quiet', 'HEAD'], tree).catch(() => null),
      runAsync('git', ['symbolic-ref', '--short', '-q', 'HEAD'], tree).catch(() => null),
      getSessionPaths(repoRoot, sessionId),
    ])
    const name = uniqueName(facts, place.name ?? basename(repoRoot))
    facts.push({ name, working: place.working, workTree: tree, repoRoot, snapshotCount: snapshots.length, headSha: headSha || null, branch: branch || null,
      sessionPaths: sessionPaths ?? { turnPaths: [], sessionChangedFiles: [] } })
  }
  return facts
}

/**
 * A repository keeps the name the manifest gave it on the first host. Its folder
 * has another name on a host that restored it (a clone in its projects folder),
 * so a repository the manifest knows by the same key or remote is named as the
 * manifest names it; else the session would carry it twice under two names.
 */
async function nameAsInManifest(manifest: SessionManifest, repositories: RepositoryFacts[]): Promise<void> {
  const taken = new Set<string>()
  for (const facts of repositories) {
    const [repositoryKey, remoteUrl] = await Promise.all([resolveRepositoryKey(facts.repoRoot).catch(() => null), remoteUrlOf(facts.repoRoot)])
    const known = manifest.repositories.find((entry) => !taken.has(entry.name)
      && ((!!repositoryKey && entry.repositoryKey === repositoryKey) || (!!remoteUrl && entry.remoteUrl === remoteUrl)))
    if (known && !repositories.some((other) => other !== facts && other.name === known.name)) facts.name = known.name
    taken.add(facts.name)
  }
}

function uniqueName(facts: ReadonlyArray<{ name: string }>, name: string): string {
  let candidate = name
  for (let suffix = 2; facts.some((known) => known.name === candidate); suffix++) candidate = `${name}-${suffix}`
  return candidate
}

/**
 * Each `git` session folder in a repository with no snapshot base of the session:
 * a member that no turn changed. It costs reads only; nothing is written in it.
 */
async function unchangedMembersOf(sessionId: string, folders: readonly ArchiveFolder[] = [], changed: RepositoryFacts[]): Promise<SessionManifestUnchangedMember[]> {
  const members: Array<SessionManifestUnchangedMember & { repoRoot: string }> = []
  for (const folder of folders) {
    const tree = resolve(resolveHomePath(folder.path))
    const repoRoot = await resolveRepoRoot(tree).catch(() => null)
    if (!repoRoot || changed.some((known) => known.repoRoot === repoRoot) || members.some((known) => known.repoRoot === repoRoot)) continue
    if (getSessionBaseSha(repoRoot, sessionId)) continue
    const [headSha, branch, repositoryKey, remoteUrl] = await Promise.all([
      runAsync('git', ['rev-parse', '--verify', '--quiet', 'HEAD'], tree).catch(() => null),
      runAsync('git', ['symbolic-ref', '--short', '-q', 'HEAD'], tree).catch(() => null),
      resolveRepositoryKey(repoRoot).catch(() => null),
      remoteUrlOf(repoRoot),
    ])
    members.push({ name: uniqueName([...changed, ...members], folder.name), repositoryKey, remoteUrl, branch: branch || null, headSha: headSha || null, repoRoot })
  }
  return members.map(({ repoRoot: _repoRoot, ...member }) => member)
}

/** The unchanged members to write: a member with a full entry (a turn changed it once) is not listed again. */
function keptUnchanged(manifest: SessionManifest, members: SessionManifestUnchangedMember[]): SessionManifestUnchangedMember[] {
  return members.filter((member) => !manifest.repositories.some((repository) => repository.name === member.name))
}

/** The changed and untracked paths of a checkout, relative to its root; a rename counts once, by its new path. */
async function changedPathsOf(repoRoot: string): Promise<string[]> {
  // Raw: a trim would take the status column's space off the first entry.
  const fields = (await runAsync('git', ['status', '--porcelain=v1', '-z', '--untracked-files=all'], repoRoot, { raw: true }).catch(() => '')).split('\0')
  const paths: string[] = []
  for (let index = 0; index < fields.length; index++) {
    const field = fields[index]!
    if (field.length < 4) continue
    paths.push(field.slice(3))
    // A rename or a copy is followed by its old path.
    if (field[0] === 'R' || field[0] === 'C') index++
  }
  return paths
}

/**
 * The clone URL of `origin`, without a user name or a password; null for a
 * repository with no remote. It is the configured URL, not `git remote get-url`:
 * that applies this host's `insteadOf` rewrites (a local mirror, another
 * protocol), and the manifest goes to a host that has its own.
 */
async function remoteUrlOf(repoRoot: string): Promise<string | null> {
  const url = await runAsync('git', ['config', '--get', 'remote.origin.url'], repoRoot).catch(() => '')
  if (!url) return null
  try {
    const parsed = new URL(url)
    parsed.username = ''
    parsed.password = ''
    return parsed.toString()
  } catch {
    // An SCP-like address (`git@host:path`) names no secret.
    return url
  }
}

/** Write the facts of `facts` into the repository of `manifest` with its name, and answer the captures that were committed before. */
async function describeRepository(manifest: SessionManifest, facts: RepositoryFacts, baseSha: string): Promise<SessionManifestRepositoryCode[]> {
  let entry = manifest.repositories.find((repository) => repository.name === facts.name)
  if (!entry) {
    entry = { name: facts.name, working: facts.working, repositoryKey: null, remoteUrl: null, baseSha, ownsWorktree: true, sessionPaths: facts.sessionPaths }
    manifest.repositories.push(entry)
  }
  Object.assign(entry, {
    working: facts.working,
    repositoryKey: await resolveRepositoryKey(facts.repoRoot).catch(() => null),
    remoteUrl: await remoteUrlOf(facts.repoRoot),
    baseSha,
    ownsWorktree: facts.workTree !== resolve(facts.repoRoot),
    sessionPaths: facts.sessionPaths,
  })
  // One working repository: a session that moved to another keeps the last one.
  if (facts.working) for (const other of manifest.repositories) if (other !== entry) other.working = false
  return manifest.turns.flatMap((turn) => turn.code.filter((code) => code.repository === facts.name))
}

/** The commits that an earlier bundle of a repository carried: its last snapshot and its last branch tip. */
function carriedOf(earlier: SessionManifestRepositoryCode[]): string[] {
  const snapshots = earlier.flatMap((code) => code.snapshots)
  const lastHead = earlier.map((code) => code.head.sha).filter(Boolean).at(-1)
  return [...new Set([snapshots.at(-1)?.sha, lastHead].filter((sha): sha is string => !!sha))]
}

type StoreCodeBundle = (file: string) => Promise<{ sha256: string; bytes: number }>

async function storedBundle(bundle: TurnCodeBundle | { kind: 'failed' }, file: string, store: StoreCodeBundle): Promise<SessionManifestCodeBundle> {
  return bundle.kind === 'written' ? { kind: 'stored', ...await store(file), refs: bundle.refs } : bundle
}

/** What a turn added in one repository: its new snapshots, and the code bundle that carries them. */
async function repositoryCode(manifest: SessionManifest, facts: RepositoryFacts, bundleFile: string, store: StoreCodeBundle): Promise<SessionManifestRepositoryCode | null> {
  const sessionId = manifest.session.id
  const baseSha = getSessionBaseSha(facts.repoRoot, sessionId)
  if (!baseSha) return null
  const earlier = await describeRepository(manifest, facts, baseSha)
  const committed = earlier.flatMap((code) => code.snapshots)
  const snapshots: TurnSnapshot[] = (await listTurnSnapshots(facts.repoRoot, sessionId)).slice(committed.length, facts.snapshotCount)
  const bundle = await writeTurnCodeBundle(facts.repoRoot, {
    sessionId, snapshots, previousCommit: committed.at(-1)?.sha ?? baseSha, headSha: facts.headSha, carried: carriedOf(earlier),
  }, bundleFile).catch((error) => {
    // The thread of the turn is still worth a commit; a host that syncs sees that the code state is absent.
    log.warn('session_code_bundle_failed', { sessionId, repository: facts.name, error: error instanceof Error ? error.message : String(error) })
    return { kind: 'failed' as const }
  })
  return { repository: facts.name, head: { sha: facts.headSha, branch: facts.branch }, snapshots, bundle: await storedBundle(bundle, bundleFile, store) }
}

/** The checkpoint of one repository; null when its tree and its branch tip are as the last capture left them. */
async function checkpointCode(manifest: SessionManifest, facts: RepositoryFacts, at: number, bundleFile: string, store: StoreCodeBundle): Promise<SessionManifestCheckpointCode | null> {
  const sessionId = manifest.session.id
  const baseSha = getSessionBaseSha(facts.repoRoot, sessionId)
  if (!baseSha) return null
  const treeSha = await snapshotLiveTree(facts.workTree, facts.repoRoot)
  const kept = checkpointIsNewer(manifest) ? manifest.checkpoint!.code.find((code) => code.repository === facts.name) : undefined
  const earlier = manifest.turns.flatMap((turn) => turn.code.filter((code) => code.repository === facts.name))
  const lastSnapshot = earlier.flatMap((code) => code.snapshots).at(-1)
  const lastTree = kept?.treeSha ?? lastSnapshot?.toTreeSha ?? await runAsync('git', ['rev-parse', `${baseSha}^{tree}`], facts.repoRoot)
  const lastHead = kept?.head.sha ?? lastHeadOf(manifest, facts.name)?.sha ?? baseSha
  if (treeSha === lastTree && facts.headSha === lastHead) return null
  await describeRepository(manifest, facts, baseSha)
  const commit = await checkpointCommit(facts.repoRoot, sessionId, treeSha, lastSnapshot?.sha ?? baseSha, at)
  const bundle = await writeCheckpointCodeBundle(facts.repoRoot, { sessionId, commit, headSha: facts.headSha, carried: carriedOf(earlier) }, bundleFile)
  return { repository: facts.name, head: { sha: facts.headSha, branch: facts.branch }, treeSha, commit, bundle: await storedBundle(bundle, bundleFile, store) }
}

/**
 * The commits of one turn: the entries in order, in groups of at most `COMMIT_BYTES`.
 * The last commit writes `manifest`. An earlier commit keeps the manifest of its
 * parent; the first commit of a repository writes `manifestBefore`.
 */
function turnCommits(message: string, entries: GitFileEntry[], manifest: SessionManifest, manifestBefore: string | null): Omit<TurnCommit, 'expectedHead'> {
  const groups: GitFileEntry[][] = [[]]
  let size = 0
  for (const entry of entries) {
    const bytes = 'content' in entry ? Buffer.byteLength(entry.content) : (entry.to ?? 0) - (entry.from ?? 0)
    if (size + bytes > COMMIT_BYTES && groups.at(-1)!.length) { groups.push([]); size = 0 }
    groups.at(-1)!.push(entry)
    size += bytes
  }
  const earlier = groups.slice(0, -1).map((group, part) => ({ message: `${message} part ${part + 1}`, entries: group }))
  if (manifestBefore && earlier[0]) earlier[0].entries.push({ path: 'manifest.json', content: manifestBefore })
  return { message, entries: [...groups.at(-1)!, { path: 'manifest.json', content: JSON.stringify(manifest) }], earlier }
}

/** `key`, or `key` with a number after it when another file of the thread has that key: two files must never share a folder. */
function unusedKey(files: SessionManifestThreadFile[], key: string): string {
  const taken = new Set(files.map((file) => file.key))
  let candidate = key
  for (let suffix = 2; taken.has(candidate); suffix++) candidate = `${key}-${suffix}`
  return candidate
}
