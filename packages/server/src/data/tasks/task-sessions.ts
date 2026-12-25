import { sql } from 'drizzle-orm'
import { z } from 'zod'
import { afterDatabaseCommit, getDatabase, type Db } from '../../db/database'
import { persistRemoteSessionStart } from '../../db/session-indexer'
import type { Attribution } from '@solus/contracts/user'
import { taskChanged } from './task-activity'
import { appendActivity } from '../activity/activity'
import { agentAttribution, attributionJson, parseStoredAttribution } from '../stored-attribution'
import { sessionRecordsFor, sessionTitleFor, type SessionRecord } from './host-records'
import { resourceLinks } from '../links/schema'
import { creatorOf, provenanceOf } from '../links/resource-links'
import { deleteSessionOutputLinks } from './task-links'
import { assertTaskKey, emitChanged, normalizedOptional, readTask } from './task-store'
import { visibleIssueLink, visibleSessionId } from '../links/visible-links'
import type { Actor } from '../../admission/actor'
import { organizationsIn, scopeClause } from '../scope'
import { sessionIdOfThread } from '../sessions/session-lineage'
import { sessionIdentityOf } from '../sessions/session-identity'
import { recordScopeOf, type RecordScope } from '../../admission/principal'
import type {
  SessionExecutionHost,
  IssueForSessionResult,
  IssueSessionLink,
  IssueSessionRole,
} from '@solus/contracts/task-types'
import { agentIdSchema } from '@solus/contracts/types'
import { parseIssueKey } from '@solus/contracts/task-sources'
import type { SessionIssueLink } from '@solus/contracts/task-types'
import { issues } from './schema'


const relationSchema = z.enum(['works-on', 'reference'])
const taskSessionLinkRowSchema = z.object({
  issue_id: z.string(),
  session_id: z.string(),
  relation: relationSchema,
  created_at: z.number(),
  author: z.string().nullable(),
})
const taskIdRowSchema = z.object({ issue_id: z.string() })
const edgeOrganizationRowSchema = z.object({ organization_id: z.string() })

type TaskSessionLinkRow = z.infer<typeof taskSessionLinkRowSchema>
interface TaskSessionsByTask {
  [taskId: string]: IssueSessionLink[]
}

const TASK_SESSION = sql`resource_links.source_kind = 'issue' AND resource_links.target_kind = 'session'`
const ROW_COLUMNS = sql`resource_links.source_id AS issue_id, resource_links.target_key AS session_id, resource_links.relation, resource_links.created_at, resource_links.author`

function relationOf(role: IssueSessionRole): 'works-on' | 'reference' {
  return role === 'referenced' ? 'reference' : 'works-on'
}

const UNINDEXED_SESSION: SessionRecord = {
  session_id: '',
  agent_session_id: null,
  session_title: null,
  session_provider: null,
  session_model: null,
  session_server_id: null,
  branch: null,
  checkout_path: null,
  project_root: null,
  session_is_worktree: null,
  session_started_at: null,
  last_activity_at: null,
}

function linkFromRow(row: TaskSessionLinkRow, session: SessionRecord = UNINDEXED_SESSION): IssueSessionLink {
  const link: IssueSessionLink = {
    issueId: row.issue_id,
    sessionId: row.session_id,
    sessionTitle: session.session_title,
    provider: session.session_provider === 'claude' ? 'claude-code' : session.session_provider,
    model: session.session_model,
    startedAt: session.session_started_at,
    lastActivityAt: session.last_activity_at,
    executionServerId: session.session_server_id,
    role: row.relation === 'reference' ? 'referenced' : 'working',
    linkedAt: row.created_at,
  }
  const startedBy = parseStoredAttribution(row.author)
  if (startedBy) link.startedBy = startedBy
  if (session.agent_session_id && session.agent_session_id !== row.session_id) link.agentSessionId = session.agent_session_id
  if (session.branch !== null) link.branch = session.branch
  if (session.checkout_path) link.checkoutPath = session.checkout_path
  if (session.project_root) link.projectRoot = session.project_root
  if (session.session_is_worktree !== null) link.isolatedCheckout = session.session_is_worktree === 1
  return link
}

function linksFromRows(rows: TaskSessionLinkRow[]): TaskSessionsByTask {
  const sessions = sessionRecordsFor(rows.map((row) => row.session_id))
  const links: TaskSessionsByTask = {}
  for (const row of rows) (links[row.issue_id] ??= []).push(linkFromRow(row, sessions.get(row.session_id)))
  return links
}

export interface SessionLinkDetails {
  execution?: SessionExecutionHost | null
  startedBy?: Attribution | null
}

