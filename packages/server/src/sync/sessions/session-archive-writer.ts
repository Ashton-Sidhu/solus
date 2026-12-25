import { reasoningEffortSchema } from '@solus/contracts/reasoning-effort'
import type { DatabaseSync } from 'node:sqlite'
import { randomUUID } from 'node:crypto'
import { createReadStream, createWriteStream, existsSync } from 'node:fs'
import { copyFile, mkdtemp, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { createZstdDecompress } from 'node:zlib'
import { z } from 'zod'
import type { AgentId, PermissionMode, ReasoningEffort, SessionLineageMember, TurnSnapshot } from '@solus/contracts/types'
import { sessionStarterSchema } from '@solus/contracts/session-starter'
import { agentIdSchema } from '@solus/contracts/types'
import { ANY_ORGANIZATION } from '../../admission/principal'
import { resolveSessionLineageById } from '../../data/sessions/session-lineage'
import { getSessionRecord } from '../../data/sessions/session-records'
import { readSessionStorage } from '../../data/sessions/session-storage'
import { getDb, withTx } from '../../db'
import { runAsync } from '../../git/exec'
import { resolveRepoRoot, resolveRepositoryKey } from '../../git/git-helpers'
import { CHAT_FOLDER_REF, writeChatFolderBundle } from '../../git/chat-folder-bundle'
import { checkpointCommit, writeCheckpointCodeBundle, writeTurnCodeBundle, type TurnCodeBundle } from '../../git/session-code-bundle'
import { getSessionBaseSha, getSessionPaths, listTurnSnapshots, snapshotIndexTree, snapshotLiveTree } from '../../git/session-snapshots'
import { createLogger } from '../../logger'
import { resolveHomePath } from '../../platform/paths'
import { captureActingScope, withActingScope, withUserScope } from '../../connection-credentials/acting-scope'
import { emptySessionManifest, checkpointIsNewer, lastHeadOf, THREAD_PIECE_BYTES, type SessionManifest, type SessionManifestCheckpointCode, type SessionManifestCheckpointFolder, type SessionManifestCodeBundle, type SessionManifestRepositoryCode, type SessionManifestThreadFile, type SessionManifestUnchangedMember, type SessionManifestTurn } from './session-manifest'
import { fileDigest } from './session-repository'
import type { GitFileEntry } from '../git-storage/git-repository'
import { SessionHeadMovedError, UnsupportedSessionManifestError, sessionRepositoryName, type SessionRepositories, type SessionRepository, type TurnCommit } from './session-repository'
import type { EndedTurn } from '../mirror/turn-diff-mirror'

const log = createLogger('SessionArchive', 'session-archive-writer.ts')


export interface ThreadFile {
  key: string
  relativePath: string
  path: string
  whole?: boolean
  zstd?: boolean
}

export interface ArchiveFolder {
  path: string
  name: string
}

export interface SessionPlace {
  organizationId: string
  workTree: string | null
  chatFolder: string | null
  folders: ArchiveFolder[]
}

export interface TurnEnd {
  sessionId: string
  organizationId: string
  provider: AgentId
  threadId: string
  projectPath?: string
  workTree?: string
  folders?: ArchiveFolder[]
  partial: boolean
  endedAt?: number
  model?: string
  reasoningEffort?: ReasoningEffort
  permissionMode?: PermissionMode
}

const repositoryFactsSchema = z.object({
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
  reasoningEffort: reasoningEffortSchema.optional(),
  permissionMode: z.enum(['supervised', 'accept-edits', 'auto', 'full-access', 'plan']).optional(),
  title: z.string().nullable().optional(),
  startedBy: sessionStarterSchema.nullable().optional(),
  parentSessionId: z.string().nullable().optional(),
  rootSessionId: z.string().nullable().optional(),
  lineage: z.array(z.object({ threadId: z.string(), provider: z.string(), startedAs: z.enum(['start', 'fork', 'handoff']) })).optional(),
  lastProjectRoot: z.string().nullable().optional(),
  files: z.array(z.object({ key: z.string(), relativePath: z.string(), path: z.string(), length: z.number(), whole: z.boolean().optional(), zstd: z.boolean().optional() })),
  repositories: z.array(repositoryFactsSchema),
  unchangedMembers: z.array(unchangedMemberSchema),
})
type PendingTurn = z.infer<typeof pendingTurnSchema>
type RepositoryFacts = z.infer<typeof repositoryFactsSchema>

const pendingRowSchema = z.object({ operation_id: z.string(), facts: z.string() })
const sessionIdRowSchema = z.object({ session_id: z.string() })
const storageErrorRowSchema = z.object({ error: z.string().nullable() }).nullish()

export interface SessionArchiveDeps {
  repositories: SessionRepositories
  threadFiles(provider: AgentId, threadId: string, projectPath: string | undefined): Promise<ThreadFile[]>
  database?: () => DatabaseSync
  now?: () => number
  retryMs?: number
  onCommit?: (sessionId: string) => void
  turnDiff?: (turn: EndedTurn) => Promise<void>
  sessionPlace?: (sessionId: string) => Promise<SessionPlace | null>
}

const MAX_RETRY_MS = 30 * 60_000
const UNUSED = `pushed_head IS NULL AND reported_head IS NULL AND cloud_scope IS NULL AND newer_copy_host_id IS NULL
  AND NOT EXISTS (SELECT 1 FROM session_storage_turns WHERE session_storage_turns.session_id = session_storage.session_id)
  AND EXISTS (SELECT 1 FROM session_records WHERE session_records.session_id = session_storage.session_id AND session_records.last_activity_at < ?)`
const COMMIT_BYTES = 48 * 1024 * 1024

export class SessionArchiveWriter {
  private readonly database: () => DatabaseSync
  private readonly now: () => number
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

  resume(): void {
    const rows = sessionIdRowSchema.array().parse(this.database().prepare('SELECT DISTINCT session_id FROM session_storage_turns').all())
    for (const row of rows) this.schedule(row.session_id)
  }

  async idle(): Promise<void> {
    await this.queue
  }

  async waitForSession(sessionId: string, timeoutMs: number): Promise<boolean> {
    const wait = async (): Promise<boolean> => {
      for (;;) {
        const capture = this.sessionJobs.get(sessionId)
        if (capture) await capture
        const commit = this.sessionCommits.get(sessionId)
        if (commit) await commit
        if (capture !== this.sessionJobs.get(sessionId) || commit !== this.sessionCommits.get(sessionId)) continue
        const row = storageErrorRowSchema.parse(this.database().prepare('SELECT error FROM session_storage WHERE session_id = ?').get(sessionId))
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

  async checkpoint(sessionId: string): Promise<void> {
    const place = await this.deps.sessionPlace?.(sessionId)
    if (!place) return
    if (!readSessionStorage(sessionId, this.database())) await this.recordAgain(sessionId, place)
    if (!await this.waitForSession(sessionId, 60_000)) throw new Error('The last turn of the session is not in its repository yet.')
    const scope = captureActingScope()
    const job = () => scope ? withActingScope(scope, () => this.writeCheckpoint(sessionId, place)) : withUserScope(null, () => this.writeCheckpoint(sessionId, place))
    const run = this.queue.then(job)
    this.queue = run.then(() => {}, () => {})
    await run
  }

  private async recordAgain(sessionId: string, place: SessionPlace): Promise<void> {
    const record = await getSessionRecord(ANY_ORGANIZATION, sessionId)
    if (!record) return
    const thread = resolveSessionLineageById(sessionId, this.database())?.members.at(-1)
    await this.turnEnded({
      sessionId, organizationId: place.organizationId, provider: thread?.provider ?? record.provider, threadId: thread?.providerSessionId ?? sessionId,
      projectPath: place.workTree ?? undefined, workTree: place.workTree ?? undefined, folders: place.folders, partial: false,
      endedAt: record.lastActivityAt, model: record.model ?? undefined, reasoningEffort: record.reasoningEffort ?? undefined,
    })
  }

  async deleteUnused(idleMs: number): Promise<number> {
    const lastActivity = this.now() - idleMs
    const rows = sessionIdRowSchema.array().parse(this.database().prepare(`SELECT session_id FROM session_storage WHERE ${UNUSED}`).all(lastActivity))
    let count = 0
    for (const { session_id: sessionId } of rows) {
      // One job for each session, so that a turn that ends during the sweep does not wait for all of it.
      const run = this.queue.then(() => withUserScope(null, () => this.deleteIfUnused(sessionId, lastActivity)))
      this.queue = run.then(() => {}, (error) => {
        log.warn('session_repository_delete_failed', { sessionId, error: error instanceof Error ? error.message : String(error) })
      })
      if (await run.catch(() => false)) count++
    }
    if (count > 0) log.info('session_repositories_deleted', { count })
    return count
  }

  private async deleteIfUnused(sessionId: string, lastActivity: number): Promise<boolean> {
    const storage = this.stopped ? null : readSessionStorage(sessionId, this.database())
    if (!storage) return false
    const repository = this.deps.repositories.named(storage.repository)
    if (existsSync(repository.path)) {
      const head = await repository.head()
      if (!head || !await this.canRecordAgain(await repository.readManifest(head))) return false
    }
    const deleted = this.database().prepare(`DELETE FROM session_storage WHERE session_id = ? AND ${UNUSED}`).run(sessionId, lastActivity)
    if (!deleted.changes) return false
    await rm(repository.path, { recursive: true, force: true })
    return true
  }

  private async canRecordAgain(manifest: SessionManifest): Promise<boolean> {
    const [thread, ...earlier] = manifest.threads
    const provider = agentIdSchema.safeParse(thread?.provider)
    if (!thread?.files.length || earlier.length || !provider.success) return false
    const files = await this.deps.threadFiles(provider.data, thread.threadId, manifest.lastProjectRoot ?? undefined).catch(() => [])
    for (const known of thread.files) {
      const file = files.find((candidate) => candidate.relativePath === known.relativePath)
      if (!file || (await contentLength(file).catch(() => 0)) < (known.whole ? 0 : known.length)) return false
    }
    return true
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
      const keptFolder = checkpointIsNewer(manifest) ? manifest.checkpoint!.folder : undefined
      const folder = await chatFolderOf(repositories.length ? null : place.chatFolder, keptFolder, join(scratch, 'folder'), (file) => repository.storeCodeBundle(file))
      if (!code.length && !membersMoved && folder?.tree === keptFolder?.tree) return
      manifest.unchangedMembers = unchanged
      const kept = checkpointIsNewer(manifest) ? manifest.checkpoint!.code.filter((entry) => !code.some((changed) => changed.repository === entry.repository)) : []
      manifest.checkpoint = { at, code: [...kept, ...code], folder }
      const commit = await repository.commit({ expectedHead: head, message: `Solus session checkpoint ${at}`, entries: [{ path: 'manifest.json', content: JSON.stringify(manifest) }] })
      db.prepare('UPDATE session_storage SET head = ?, error = NULL WHERE session_id = ?').run(commit, sessionId)
      log.info('session_checkpoint_written', { sessionId, repositories: code.length, folder: folder?.bundle.kind ?? null })
      this.deps.onCommit?.(sessionId)
    } finally {
      await rm(scratch, { recursive: true, force: true })
    }
  }

  async stayingChangedFiles(sessionId: string): Promise<number> {
    const place = await this.deps.sessionPlace?.(sessionId)
    if (!place) return 0
    let count = 0
    for (const facts of await repositoryFactsOf(sessionId, place.workTree ?? undefined, place.folders)) {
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
      const length = await stat(file.path).then((stats) => stats.size, () => null)
      if (length !== null) files.push({ ...file, length: file.whole || file.zstd ? 0 : length })
    }
    const repositories = await repositoryFactsOf(turn.sessionId, turn.workTree, turn.folders ?? [], endedAt).catch(() => [])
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
    const scope = captureActingScope()
    const job = () => scope ? withActingScope(scope, () => this.writePending(sessionId)) : withUserScope(null, () => this.writePending(sessionId))
    this.queue = this.queue.then(job).then(
      () => { this.clearRetry(sessionId) },
      (error) => { this.failed(sessionId, error instanceof Error ? error : new Error(String(error))) },
    )
    const scheduled = this.queue
    this.sessionCommits.set(sessionId, scheduled)
    void scheduled.then(() => { if (this.sessionCommits.get(sessionId) === scheduled) this.sessionCommits.delete(sessionId) })
  }

  private failed(sessionId: string, error: Error): void {
    const unsupported = error instanceof UnsupportedSessionManifestError
    log.warn('session_turn_commit_failed', { sessionId, error: error.message })
    this.database().prepare('UPDATE session_storage SET error = ? WHERE session_id = ?')
      .run(unsupported ? error.message : 'The turn could not be written to the session repository; Solus will try again.', sessionId)
    if (unsupported) {
      this.clearRetry(sessionId)
      return
    }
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
      let pending: PendingTurn
      try {
        pending = pendingTurnSchema.parse(JSON.parse(row.facts))
      } catch (error) {
        if (error instanceof SyntaxError || error instanceof z.ZodError) {
          log.warn('session_turn_unparseable_dropped', {
            sessionId,
            operationId: row.operation_id,
            error: error.message,
          })
          db.prepare('DELETE FROM session_storage_turns WHERE operation_id = ?').run(row.operation_id)
          continue
        }
        throw error
      }
      const repository = this.deps.repositories.named(storage.repository)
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

  private async commitTurn(repository: SessionRepository, head: string | null, manifest: SessionManifest, operationId: string, pending: PendingTurn): Promise<string | null> {
    const index = manifest.turns.length
    const scratch = await mkdtemp(join(tmpdir(), 'solus-session-turn-'))
    try {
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
      const changedFiles = turn.code.some((code) => code.snapshots.length > 0 && code.snapshots[0]!.fromTreeSha !== code.snapshots.at(-1)!.toTreeSha)
      if (!entries.length && !changedFiles && !turn.code.some((code) => code.bundle?.kind === 'stored')) return head
      writeSessionFacts(manifest, pending)
      manifest.turns.push(turn)
      try {
        return await repository.commit({ expectedHead: head, ...turnCommits(`Solus session turn ${index} ${operationId}`, entries, manifest, manifestBefore) })
      } catch (error) {
        if (error instanceof SessionHeadMovedError) log.warn('session_repository_head_moved', { sessionId: manifest.session.id })
        throw error
      }
    } finally {
      await rm(scratch, { recursive: true, force: true })
    }
  }
}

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
    if (file.zstd) {
      source = join(scratch, `unpacked-${entries.length}-${known.key}`)
      await pipeline(createReadStream(file.path), createZstdDecompress(), createWriteStream(source))
      length = (await stat(source)).size
    }
    if (file.whole) {
      source = join(scratch, `whole-${entries.length}-${known.key}`)
      if (!await copyFile(file.path, source).then(() => true, () => false)) continue
      const digest = await fileDigest(source)
      if (digest.sha256 === known.sha256) continue
      Object.assign(known, { length: 0, parts: [], sha256: digest.sha256 })
      length = digest.bytes
    } else if (length < known.length) {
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

async function contentLength(file: ThreadFile): Promise<number> {
  if (!file.zstd) return (await stat(file.path)).size
  let length = 0
  await pipeline(createReadStream(file.path), createZstdDecompress(), async (chunks) => { for await (const chunk of chunks) length += chunk.length })
  return length
}

async function repositoryFactsOf(sessionId: string, workTree: string | undefined, folders: readonly ArchiveFolder[], snapshotsThrough = Infinity): Promise<RepositoryFacts[]> {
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
    const snapshotCount = snapshots.findLastIndex((snapshot) => snapshot.timestamp <= snapshotsThrough) + 1
    facts.push({ name, working: place.working, workTree: tree, repoRoot, snapshotCount, headSha: headSha || null, branch: branch || null,
      sessionPaths: sessionPaths ?? { turnPaths: [], sessionChangedFiles: [] } })
  }
  return facts
}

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

function keptUnchanged(manifest: SessionManifest, members: SessionManifestUnchangedMember[]): SessionManifestUnchangedMember[] {
  return members.filter((member) => !manifest.repositories.some((repository) => repository.name === member.name))
}

async function changedPathsOf(repoRoot: string): Promise<string[]> {
  const fields = (await runAsync('git', ['status', '--porcelain=v1', '-z', '--untracked-files=all'], repoRoot, { raw: true }).catch(() => '')).split('\0')
  const paths: string[] = []
  for (let index = 0; index < fields.length; index++) {
    const field = fields[index]!
    if (field.length < 4) continue
    paths.push(field.slice(3))
    if (field[0] === 'R' || field[0] === 'C') index++
  }
  return paths
}

async function remoteUrlOf(repoRoot: string): Promise<string | null> {
  const url = await runAsync('git', ['config', '--get', 'remote.origin.url'], repoRoot).catch(() => '')
  if (!url) return null
  try {
    const parsed = new URL(url)
    parsed.username = ''
    parsed.password = ''
    return parsed.toString()
  } catch {
    return url
  }
}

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
  if (facts.working) for (const other of manifest.repositories) if (other !== entry) other.working = false
  return manifest.turns.flatMap((turn) => turn.code.filter((code) => code.repository === facts.name))
}

function carriedOf(earlier: SessionManifestRepositoryCode[]): string[] {
  const snapshots = earlier.flatMap((code) => code.snapshots)
  const lastHead = earlier.map((code) => code.head.sha).filter(Boolean).at(-1)
  return [...new Set([snapshots.at(-1)?.sha, lastHead].filter((sha): sha is string => !!sha))]
}

type StoreCodeBundle = (file: string) => Promise<{ sha256: string; bytes: number }>

async function storedBundle(bundle: TurnCodeBundle | { kind: 'failed' }, file: string, store: StoreCodeBundle): Promise<SessionManifestCodeBundle> {
  return bundle.kind === 'written' ? { kind: 'stored', ...await store(file), refs: bundle.refs } : bundle
}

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
    log.warn('session_code_bundle_failed', { sessionId, repository: facts.name, error: error instanceof Error ? error.message : String(error) })
    return { kind: 'failed' as const }
  })
  return { repository: facts.name, head: { sha: facts.headSha, branch: facts.branch }, snapshots, bundle: await storedBundle(bundle, bundleFile, store) }
}

