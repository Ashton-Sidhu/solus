import { sql, type SQL } from 'drizzle-orm'
import { z } from 'zod'
import { UNSETTLED_SESSION_STATE, type SessionSettledBy, type SessionState } from '@solus/contracts/session-state'
import { getHostId } from '../../admission/auth'
import { LOCAL_ORGANIZATION_ID } from '../../admission/principal'
import { afterDatabaseCommit, getDatabase, type Db } from '../../db/database'
import { isApiMode } from '../../host/api-mode'
import { cloudOrganizationId } from '../../host/machine-kind'
import { sessionCloudCopyRefusal } from '../../host/policy/host-policy-store'
import { OBSERVATION_JOIN } from '../links/pull-request-observations'
import { resourceLinks } from '../links/schema'
import { isDeliveringPullRequestMergeWake, stopSessionPullRequestWatches } from './pull-request-watches'
import { session } from './schema'
import { ensureSessionRow } from './session-identity'
import { stateFromColumns } from './session-state-columns'

/*
 * The only writer of the state that all people share: settled_at, settled_by, active_since, kept_open_at and
 * auto_settle_disabled_at. `changeSessionStates` changes a session at its home. `replicateSessionState` writes what
 * the home reported into a copy. A row is one or the other, and each function skips the rows of the other kind.
 */

export type SessionStateChange =
  /** Automatic, so a session that is kept open, or whose automatic settling is off, stays as it is. */
  | { kind: 'settle'; by: Exclude<SessionSettledBy, 'person' | 'idle'> }
  /** A person or an agent asked for it. Nothing settles the session automatically before its next prompt. */
  | { kind: 'reopen' }
  | { kind: 'reopen-finished-task' }
  /** `followsEndedPullRequest`: the wake that reports a merge. The merge still settles the session after that turn. */
  | { kind: 'prompt'; followsEndedPullRequest?: boolean }
  | { kind: 'auto-settle'; isEnabled: boolean }

/** What a host tells its copy. The last two decide later automatic settling, which a copy does when it becomes the home. */
export interface ReportedSessionState {
  state: SessionState | null
  activeSince?: number | null
  keptOpenAt?: number | null
}

const rowSchema = z.object({
  session_id: z.string(),
  settled_at: z.number().nullable(),
  auto_settle_disabled_at: z.number().nullable(),
  settled_by: z.enum(['person', 'pull-request', 'issue', 'idle']).nullable(),
})
const COLUMNS = sql`session_id, auto_settle_disabled_at, settled_at, settled_by`

type ChangeListener = (sessionId: string, state: SessionState, justSettled?: boolean) => void
const listeners = new Set<ChangeListener>()

export function onSessionStateChanged(listener: ChangeListener): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** The row of a session whose home is another host: a personal session in Solus Cloud, or a child that runs on another host. */
export function isHostCopy(): SQL {
  return isApiMode()
    ? sql`session_records.organization_id LIKE 'person:%'`
    : sql`(session_records.runner_host_id IS NOT NULL AND session_records.runner_host_id <> ${getHostId()})`
}

/** Clients list the organization sessions of this cloud machine from the Solus API, unless a policy keeps them here. */
export function solusApiKeepsSessions(): boolean {
  const organizationId = isApiMode() ? null : cloudOrganizationId()
  if (!organizationId) return false
  const refusal = sessionCloudCopyRefusal(organizationId)
  return refusal !== 'cloud-off' && refusal !== 'policy-forbids'
}

function isSolusApiCopy(): SQL {
  return solusApiKeepsSessions()
    ? sql`(session_records.publication = 'published' AND session_records.organization_id <> ${LOCAL_ORGANIZATION_ID})`
    : sql`1 = 0`
}

/** True when the pull requests and tasks of a session may settle it. A merge that a watch still has to report may not. */
function maySettle(by: SessionSettledBy): SQL {
  return sql`session_records.settled_at IS NULL AND session_records.auto_settle_disabled_at IS NULL AND session_records.kept_open_at IS NULL
    AND (${by} <> 'pull-request' OR NOT EXISTS (
      SELECT 1 FROM ${resourceLinks} ${OBSERVATION_JOIN}
      WHERE resource_links.source_id = session_records.session_id
        AND resource_links.source_kind = 'session' AND resource_links.watch_id IS NOT NULL AND o.state = 'merged'
    ))`
}

const listed = (sessionIds: readonly string[]): SQL => sql`session_records.session_id IN (${sql.join(sessionIds.map((id) => sql`${id}`), sql`, `)})`

const REOPENED = sql`settled_at = NULL, settled_by = NULL`

interface StateWrite {
  set: SQL
  when?: SQL
  /** The Solus API makes this change to its own sessions from the same facts, so a cloud machine follows it. */
  isAutomatic?: true
}

function writeOf(change: SessionStateChange, at: number): StateWrite {
  switch (change.kind) {
    case 'settle': return { set: sql`settled_at = ${at}, settled_by = ${change.by}`, when: maySettle(change.by), isAutomatic: true }
    case 'reopen-finished-task': return { set: sql`${REOPENED}, active_since = ${at}`, when: sql`settled_by = 'issue'`, isAutomatic: true }
    case 'reopen': return { set: sql`${REOPENED}, active_since = ${at}, kept_open_at = ${at}` }
    case 'prompt': return { set: change.followsEndedPullRequest ? REOPENED : sql`${REOPENED}, active_since = ${at}, kept_open_at = NULL` }
    case 'auto-settle': return { set: sql`auto_settle_disabled_at = ${change.isEnabled ? null : at}` }
  }
}

