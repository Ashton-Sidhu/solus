import { sql } from 'drizzle-orm'
import { z } from 'zod'
import { parseGitHubPullRequestUrl, type PullRequest } from '@solus/contracts/providers'
import { pullRequestIdentityOf } from '@solus/contracts/session-pull-requests'
import type {
  SessionPullRequestLink,
  SessionPullRequestSource,
  SessionPullRequestState,
  SessionPullRequestsBySession,
} from '@solus/contracts/session-pull-requests'
import type { IssuePrSnapshot } from '@solus/contracts/task-types'
import type { Attribution } from '@solus/contracts/user'
import { attributionJson, parseStoredAttribution } from '../stored-attribution'
import { getDatabase } from '../../db/database'
import type { Actor } from '../../admission/actor'
import type { RecordScope } from '../../admission/principal'
import { visibleSessionId } from '../links/visible-links'
import { scopeClause } from '../scope'
import { resourceLinks } from '../links/schema'
import { creatorOf, pullRequestStateSchema, sessionOwner } from '../links/resource-links'
import {
  keepsSession,
  latestObservation,
  OBSERVATION_COLUMNS,
  OBSERVATION_JOIN,
  OBSERVATION_ROW_COLUMNS,
  recordObservation,
} from '../links/pull-request-observations'
import { ensureSessionRow } from './session-identity'
import { organizationOfSession } from './session-records'
import { emitPullRequestWatchesChanged } from './pull-request-watches'


const SOURCES = ['branch', 'created', 'agent', 'manual'] as const
type StoredSource = (typeof SOURCES)[number] | 'dismissed'

const SESSION_PR = sql`resource_links.source_kind = 'session' AND resource_links.target_kind = 'pr' AND resource_links.relation = 'pull-request'`

const rowSchema = z.object({
  session_id: z.string(),
  repository: z.string(),
  number: z.number(),
  url: z.string(),
  title: z.string(),
  source: z.enum(SOURCES),
  status: z.enum(['active', 'dismissed']),
  author: z.string().nullable(),
  created_at: z.number(),
  watch_started_at: z.number().nullable(),
  ...OBSERVATION_ROW_COLUMNS,
})
type Row = z.infer<typeof rowSchema>

const ROW_COLUMNS = sql`resource_links.source_id AS session_id, resource_links.repository, resource_links.number, resource_links.url,
  resource_links.title, resource_links.source, resource_links.status, resource_links.author, resource_links.created_at, resource_links.watch_started_at, ${OBSERVATION_COLUMNS}`

const sessionIdRowSchema = z.object({ session_id: z.string() })

type ChangeListener = (sessionId: string) => void
const listeners = new Set<ChangeListener>()

export function onSessionPullRequestsChanged(listener: ChangeListener): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function emitSessionPullRequestsChanged(sessionId: string): void {
  for (const listener of listeners) listener(sessionId)
}

export function nextSessionPullRequestSource(
  stored: StoredSource | null,
  incoming: SessionPullRequestSource,
): SessionPullRequestSource | null {
  if (stored === null) return incoming
  if (incoming === 'branch') return null
  if (stored === 'agent' && incoming === 'created') return incoming
  return stored === 'dismissed' || stored === 'branch' ? incoming : null
}

export interface SessionPullRequestInput {
  url: string
  title?: string
  source: SessionPullRequestSource
  preserveDismissal?: boolean
  by: Attribution
}

const storedRowSchema = z.object({ source: z.enum(SOURCES), status: z.string() })
const endedRowSchema = z.object({ repository: z.string(), number: z.number(), watch_id: z.string().nullable() })

