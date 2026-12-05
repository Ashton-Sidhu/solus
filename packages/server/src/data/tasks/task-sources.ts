import { issueSourceKey, type IssueSource } from '@solus/contracts/task-sources'
import type { IssueSourceState } from '@solus/contracts/task-types'
import { createLogger } from '../../logger'
import { captureActingScope, withActingScope, type ActingScope } from '../../connection-credentials/acting-scope'
import { classifyProviderFailure } from './providers/failures'
import { taskAdapters } from './providers/registry'
import { notifyTaskAssignments } from './task-assignment'
import { storeSourceRead } from './task-cache'
import {
  ensureTaskSource,
  loadTaskSourceAccess,
  loadTaskSources,
  recordTaskSourceAccess,
  taskSourceLabel,
  type StoredTaskSource,
  type TaskSourceAccess,
} from './task-source-store'
import { emitChanged } from './task-store'

/**
 * The one owner of the freshness of task sources
 * (docs/plans/provider-owned-tasks.md §5). A task source belongs to no
 * project: the client sends the sources of the person's settings
 * (`issuesSources`). The host reads each source that is not fresh, one read at
 * a time for each source, and reads the wanted sources again on a timer. Two
 * people who want one source cause one read. A read runs with the credentials
 * of the person who asked, and only a read that the provider answered lets
 * that person see the tasks of the source.
 */

const log = createLogger('main', 'task-sources')

/** A source read newer than this is fresh: a `stale` refresh does not read it again. */
export const SOURCE_FRESH_MS = 30_000
/** How often the host reads the wanted sources again. */
export const SOURCE_POLL_MS = 5 * 60_000
/** How long a source stays wanted after the last client asked for it. */
export const SOURCE_WANTED_MS = 15 * 60_000
/** With more changed tasks than this, one unnamed change tells clients to read the whole list. */
const MAX_NAMED_CHANGES = 5

interface SourceWant {
  source: IssueSource
  personKey: string
  /** Whose credentials a later read of the timer uses. Null outside a request. */
  scope: ActingScope | null
  wantedAt: number
}

/** The last want of each person, for each source. */
const wants = new Map<string, Map<string, SourceWant>>()
/** The one read in flight for each source. */
const reads = new Map<string, Promise<void>>()
/** The people who asked while another person's read was in flight, and have no access yet. */
const waiting = new Map<string, Map<string, IssueSource>>()
/** When each person's last read of a source started, so a source that fails is not read on each call. */
const attempts = new Map<string, number>()
const changeListeners = new Set<(sourceKeys: string[]) => void>()
let pollTimer: ReturnType<typeof setInterval> | null = null

function attemptKey(personKey: string, sourceKey: string): string {
  return `${personKey}\0${sourceKey}`
}

/** Hear each end of a source read: what `issues.sourcesChanged` carries. */
export function onTaskSourcesChanged(listener: (sourceKeys: string[]) => void): () => void {
  changeListeners.add(listener)
  return () => changeListeners.delete(listener)
}

function announce(sourceKeys: string[]): void {
  for (const listener of changeListeners) {
    try {
      listener(sourceKeys)
    } catch (error) {
      log.error('task_sources_changed_listener_failed', { error: error instanceof Error ? error.message : String(error) })
    }
  }
}

function sourceState(
  sourceKey: string,
  source: IssueSource,
  stored: StoredTaskSource | undefined,
  access: TaskSourceAccess | undefined,
): IssueSourceState {
  // The cache is shared, but a person sees what a source holds only after their own connection read it.
  const visible = stored && access?.checkedAt != null && stored.fetchedAt !== null ? stored : null
  const state: IssueSourceState = {
    sourceKey,
    source,
    label: visible?.label ?? taskSourceLabel(source),
    columns: visible?.columns ?? [],
    health: access?.health ?? 'ok',
  }
  if (access?.message) state.message = access.message
  if (visible?.fetchedAt != null) state.fetchedAt = visible.fetchedAt
  if (visible?.truncated) state.truncated = true
  if (visible?.nextCursor) state.nextCursor = visible.nextCursor
  if (reads.has(sourceKey)) state.refreshing = true
  return state
}

