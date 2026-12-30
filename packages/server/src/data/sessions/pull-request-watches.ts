import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { z } from 'zod'
import { getDatabase } from '../../db/database'
import { resourceLinks } from '../links/schema'


export const pullRequestWatchStateSchema = z.object({
  headSha: z.string().nullable(),
  failedChecks: z.array(z.string()),
  passReported: z.boolean(),
  passedChecks: z.array(z.string()),
  remarksThrough: z.string(),
  remarkIdsAtWatermark: z.array(z.string()),
  conflicting: z.boolean(),
  remarkOnlyWakes: z.number(),
  owedChecks: z.array(z.string()),
  checksAwaitedSince: z.string().nullable(),
  approvalChecks: z.array(z.string()).default([]),
  rerunChecks: z.array(z.object({ name: z.string(), previous: z.string() })).optional(),
})
export type PullRequestWatchState = z.infer<typeof pullRequestWatchStateSchema>

export interface PullRequestWatch {
  sessionId: string
  repository: string
  number: number
  watchId: string
  startedAt: number
  state: PullRequestWatchState
  actingUserKey: string | null
}

const rowSchema = z.object({
  session_id: z.string(),
  repository: z.string(),
  number: z.number(),
  watch_id: z.string(),
  watch_started_at: z.coerce.number(),
  watch_state: z.string(),
  watch_user_id: z.string().nullable(),
})

const WATCHABLE = sql`resource_links.source_kind = 'session' AND resource_links.target_kind = 'pr'
  AND resource_links.relation = 'pull-request' AND resource_links.status = 'active'`

const CLEARED = sql`watch_id = NULL, watch_started_at = NULL, watch_user_id = NULL, watch_state = NULL`

type ChangeListener = (sessionId: string) => void
const listeners = new Set<ChangeListener>()
const mergeWakes = new Set<string>()

const storedStates = new WeakMap<PullRequestWatch, string>()

export function onPullRequestWatchesChanged(listener: ChangeListener): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function emitPullRequestWatchesChanged(sessionId: string): void {
  for (const listener of listeners) listener(sessionId)
}

export async function startPullRequestWatch(
  sessionId: string,
  repository: string,
  number: number,
  state: PullRequestWatchState,
  actingUserKey: string | null,
  startedAt = Date.now(),
): Promise<PullRequestWatch> {
  const watch: PullRequestWatch = {
    sessionId, repository: repository.toLowerCase(), number, watchId: randomUUID(), startedAt, state, actingUserKey,
  }
  const started = (await getDatabase().run(sql`
    UPDATE ${resourceLinks} SET watch_id = ${watch.watchId}, watch_started_at = ${startedAt},
      watch_user_id = ${actingUserKey}, watch_state = ${JSON.stringify(state)}
    WHERE ${WATCHABLE} AND resource_links.source_id = ${sessionId}
      AND resource_links.repository = ${watch.repository} AND resource_links.number = ${number}
  `)).changes > 0
  if (!started) throw new Error('A session watches only a pull request it links.')
  emitPullRequestWatchesChanged(sessionId)
  return watch
}

/** The agent asked again for a watch that is on, so what it works on now also waits for the watch. */
export async function renewPullRequestWatch(watch: PullRequestWatch, startedAt = Date.now()): Promise<void> {
  await getDatabase().run(sql`UPDATE ${resourceLinks} SET watch_started_at = ${startedAt} WHERE resource_links.watch_id = ${watch.watchId}`)
}

export async function stopPullRequestWatch(sessionId: string, repository: string, number: number): Promise<boolean> {
  const stopped = (await getDatabase().run(sql`
    UPDATE ${resourceLinks} SET ${CLEARED}
    WHERE resource_links.source_kind = 'session' AND resource_links.source_id = ${sessionId} AND resource_links.target_kind = 'pr'
      AND resource_links.repository = ${repository.toLowerCase()} AND resource_links.number = ${number} AND resource_links.watch_id IS NOT NULL
  `)).changes > 0
  if (stopped) emitPullRequestWatchesChanged(sessionId)
  return stopped
}

export async function stopSessionPullRequestWatches(sessionId: string): Promise<boolean> {
  const stopped = (await getDatabase().run(sql`
    UPDATE ${resourceLinks} SET ${CLEARED}
    WHERE resource_links.source_kind = 'session' AND resource_links.source_id = ${sessionId} AND resource_links.watch_id IS NOT NULL
  `)).changes > 0
  if (stopped) emitPullRequestWatchesChanged(sessionId)
  return stopped
}