export async function linkSessionPullRequest(sessionId: string, input: SessionPullRequestInput): Promise<boolean> {
  const identity = pullRequestIdentityOf(input.url)
  if (!identity) throw new Error('A session pull request link needs the full URL of the pull request.')
  const organizationId = await organizationOfSession(sessionId)
  const title = input.title?.trim() ?? ''
  const now = Date.now()
  let watchCleared = false
  const named = sql`${SESSION_PR} AND resource_links.source_id = ${sessionId}
    AND resource_links.repository = ${identity.repository} AND resource_links.number = ${identity.number}`
  const changed = await getDatabase().transaction(async (db) => {
    const stored = storedRowSchema.nullish().parse(await db.get(sql`
      SELECT source, status FROM ${resourceLinks} WHERE ${named}
    `))
    if (stored?.status === 'dismissed' && input.preserveDismissal) return false
    const source = nextSessionPullRequestSource(stored ? (stored.status === 'dismissed' ? 'dismissed' : stored.source) : null, input.source)
    if (!source) return false
    const observation = await latestObservation(db, organizationId, identity.repository, identity.number)
    const bit = keepsSession(observation?.state ?? null)
    if (stored) {
      const updated = await db.get(sql`
        UPDATE ${resourceLinks} SET
          source = ${source}, status = 'active', author = ${attributionJson(input.by)}, url = ${identity.url},
          created_at = ${now}, title = CASE WHEN ${title} = '' THEN resource_links.title ELSE ${title} END,
          authority_key = ${observation?.authorityKey ?? null}, keeps_session = ${bit}
        WHERE ${named} ${input.preserveDismissal ? sql`AND resource_links.status <> 'dismissed'` : sql``}
        RETURNING source_id
      `)
      return !!updated
    }
    if (source === 'branch') {
      const ended = endedRowSchema.array().parse(await db.all(sql`
        SELECT resource_links.repository, resource_links.number, resource_links.watch_id FROM ${resourceLinks} ${OBSERVATION_JOIN}
        WHERE ${SESSION_PR} AND resource_links.source_id = ${sessionId} AND resource_links.source = 'branch' AND resource_links.status = 'active'
          AND resource_links.repository = ${identity.repository} AND o.state IN ('merged', 'closed', 'missing')
      `))
      for (const row of ended) {
        await db.run(sql`DELETE FROM ${resourceLinks} WHERE ${SESSION_PR} AND resource_links.source_id = ${sessionId}
          AND resource_links.repository = ${row.repository} AND resource_links.number = ${row.number}`)
        if (row.watch_id !== null) watchCleared = true
      }
    }
    await ensureSessionRow(sessionId, db)
    const createdBy = await creatorOf(input.by, () => sessionOwner(db, sessionId))
    await db.run(sql`
      INSERT INTO ${resourceLinks}(
        organization_id, source_kind, source_id, target_kind, target_scope, target_key, relation, title, url, source, status,
        repository, number, authority_key, keeps_session, author, created_by, created_at
      ) VALUES (
        ${organizationId}, 'session', ${sessionId}, 'pr', ${identity.repository}, ${String(identity.number)}, 'pull-request', ${title}, ${identity.url}, ${source}, 'active',
        ${identity.repository}, ${identity.number}, ${observation?.authorityKey ?? null}, ${bit}, ${attributionJson(input.by)}, ${createdBy}, ${now}
      )
    `)
    return true
  })
  if (watchCleared) emitPullRequestWatchesChanged(sessionId)
  if (changed) emitSessionPullRequestsChanged(sessionId)
  return changed
}

export async function unlinkSessionPullRequest(
  sessionId: string, repository: string, number: number,
  checkout?: { url: string; by: Attribution; organizationId: string },
): Promise<boolean> {
  repository = repository.toLowerCase()
  const named = sql`${SESSION_PR} AND resource_links.source_id = ${sessionId}
    AND resource_links.repository = ${repository} AND resource_links.number = ${number}`
  const removed = await getDatabase().transaction(async (db) => {
    if (checkout) {
      const createdBy = await creatorOf(checkout.by, () => sessionOwner(db, sessionId))
      const inserted = await db.get(sql`
        INSERT INTO ${resourceLinks}(
          organization_id, source_kind, source_id, target_kind, target_scope, target_key, relation,
          url, source, status, repository, number, author, created_by, created_at
        ) VALUES (
          ${checkout.organizationId}, 'session', ${sessionId}, 'pr', ${repository}, ${String(number)}, 'pull-request',
          ${checkout.url}, 'branch', 'dismissed', ${repository}, ${number}, ${attributionJson(checkout.by)}, ${createdBy}, ${Date.now()}
        )
        ON CONFLICT (organization_id, source_kind, source_id, target_kind, target_scope, target_key) DO NOTHING
        RETURNING source_id
      `)
      if (inserted) return { hadWatch: false }
    }
    const live = z.object({ watch_id: z.string().nullable() }).nullish().parse(await db.get(sql`
      SELECT watch_id FROM ${resourceLinks} WHERE ${named} AND resource_links.status <> 'dismissed'
    `))
    if (!live) return null
    await db.run(sql`
      UPDATE ${resourceLinks} SET status = 'dismissed', keeps_session = 0,
        watch_id = NULL, watch_started_at = NULL, watch_user_id = NULL, watch_state = NULL
      WHERE ${named}
    `)
    return { hadWatch: live.watch_id !== null }
  })
  if (!removed) return false
  if (removed.hadWatch) emitPullRequestWatchesChanged(sessionId)
  emitSessionPullRequestsChanged(sessionId)
  return true
}

function titleOf(row: Pick<Row, 'title' | 'pr_title'>): string {
  return row.pr_title || row.title
}

function snapshotOf(row: Row): IssuePrSnapshot | null {
  if (!row.pr_state || row.pr_state === 'missing' || row.pr_updated_at === null) return null
  const parsed = parseGitHubPullRequestUrl(row.url)
  if (!parsed) return null
  return {
    number: row.number, url: parsed.url, title: titleOf(row),
    state: row.pr_state, draft: row.pr_draft === 1, updatedAt: row.pr_updated_at,
    baseRepo: parsed.baseRepo,
  }
}