async function checkpointCode(manifest: SessionManifest, facts: RepositoryFacts, at: number, bundleFile: string, store: StoreCodeBundle): Promise<SessionManifestCheckpointCode | null> {
  const sessionId = manifest.session.id
  const baseSha = getSessionBaseSha(facts.repoRoot, sessionId)
  if (!baseSha) return null
  const treeSha = await snapshotLiveTree(facts.workTree, facts.repoRoot)
  const indexTreeSha = await snapshotIndexTree(facts.workTree, facts.repoRoot)
  const kept = checkpointIsNewer(manifest) ? manifest.checkpoint!.code.find((code) => code.repository === facts.name) : undefined
  const earlier = manifest.turns.flatMap((turn) => turn.code.filter((code) => code.repository === facts.name))
  const lastSnapshot = earlier.flatMap((code) => code.snapshots).at(-1)
  const lastTree = kept?.treeSha ?? lastSnapshot?.toTreeSha ?? await runAsync('git', ['rev-parse', `${baseSha}^{tree}`], facts.repoRoot)
  const lastHead = kept?.head.sha ?? lastHeadOf(manifest, facts.name)?.sha ?? baseSha
  if (treeSha === lastTree && facts.headSha === lastHead && (!indexTreeSha ||
    indexTreeSha === (kept?.indexTreeSha ?? await runAsync('git', ['rev-parse', `${lastHead}^{tree}`], facts.repoRoot).catch(() => null)))) return null
  await describeRepository(manifest, facts, baseSha)
  const commit = await checkpointCommit(facts.repoRoot, sessionId, treeSha, lastSnapshot?.sha ?? baseSha, at)
  const indexCommit = indexTreeSha ? await checkpointCommit(facts.repoRoot, sessionId, indexTreeSha, commit, at) : undefined
  const bundle = await writeCheckpointCodeBundle(facts.repoRoot, { sessionId, commit, indexCommit, headSha: facts.headSha, carried: carriedOf(earlier) }, bundleFile)
  return { repository: facts.name, head: { sha: facts.headSha, branch: facts.branch }, treeSha, indexTreeSha, commit, bundle: await storedBundle(bundle, bundleFile, store) }
}