/**
 * The task sources the person names, as the host last read them for that
 * person, in the order given and each one time. The call also says that the
 * person wants these sources: the host reads each one that is older than
 * `SOURCE_FRESH_MS`, or every one with `refresh: 'force'`, and does not wait
 * for the reads. A source that this person's connection never read is
 * answered with no columns and `refreshing`; the read that this call starts
 * gives its `health`.
 */
export async function issuesSources(
  sources: readonly IssueSource[],
  personKey: string,
  options: { refresh?: 'stale' | 'force'; now?: number } = {},
): Promise<IssueSourceState[]> {
  const now = options.now ?? Date.now()
  const scope = captureActingScope()
  // The same board twice would show each of its tasks twice.
  const listed = new Map<string, IssueSource>()
  for (const source of sources) if (!listed.has(issueSourceKey(source))) listed.set(issueSourceKey(source), source)
  const sourceKeys = [...listed.keys()]
  for (const [sourceKey, source] of listed) {
    await ensureTaskSource(sourceKey, source)
    let wanted = wants.get(sourceKey)
    if (!wanted) wants.set(sourceKey, wanted = new Map())
    wanted.set(personKey, { source, personKey, scope, wantedAt: now })
  }
  const stored = await loadTaskSources(sourceKeys)
  const access = await loadTaskSourceAccess(personKey, sourceKeys)
  for (const [sourceKey, source] of listed) {
    const hasRead = access.get(sourceKey)?.checkedAt != null
    const lastRead = Math.max(attempts.get(attemptKey(personKey, sourceKey)) ?? 0, hasRead ? stored.get(sourceKey)?.fetchedAt ?? 0 : 0)
    if (options.refresh === 'force' || now - lastRead >= SOURCE_FRESH_MS) void readTaskSource(source, personKey, now)
  }
  return [...listed].map(([sourceKey, source]) => sourceState(sourceKey, source, stored.get(sourceKey), access.get(sourceKey)))
}

/**
 * Read one source from its provider with the acting person's credentials, and
 * write the answer over the cache. One read is in flight for each source: a
 * second caller gets the same read. A person with no access who asks during
 * another person's read gets their own read after it, because only their own
 * connection can give them access. A failed read keeps the tasks the host had.
 * Never rejects: the result is the person's `health` of the source.
 */
export function readTaskSource(source: IssueSource, personKey: string, now = Date.now()): Promise<void> {
  const sourceKey = issueSourceKey(source)
  const inFlight = reads.get(sourceKey)
  if (inFlight) {
    let queue = waiting.get(sourceKey)
    if (!queue) waiting.set(sourceKey, queue = new Map())
    queue.set(personKey, source)
    return inFlight
  }
  attempts.set(attemptKey(personKey, sourceKey), now)
  const read = runSourceRead(sourceKey, source, personKey).finally(() => {
    reads.delete(sourceKey)
    announce([sourceKey])
    void readForWaiting(sourceKey)
  })
  reads.set(sourceKey, read)
  return read
}

async function runSourceRead(sourceKey: string, source: IssueSource, personKey: string): Promise<void> {
  try {
    const hadAccess = (await loadTaskSourceAccess(personKey, [sourceKey])).get(sourceKey)?.checkedAt != null
    const answer = await taskAdapters().source(source.kind).read(source)
    const { changed, assigned } = await storeSourceRead(source, answer)
    await recordTaskSourceAccess(personKey, sourceKey, { checkedAt: Date.now() })
    await notifyTaskAssignments(assigned, personKey).catch((error) => {
      log.warn('task_assignment_notify_failed', { sourceKey, error: error instanceof Error ? error.message : String(error) })
    })
    // A person who sees the source for the first time sees each of its tasks for the first time.
    if (!hadAccess || changed.length > MAX_NAMED_CHANGES) emitChanged()
    else for (const taskId of changed) emitChanged(taskId)
  } catch (error) {
    const failure = classifyProviderFailure(error)
    log.warn('task_source_read_failed', { sourceKey, health: failure.health, error: failure.message })
    await recordTaskSourceAccess(personKey, sourceKey, failure).catch((storeError) => {
      log.error('task_source_access_write_failed', { sourceKey, error: storeError instanceof Error ? storeError.message : String(storeError) })
    })
  }
}