export async function writeSessionLink(
  db: Db,
  callerOrganizationId: string,
  taskId: string,
  sessionId: string,
  role: IssueSessionRole,
  details: SessionLinkDetails,
  now: number,
): Promise<boolean> {
  assertTaskKey(taskId)
  const organizationId = (await sessionIdentityOf(sessionId, db))?.organizationId ?? callerOrganizationId
  const execution = details.execution ?? null
  const executionServerId = normalizedOptional(execution?.serverId)
  if (executionServerId) {
    const parsedProvider = agentIdSchema.safeParse(execution?.provider)
    persistRemoteSessionStart(
      sessionId,
      parsedProvider.success ? parsedProvider.data : 'claude-code',
      executionServerId,
      normalizedOptional(execution?.projectRoot),
    )
  }
  const isNewLink = !(await db.get(sql`
    SELECT 1 AS present FROM ${resourceLinks} WHERE ${TASK_SESSION} AND resource_links.organization_id = ${organizationId}
      AND resource_links.source_id = ${taskId} AND resource_links.target_key = ${sessionId}
  `))
  const startedBy = details.startedBy ?? null
  const createdBy = await creatorOf(startedBy ?? { kind: 'system' }, async () => null)
  await db.run(sql`
    INSERT INTO ${resourceLinks}(organization_id, source_kind, source_id, target_kind, target_scope, target_key, relation, source, status, author, created_by, created_at)
    VALUES (${organizationId}, 'issue', ${taskId}, 'session', '', ${sessionId}, ${relationOf(role)}, ${startedBy ? provenanceOf(startedBy) : 'system'}, 'active',
      ${startedBy ? attributionJson(startedBy) : null}, ${createdBy}, ${now})
    ON CONFLICT(organization_id, source_kind, source_id, target_kind, target_scope, target_key) DO UPDATE SET
      relation = excluded.relation,
      status = 'active',
      author = COALESCE(resource_links.author, excluded.author)
  `)
  if (isNewLink) {
    await appendActivity(organizationId, taskChanged(taskId, agentAttribution(sessionId), 'session_started', {
      target: { kind: 'session', key: sessionId },
    }, now), db)
  }
  return isNewLink
}

export async function deleteSessionLink(
  db: Db,
  scope: RecordScope,
  taskId: string,
  sessionId: string,
  by: Attribution,
  now = Date.now(),
): Promise<boolean> {
  const edge = sql`${TASK_SESSION} AND resource_links.source_id = ${taskId} AND resource_links.target_key = ${sessionId}
    AND ${scopeClause(scope, sql`resource_links.organization_id`)}`
  const held = edgeOrganizationRowSchema.nullish().parse(await db.get(sql`
    SELECT resource_links.organization_id FROM ${resourceLinks} WHERE ${edge}
  `))
  if (!held) return false
  const organizationId = held.organization_id
  await db.run(sql`DELETE FROM ${resourceLinks} WHERE ${edge}`)
  await deleteSessionOutputLinks(db, organizationId, taskId, sessionId)
  const title = sessionTitleFor(sessionId)
  await appendActivity(organizationId, taskChanged(taskId, by, 'unlinked', {
    target: title ? { kind: 'session', key: sessionId, title } : { kind: 'session', key: sessionId },
  }, now), db)
  return true
}

export async function taskSessions(actor: Actor, taskIds?: string | readonly string[], scope: RecordScope = recordScopeOf(actor.principal)): Promise<TaskSessionsByTask> {
  const ids = taskIds === undefined || Array.isArray(taskIds) ? taskIds : [taskIds]
  if (ids && !ids.length) return {}
  const onlyTasks = ids
    ? sql` AND resource_links.source_id IN (${sql.join(ids.map((taskId) => sql`${taskId}`), sql`, `)})`
    : sql``
  const rowValues = await getDatabase().all(sql`
    SELECT ${ROW_COLUMNS} FROM ${resourceLinks}
    WHERE ${scopeClause(scope, sql`resource_links.organization_id`)} AND ${TASK_SESSION} AND resource_links.status = 'active'${onlyTasks} AND ${visibleIssueLink(actor)}
    ORDER BY resource_links.created_at, resource_links.source_id, resource_links.target_key
  `)
  return linksFromRows(taskSessionLinkRowSchema.array().parse(rowValues))
}

type SessionIssuesListener = (sessionId: string) => void
const sessionIssuesListeners = new Set<SessionIssuesListener>()

export function onSessionIssuesChanged(listener: SessionIssuesListener): () => void {
  sessionIssuesListeners.add(listener)
  return () => sessionIssuesListeners.delete(listener)
}

export function emitSessionIssuesChanged(sessionId: string): void {
  void afterDatabaseCommit(async () => {
    for (const listener of sessionIssuesListeners) listener(sessionId)
  })
}

export async function emitIssueSessionsChanged(taskId: string): Promise<void> {
  const rows = z.object({ session_id: z.string() }).array().parse(await getDatabase().all(sql`
    SELECT DISTINCT resource_links.target_key AS session_id FROM ${resourceLinks}
    WHERE ${TASK_SESSION} AND resource_links.status = 'active' AND resource_links.source_id = ${taskId}
  `))
  for (const row of rows) emitSessionIssuesChanged(row.session_id)
}