export async function endPullRequestWatch(watch: PullRequestWatch): Promise<boolean> {
  const ended = (await getDatabase().run(sql`
    UPDATE ${resourceLinks} SET ${CLEARED} WHERE resource_links.watch_id = ${watch.watchId}
  `)).changes > 0
  if (ended) emitPullRequestWatchesChanged(watch.sessionId)
  return ended
}

export async function claimPullRequestMergeWake(watch: PullRequestWatch, wake: () => Promise<void>): Promise<void> {
  if (mergeWakes.has(watch.sessionId)) return
  mergeWakes.add(watch.sessionId)
  try {
    if (await endPullRequestWatch(watch)) await wake()
  } finally {
    mergeWakes.delete(watch.sessionId)
    emitPullRequestWatchesChanged(watch.sessionId)
  }
}

export function isDeliveringPullRequestMergeWake(sessionId: string): boolean {
  return mergeWakes.has(sessionId)
}

export async function recordPullRequestWatchState(watch: PullRequestWatch, state: PullRequestWatchState): Promise<boolean> {
  return (await getDatabase().run(sql`
    UPDATE ${resourceLinks} SET watch_state = ${JSON.stringify(state)} WHERE resource_links.watch_id = ${watch.watchId}
  `)).changes > 0
}

export async function reopenPullRequestWatchChecks(
  watch: PullRequestWatch, headSha: string, checks: NonNullable<PullRequestWatchState['rerunChecks']>,
): Promise<boolean> {
  if (watch.state.headSha !== headSha || checks.length === 0) return false
  const next = {
    ...watch.state,
    passReported: false,
    rerunChecks: [...(watch.state.rerunChecks ?? []).filter(previous => !checks.some(check => check.name === previous.name)), ...checks],
  }
  const changed = (await getDatabase().run(sql`
    UPDATE ${resourceLinks} SET watch_id = ${randomUUID()}, watch_state = ${JSON.stringify(next)}
    WHERE resource_links.watch_id = ${watch.watchId} AND resource_links.watch_state = ${storedStates.get(watch) ?? JSON.stringify(watch.state)}
  `)).changes > 0
  if (changed) emitPullRequestWatchesChanged(watch.sessionId)
  return changed
}

export async function isPullRequestWatchedBySessions(repository: string, number: number, sessionIds: readonly string[]): Promise<boolean> {
  if (!sessionIds.length) return false
  return !!await getDatabase().get(sql`
    SELECT 1 FROM ${resourceLinks}
    WHERE ${WATCHABLE} AND resource_links.watch_id IS NOT NULL
      AND resource_links.repository = ${repository} AND resource_links.number = ${number}
      AND resource_links.source_id IN (${sql.join(sessionIds.map((sessionId) => sql`${sessionId}`), sql`, `)})
    LIMIT 1
  `)
}

export async function watchedPullRequests(repository: string): Promise<Set<number>> {
  const rows = z.object({ number: z.number() }).array().parse(await getDatabase().all(sql`
    SELECT resource_links.number FROM ${resourceLinks}
    WHERE ${WATCHABLE} AND resource_links.watch_id IS NOT NULL AND resource_links.repository = ${repository}
  `))
  return new Set(rows.map((row) => row.number))
}

export async function readPullRequestWatches(sessionIds?: readonly string[]): Promise<PullRequestWatch[]> {
  if (sessionIds && !sessionIds.length) return []
  const onlySessions = sessionIds
    ? sql` AND resource_links.source_id IN (${sql.join(sessionIds.map((sessionId) => sql`${sessionId}`), sql`, `)})`
    : sql``
  const rows = rowSchema.array().parse(await getDatabase().all(sql`
    SELECT resource_links.source_id AS session_id, resource_links.repository, resource_links.number, resource_links.watch_id,
      resource_links.watch_started_at, resource_links.watch_state, resource_links.watch_user_id
    FROM ${resourceLinks} WHERE resource_links.watch_id IS NOT NULL${onlySessions}
  `))
  return rows.map((row) => {
    const watch = {
      sessionId: row.session_id,
      repository: row.repository,
      number: row.number,
      watchId: row.watch_id,
      startedAt: row.watch_started_at,
      state: pullRequestWatchStateSchema.parse(JSON.parse(row.watch_state)),
      actingUserKey: row.watch_user_id,
    }
    storedStates.set(watch, row.watch_state)
    return watch
  })
}