function mayChange(sessionIds: readonly string[], change: SessionStateChange): string[] {
  const ids = [...new Set(sessionIds)]
  return change.kind === 'settle' ? ids.filter((id) => !isDeliveringPullRequestMergeWake(id)) : ids
}

/** Returns the new state of each session that the change applied to. */
export async function changeSessionStates(sessionIds: readonly string[], change: SessionStateChange, at = Date.now()): Promise<Map<string, SessionState>> {
  const isSettling = change.kind === 'settle'
  const ids = mayChange(sessionIds, change)
  if (!ids.length) return new Map()
  const { set, when, isAutomatic } = writeOf(change, at)
  const { wasSettled, rows } = await getDatabase().transaction(async (db) => {
    const before = await readRows(db, listed(ids))
    // A row that Solus Cloud makes for a session it does not hold yet would block the copy that the host sends.
    if (!isApiMode() && (isSettling || change.kind === 'prompt')) {
      const known = new Set(before.map((row) => row.session_id))
      for (const id of ids) if (!known.has(id)) await ensureSessionRow(id, db)
    }
    const where = sql.join([listed(ids), sql`NOT ${isHostCopy()}`, ...(isAutomatic ? [sql`NOT ${isSolusApiCopy()}`] : []), ...(when ? [when] : [])], sql` AND `)
    return {
      wasSettled: new Set(before.filter((row) => row.settled_at !== null).map((row) => row.session_id)),
      rows: rowSchema.array().parse(await db.all(sql`UPDATE ${session} SET ${set} WHERE ${where} RETURNING ${COLUMNS}`)),
    }
  })
  const states = new Map(rows.map((row) => [row.session_id, stateFromColumns(row) ?? UNSETTLED_SESSION_STATE]))
  if (isSettling) await announceSettled(states)
  else {
    const isQuiet = change.kind === 'prompt' || change.kind === 'reopen-finished-task'
    await announce(new Map([...states].filter(([id]) => !isQuiet || wasSettled.has(id))))
  }
  return states
}

/** Writes the state that the home of a session reported. It changes only a copy, never a session at its home. */
export async function replicateSessionState(target: { sessionId: string; organizationId: string }, reported: ReportedSessionState): Promise<void> {
  const { state, activeSince, keptOpenAt } = reported
  await getDatabase().run(sql`
    UPDATE ${session} SET settled_at = ${state?.settledAt ?? null}, settled_by = ${state?.settledBy ?? null}, auto_settle_disabled_at = ${state?.autoSettleDisabledAt ?? null}
      ${activeSince === undefined ? sql`` : sql`, active_since = ${activeSince}`}${keptOpenAt === undefined ? sql`` : sql`, kept_open_at = ${keptOpenAt}`}
    WHERE session_id = ${target.sessionId} AND organization_id = ${target.organizationId} AND (${isHostCopy()} OR ${isSolusApiCopy()})
  `)
}

/** The sessions of this cloud machine that an automatic change applies to, if the Solus API made that change. */
export async function sessionsToFollow(sessionIds: readonly string[], change: SessionStateChange): Promise<string[]> {
  const ids = mayChange(sessionIds, change)
  const { when, isAutomatic } = writeOf(change, 0)
  if (!ids.length || !isAutomatic || !solusApiKeepsSessions()) return []
  return (await readRows(getDatabase(), sql`${listed(ids)} AND ${isSolusApiCopy()}${when ? sql` AND ${when}` : sql``}`)).map((row) => row.session_id)
}

/** Brings the row of this cloud machine to the state at the Solus API. Returns true when it settled. */
export async function followSolusApi(sessionId: string, organizationId: string, reported: ReportedSessionState): Promise<boolean> {
  const { state } = reported
  const wasSettled = (await settledSessionIds([sessionId])).has(sessionId)
  await replicateSessionState({ sessionId, organizationId }, reported)
  const isSettled = state?.settledAt != null
  if (isSettled === wasSettled) return false
  const change = new Map([[sessionId, state ?? UNSETTLED_SESSION_STATE]])
  await (isSettled ? announceSettled(change) : announce(change))
  return isSettled
}

async function announceSettled(states: ReadonlyMap<string, SessionState>): Promise<void> {
  for (const sessionId of states.keys()) await stopSessionPullRequestWatches(sessionId)
  await announce(states, true)
}

async function announce(states: ReadonlyMap<string, SessionState>, justSettled?: boolean): Promise<void> {
  if (!states.size) return
  await afterDatabaseCommit(async () => {
    for (const [sessionId, state] of states) for (const listener of listeners) listener(sessionId, state, justSettled)
  })
}

async function readRows(db: Db, where: SQL) {
  return rowSchema.array().parse(await db.all(sql`SELECT ${COLUMNS} FROM ${session} WHERE ${where}`))
}

/** The state columns of a new row. An older session that the host finds for the first time starts settled. */
export function bornState(idleSince: number | null) {
  return { columns: sql`settled_at, settled_by`, values: sql`${idleSince}, ${idleSince === null ? null : 'idle'}` }
}

export async function settledSessionIds(sessionIds: readonly string[]): Promise<Set<string>> {
  if (!sessionIds.length) return new Set()
  return new Set((await readRows(getDatabase(), sql`settled_at IS NOT NULL AND ${listed(sessionIds)}`)).map((row) => row.session_id))
}