const sessionIssueRowSchema = z.object({
  session_id: z.string(),
  issue_id: z.string(),
  relation: relationSchema,
  source: z.string(),
  created_at: z.number(),
  provider: z.enum(['github', 'jira', 'linear']).nullable(),
  reference: z.string().nullable(),
  url: z.string().nullable(),
  title: z.string().nullable(),
  state_id: z.string().nullable(),
  state_name: z.string().nullable(),
  state_category: z.enum(['open', 'active', 'done']).nullable(),
  category: z.enum(['open', 'active', 'done']).nullable(),
})

export async function readSessionIssues(scope: RecordScope, sessionIds: readonly string[], actor?: Actor): Promise<Map<string, SessionIssueLink[]>> {
  const bySession = new Map<string, SessionIssueLink[]>()
  if (!sessionIds.length) return bySession
  const readable = actor ? sql` AND ${visibleSessionId(actor, sql`resource_links.target_key`, sql`resource_links.organization_id`)}` : sql``
  const rows = sessionIssueRowSchema.array().parse(await getDatabase().all(sql`
    SELECT resource_links.target_key AS session_id, resource_links.source_id AS issue_id, resource_links.relation,
      resource_links.source, resource_links.created_at, issues.provider, issues.reference, issues.url, issues.title,
      issues.state_id, issues.state_name, issues.state_category, issues.category
    FROM ${resourceLinks}
    LEFT JOIN ${issues} ON issues.id = resource_links.source_id
    WHERE ${scopeClause(scope, sql`resource_links.organization_id`)} AND ${TASK_SESSION} AND resource_links.status = 'active'
      AND resource_links.target_key IN (${sql.join(sessionIds.map((id) => sql`${id}`), sql`, `)})${readable}
    ORDER BY CASE resource_links.relation WHEN 'reference' THEN 1 ELSE 0 END, resource_links.created_at, resource_links.source_id
  `))
  for (const row of rows) {
    const providerId = row.provider ?? parseIssueKey(row.issue_id)?.provider
    if (!providerId) continue
    const link: SessionIssueLink = {
      issueId: row.issue_id,
      providerId,
      ...(row.reference && { reference: row.reference }),
      title: row.title ?? row.issue_id,
      url: row.url,
      state: row.state_name && row.state_category
        ? { ...(row.state_id && { id: row.state_id }), name: row.state_name, category: row.state_category }
        : null,
      category: row.category,
      role: row.relation === 'reference' ? 'referenced' : 'working',
      source: row.source === 'manual' || row.source === 'agent' ? row.source : 'system',
      linkedAt: row.created_at,
    }
    const links = bySession.get(row.session_id)
    if (links) links.push(link)
    else bySession.set(row.session_id, [link])
  }
  return bySession
}

export async function taskIdsForSessions(scope: RecordScope, sessionIds: readonly string[]): Promise<string[]> {
  const ids = [...new Set(sessionIds.flatMap((id) => [id, sessionIdOfThread(id)]))]
  if (!ids.length) return []
  const rows = taskIdRowSchema.array().parse(await getDatabase().all(sql`
    SELECT DISTINCT resource_links.source_id AS issue_id FROM ${resourceLinks}
    WHERE ${scopeClause(scope, sql`resource_links.organization_id`)} AND ${TASK_SESSION} AND resource_links.status = 'active'
      AND resource_links.target_key IN (${sql.join(ids.map((id) => sql`${id}`), sql`, `)})
  `))
  return rows.map((row) => row.issue_id)
}

export async function emitSessionTasksChanged(scope: RecordScope, sessionId: string): Promise<void> {
  const rows = taskIdRowSchema.array().parse(await getDatabase().all(sql`
    SELECT DISTINCT resource_links.source_id AS issue_id FROM ${resourceLinks}
    WHERE ${scopeClause(scope, sql`resource_links.organization_id`)} AND ${TASK_SESSION} AND resource_links.target_key = ${sessionId}
  `))
  for (const row of rows) emitChanged(row.issue_id, organizationsIn(scope))
}

export async function readIssuesOfSession(scope: RecordScope, sessionId: string): Promise<SessionIssueLink[]> {
  return (await readSessionIssues(scope, [sessionId])).get(sessionId) ?? []
}

export async function workingTaskOfSession(scope: RecordScope, sessionId: string): Promise<SessionIssueLink | null> {
  return (await readIssuesOfSession(scope, sessionId)).find((link) => link.role === 'working') ?? null
}

export async function issuesOfSession(actor: Actor, sessionId: string): Promise<IssueForSessionResult[]> {
  const links = await readIssuesOfSession(recordScopeOf(actor.principal), sessionId)
  const found = await Promise.all(links.map((link) => taskWithAttempts(actor, link.issueId)))
  return found.filter((result) => result !== null)
}

async function taskWithAttempts(actor: Actor, taskId: string): Promise<IssueForSessionResult | null> {
  const task = await readTask(actor, taskId)
  if (!task) return null
  return { task, attempts: (await taskSessions(actor, taskId))[taskId] ?? [] }
}