function linkFromRow(row: Row): SessionPullRequestLink {
  const link: SessionPullRequestLink = {
    sessionId: row.session_id,
    repository: row.repository,
    number: row.number,
    url: row.url,
    title: titleOf(row),
    source: row.source,
    linkedAt: row.created_at,
  }
  const createdBy = parseStoredAttribution(row.author)
  if (createdBy) link.createdBy = createdBy
  const snapshot = snapshotOf(row)
  if (snapshot) link.snapshot = snapshot
  if (row.pr_state === 'missing') link.missing = true
  if (row.watch_started_at !== null) link.watch = { startedAt: row.watch_started_at }
  return link
}

export async function readSessionPullRequests(
  scope: RecordScope,
  sessionIds?: readonly string[],
): Promise<SessionPullRequestsBySession> {
  const states = await readSessionPullRequestStates(scope, sessionIds, false)
  return Object.fromEntries([...states].map(([sessionId, state]) => [sessionId, state.items]))
}

export async function readSessionPullRequestStates(
  scope: RecordScope,
  sessionIds: readonly string[] | undefined,
  includeDismissed: boolean,
  actor?: Actor,
): Promise<Map<string, SessionPullRequestState>> {
  const bySession = new Map<string, SessionPullRequestState>()
  if (sessionIds && !sessionIds.length) return bySession
  const onlySessions = sessionIds
    ? sql` AND resource_links.source_id IN (${sql.join(sessionIds.map((sessionId) => sql`${sessionId}`), sql`, `)})`
    : sql``
  const readable = actor ? sql` AND ${visibleSessionId(actor, sql`resource_links.source_id`, sql`resource_links.organization_id`)}` : sql``
  const rows = rowSchema.array().parse(await getDatabase().all(sql`
    SELECT ${ROW_COLUMNS} FROM ${resourceLinks} ${OBSERVATION_JOIN}
    WHERE ${scopeClause(scope, sql`resource_links.organization_id`)} AND ${SESSION_PR}
      AND ${includeDismissed ? sql`resource_links.status IN ('active', 'dismissed')` : sql`resource_links.status = 'active'`}${onlySessions}${readable}
    ORDER BY resource_links.created_at DESC, resource_links.repository, resource_links.number DESC
  `))
  for (const row of rows) {
    let state = bySession.get(row.session_id)
    if (!state) {
      state = { items: [] }
      bySession.set(row.session_id, state)
    }
    if (row.status === 'dismissed') (state.dismissed ??= []).push({ repository: row.repository, number: row.number })
    else state.items.push(linkFromRow(row))
  }
  return bySession
}

export async function sessionKnowsPullRequest(sessionId: string, repository: string, number: number): Promise<boolean> {
  const row = await getDatabase().get(sql`
    SELECT 1 AS present FROM ${resourceLinks}
    WHERE ${SESSION_PR} AND resource_links.source_id = ${sessionId}
      AND resource_links.repository = ${repository.toLowerCase()} AND resource_links.number = ${number}
  `)
  return !!row
}

export async function recordSessionPullRequestObservation(
  repository: string,
  number: number,
  pullRequest: PullRequest | null,
): Promise<string[]> {
  const { sessionIds } = await recordObservation(getDatabase(), { repository, number, scopes: [], pullRequest })
  for (const sessionId of sessionIds) emitSessionPullRequestsChanged(sessionId)
  return sessionIds
}

export interface SessionPullRequestInterest {
  organizationId: string
  sessionId: string
  repository: string
  number: number
  state: 'open' | 'closed' | 'merged' | 'missing' | null
  updatedAt: string | null
}

const interestRowSchema = z.object({
  organization_id: z.string(),
  session_id: z.string(),
  repository: z.string(),
  number: z.number(),
  pr_state: pullRequestStateSchema.nullable(),
  pr_updated_at: z.string().nullable(),
})

export async function readSessionPullRequestInterests(scope: RecordScope): Promise<SessionPullRequestInterest[]> {
  const rows = interestRowSchema.array().parse(await getDatabase().all(sql`
    SELECT resource_links.organization_id, resource_links.source_id AS session_id, resource_links.repository, resource_links.number, o.state AS pr_state, o.updated_at AS pr_updated_at
    FROM ${resourceLinks} ${OBSERVATION_JOIN}
    WHERE ${scopeClause(scope, sql`resource_links.organization_id`)} AND ${SESSION_PR} AND resource_links.status = 'active'
  `))
  return rows.map((row) => ({
    organizationId: row.organization_id,
    sessionId: row.session_id,
    repository: row.repository,
    number: row.number,
    state: row.pr_state,
    updatedAt: row.pr_updated_at,
  }))
}

export async function sessionsOfPullRequest(repository: string | null, number: number, scope?: RecordScope): Promise<string[]> {
  return sessionIdRowSchema.array().parse(await getDatabase().all(sql`
    SELECT DISTINCT resource_links.source_id AS session_id FROM ${resourceLinks}
    WHERE ${SESSION_PR} AND ${repository === null ? sql`1 = 1` : sql`resource_links.repository = ${repository.toLowerCase()}`} AND resource_links.number = ${number}
      AND resource_links.status = 'active' AND ${scope === undefined ? sql`1 = 1` : scopeClause(scope, sql`resource_links.organization_id`)}
  `)).map((row) => row.session_id)
}