async function chatFolderOf(chatFolder: string | null, kept: SessionManifestCheckpointFolder | undefined, scratch: string, store: StoreCodeBundle): Promise<SessionManifestCheckpointFolder | undefined> {
  if (!chatFolder) return undefined
  const file = join(scratch, 'folder.bundle')
  const bundle = await writeChatFolderBundle(chatFolder, join(scratch, 'git'), file)
  if (bundle.kind === 'empty') return undefined
  if (bundle.tree === kept?.tree) return kept
  if (bundle.kind === 'too-large') return { tree: bundle.tree, bundle: { kind: 'too-large', bytes: bundle.bytes } }
  return { tree: bundle.tree, bundle: { kind: 'stored', ...await store(file), refs: { [CHAT_FOLDER_REF]: bundle.commit } } }
}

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

function unusedKey(files: SessionManifestThreadFile[], key: string): string {
  const taken = new Set(files.map((file) => file.key))
  let candidate = key
  for (let suffix = 2; taken.has(candidate); suffix++) candidate = `${key}-${suffix}`
  return candidate
}

const FIRST_SWEEP_MS = 10 * 60_000
const SWEEP_INTERVAL_MS = 24 * 60 * 60_000

export function startSessionRepositorySweep(archive: Pick<SessionArchiveWriter, 'deleteUnused'>, retentionDays: () => number): () => void {
  let timer = setTimeout(async function sweep() {
    await archive.deleteUnused(retentionDays() * 24 * 60 * 60_000).catch((error) => {
      log.warn('session_repository_sweep_failed', { error: error instanceof Error ? error.message : String(error) })
    })
    timer = setTimeout(sweep, SWEEP_INTERVAL_MS).unref()
  }, FIRST_SWEEP_MS).unref()
  return () => clearTimeout(timer)
}