/** Append one explicit page. Concurrent clicks share a read; a failed page retains its cursor and rows. */
export function loadMoreTaskSource(source: IssueSource, personKey: string): Promise<void> {
  const sourceKey = issueSourceKey(source)
  const held = reads.get(sourceKey)
  if (held) return held
  const read = (async () => {
    const stored = (await loadTaskSources([sourceKey])).get(sourceKey)
    const access = (await loadTaskSourceAccess(personKey, [sourceKey])).get(sourceKey)
    if (!access?.checkedAt) throw new Error('Read this source before loading more tasks.')
    if (!stored?.nextCursor) return
    try {
      const held = { label: stored.label, columns: stored.columns, writeState: stored.writeState }
      const page = await taskAdapters().source(source.kind).read(source, stored.nextCursor, held)
      await storeSourceRead(source, page, Date.now(), true)
      await recordTaskSourceAccess(personKey, sourceKey, { checkedAt: Date.now() })
      emitChanged()
    } catch (error) {
      await recordTaskSourceAccess(personKey, sourceKey, classifyProviderFailure(error))
      throw error
    }
  })().finally(() => { reads.delete(sourceKey); announce([sourceKey]); void readForWaiting(sourceKey) })
  reads.set(sourceKey, read)
  return read
}

/** Give each person who waited for another person's read their own read, when they still have no access. */
async function readForWaiting(sourceKey: string): Promise<void> {
  const queue = waiting.get(sourceKey)
  waiting.delete(sourceKey)
  if (!queue) return
  for (const [personKey, source] of queue) {
    const hasRead = (await loadTaskSourceAccess(personKey, [sourceKey])).get(sourceKey)?.checkedAt != null
    if (hasRead) continue
    const scope = wants.get(sourceKey)?.get(personKey)?.scope ?? null
    await (scope ? withActingScope(scope, () => readTaskSource(source, personKey)) : readTaskSource(source, personKey))
  }
}

/**
 * Read again each source that a client asked for in the last
 * `SOURCE_WANTED_MS`, with the credentials of the person who asked last.
 * The timer calls this; a test calls it with its own clock.
 */
export async function readWantedTaskSources(now = Date.now()): Promise<void> {
  const pending: Promise<void>[] = []
  for (const [sourceKey, wanted] of wants) {
    for (const [personKey, want] of wanted) if (now - want.wantedAt > SOURCE_WANTED_MS) wanted.delete(personKey)
    if (!wanted.size) {
      wants.delete(sourceKey)
      continue
    }
    const latest = [...wanted.values()].reduce((left, right) => right.wantedAt > left.wantedAt ? right : left)
    const read = () => readTaskSource(latest.source, latest.personKey, now)
    pending.push(latest.scope ? withActingScope(latest.scope, read) : read())
  }
  await Promise.all(pending)
}

/** Start the timer that keeps the wanted sources fresh. It does not keep the process alive. */
export function startTaskSourcePolling(): void {
  if (pollTimer) return
  pollTimer = setInterval(() => void readWantedTaskSources(), SOURCE_POLL_MS)
  pollTimer.unref?.()
}

/** Stop the timer, at shutdown. */
export function stopTaskSourcePolling(): void {
  if (pollTimer) clearInterval(pollTimer)
  pollTimer = null
}

/** Tests only: wait until no source read is in flight, the reads for waiting people included. */
export async function taskSourceReadsEnd(): Promise<void> {
  while (reads.size || waiting.size) {
    await Promise.all(reads.values())
    await new Promise((resolve) => setImmediate(resolve))
  }
}

/** Tests only: forget every want, attempt and queued read. */
export function resetTaskSourcesForTests(): void {
  stopTaskSourcePolling()
  wants.clear()
  waiting.clear()
  attempts.clear()
  reads.clear()
}
