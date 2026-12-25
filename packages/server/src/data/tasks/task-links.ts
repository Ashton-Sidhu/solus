import { sql, type SQL } from 'drizzle-orm'
import { z } from 'zod'
import { parseGitHubPullRequestUrl, type PullRequest } from '@solus/contracts/providers'
import type { Db } from '../../db/database'
import type { Attribution } from '@solus/contracts/user'
import { taskChanged } from './task-activity'
import { appendActivity } from '../activity/activity'
import { attributionJson, parseStoredAttribution } from '../stored-attribution'
import { linkTargetRecordKey, linkTargetRecordsFor } from './host-records'
import { issues } from './schema'
import { resourceLinks } from '../links/schema'
import {
  canonicalPullRequest,
  canonicalTargetScope,
  creatorOf,
  edgeClause,
  provenanceOf,
  pullRequestStateSchema,
  sourceClause,
  type LinkEdge,
  type LinkRelation,
} from '../links/resource-links'
import {
  latestObservation,
  OBSERVATION_COLUMNS,
  OBSERVATION_JOIN,
  OBSERVATION_ROW_COLUMNS,
  pullRequestObservedMerged,
  recordObservation,
} from '../links/pull-request-observations'
import { emitSessionPullRequestsChanged } from '../sessions/session-pull-requests'
import { assertTaskKey, database, emitChanged, readableIssue } from './task-store'
import { visibleIssueLink, visibleSessionId } from '../links/visible-links'
import type { Actor } from '../../admission/actor'
import { organizationsIn, scopeClause } from '../scope'
import { recordScopeOf, type RecordScope } from '../../admission/principal'
import type {
  IssueLink,
  IssueLinkInput,
  IssueLinkKind,
  IssueLinkTarget,
  IssueLinkedIssue,
  IssuePrSnapshot,
  IssueSidebarPrLink,
} from '@solus/contracts/task-types'


const linkKindSchema = z.enum(['work', 'plan', 'pr', 'automation'])

const TASK_LINK = sql`resource_links.source_kind = 'issue' AND resource_links.target_kind IN ('work', 'plan', 'pr', 'automation')`
const TASK_PR = sql`resource_links.source_kind = 'issue' AND resource_links.target_kind = 'pr'`
const SESSION_PR = sql`resource_links.source_kind = 'session' AND resource_links.target_kind = 'pr'
  AND resource_links.relation = 'pull-request' AND resource_links.status = 'active'`

const taskLinkRowSchema = z.object({
  issue_id: z.string(),
  kind: linkKindSchema,
  target_scope: z.string(),
  target_key: z.string(),
  title: z.string(),
  url: z.string().nullable(),
  author: z.string().nullable(),
  origin_session_id: z.string().nullable(),
  owner_session_id: z.string().nullable(),
  created_at: z.number(),
  pinned: z.number(),
  pr_state: pullRequestStateSchema.nullable(),
  pr_title: z.string().nullable(),
})
const titleRowSchema = z.object({ title: z.string(), organization_id: z.string() })
const taskPrLinkRowSchema = z.object({
  issue_id: z.string(),
  target_scope: z.string(),
  target_key: z.string(),
  title: z.string(),
  url: z.string().nullable(),
  author: z.string().nullable(),
  origin_session_id: z.string().nullable(),
  created_at: z.number(),
  ...OBSERVATION_ROW_COLUMNS,
})

const sessionOwnedPrRowSchema = z.object({
  issue_id: z.string(),
  session_id: z.string(),
  repository: z.string(),
  number: z.number(),
  url: z.string(),
  title: z.string(),
  author: z.string().nullable(),
  created_at: z.number(),
  ...OBSERVATION_ROW_COLUMNS,
})
type SessionOwnedPrRow = z.infer<typeof sessionOwnedPrRowSchema>

const prLinkInterestRowSchema = z.object({
  organization_id: z.string().optional(),
  target_scope: z.string(),
  target_key: z.string(),
  pr_state: pullRequestStateSchema.nullable(),
  pr_updated_at: z.string().nullable(),
  active: z.coerce.number(),
})

const linkedTaskRowSchema = z.object({
  issue_id: z.string(),
  kind: linkKindSchema,
  target_scope: z.string(),
  target_key: z.string(),
  title: z.string().nullable(),
  category: z.enum(['open', 'active', 'done']).nullable(),
  reference: z.string().nullable(),
})

export const LINKED_TASKS_TARGET_CAP = 200

type TaskLinkRow = z.infer<typeof taskLinkRowSchema>

export interface PrLinkTarget {
  projectScope: string
  number: number
}

export type PrLinkState = 'open' | 'closed' | 'merged' | 'missing'

export interface PrLinkInterest extends PrLinkTarget {
  organizationId?: string
  isActive: boolean
  state: PrLinkState | null
  updatedAt: string | null
}

interface TaskSidebarPrLinks {
  [taskId: string]: IssueSidebarPrLink[]
}

function linkCreator(row: { author: string | null }): Attribution {
  return parseStoredAttribution(row.author) ?? { kind: 'system' }
}

function titleOf(row: { title: string; pr_title: string | null }): string {
  return row.pr_title || row.title
}

function taskEdge(taskId: string, target: IssueLinkTarget): LinkEdge {
  return { sourceKind: 'issue', sourceId: taskId, targetKind: target.kind, targetScope: canonicalTargetScope(target.kind, target.targetScope), targetKey: target.targetKey }
}

async function readSessionOwnedPrRows(db: Db, actor: Actor, taskIds?: readonly string[], scope: RecordScope = recordScopeOf(actor.principal)): Promise<SessionOwnedPrRow[]> {
  if (taskIds && !taskIds.length) return []
  const onlyTasks = taskIds
    ? sql` AND works_on.source_id IN (${sql.join(taskIds.map((taskId) => sql`${taskId}`), sql`, `)})`
    : sql``
  return sessionOwnedPrRowSchema.array().parse(await db.all(sql`
    SELECT works_on.source_id AS issue_id, resource_links.source_id AS session_id, resource_links.repository,
      resource_links.number, resource_links.url, resource_links.title, resource_links.author, resource_links.created_at, ${OBSERVATION_COLUMNS}
    FROM ${resourceLinks}
    JOIN ${resourceLinks} AS works_on ON works_on.source_kind = 'issue' AND works_on.target_kind = 'session'
      AND works_on.relation = 'works-on' AND works_on.status = 'active'
      AND works_on.target_key = resource_links.source_id AND works_on.organization_id = resource_links.organization_id
    ${OBSERVATION_JOIN}
    WHERE ${scopeClause(scope, sql`works_on.organization_id`)} AND ${SESSION_PR}${onlyTasks} AND ${visibleSessionId(actor, sql`works_on.target_key`, sql`works_on.organization_id`)}
    ORDER BY resource_links.created_at DESC, resource_links.repository, resource_links.number DESC
  `))
}

function sessionIdIfVisible(actor: Actor, sessionId: SQL): SQL {
  return sql`CASE WHEN ${visibleSessionId(actor, sessionId, sql`resource_links.organization_id`)} THEN ${sessionId} END`
}

function pullRequestKey(scope: string, number: number | string): string {
  return `${scope.toLowerCase()}#${number}`
}

function linkFromRow(row: TaskLinkRow, live: Map<string, { title: string | null; status: string | null }>): IssueLink {
  const link: IssueLink = {
    issueId: row.issue_id,
    kind: row.kind,
    targetScope: row.target_scope,
    targetKey: row.target_key,
    title: row.kind === 'pr' ? titleOf(row) : row.title,
    createdBy: linkCreator(row),
    linkedAt: row.created_at,
  }
  const record = live.get(linkTargetRecordKey({ kind: row.kind, targetScope: row.target_scope, targetKey: row.target_key }))
  if (record?.title !== null && record?.title !== undefined) link.liveTitle = record.title
  if (record?.status !== null && record?.status !== undefined) link.liveStatus = record.status
  if (row.url !== null) link.url = row.url
  if (row.origin_session_id !== null) link.originSessionId = row.origin_session_id
  if (row.owner_session_id !== null) link.ownerSessionId = row.owner_session_id
  if (row.pinned === 1) link.pinned = true
  if (row.pr_state === 'missing') link.missing = true
  return link
}

async function snapshotTitle(organizationId: string, input: IssueLinkInput): Promise<string> {
  const supplied = input.title?.trim()
  if (supplied) return supplied
  const targetScope = input.targetScope ?? ''
  const fallback = { work: 'Untitled doc', automation: 'Untitled automation', plan: 'Untitled plan' }
  if (input.kind === 'pr') return `#${input.targetKey}`
  const target = { kind: input.kind, targetScope: input.kind === 'plan' ? targetScope : '', targetKey: input.targetKey }
  const record = (await linkTargetRecordsFor(organizationId, [target])).get(linkTargetRecordKey(target))
  return record?.title?.trim() || fallback[input.kind]
}

export type TaskLinkWrite = IssueLinkInput & { outputOfSessionId?: string }

async function linkFacts(db: Db, organizationId: string, input: TaskLinkWrite, by: Attribution, targetScope: string, targetKey: string) {
  const url = input.url?.trim() || null
  const relation: LinkRelation = input.outputOfSessionId ? 'output' : input.kind === 'pr' ? 'pull-request' : 'reference'
  const canonical = input.kind === 'pr' ? canonicalPullRequest(url, targetScope, targetKey) : null
  const observation = canonical ? await latestObservation(db, organizationId, canonical.repository, canonical.number) : null
  return {
    url,
    relation,
    source: input.automatic ? 'system' : provenanceOf(by),
    author: attributionJson(input.automatic ? { kind: 'system' } : by),
    originSessionId: input.originSessionId?.trim() || null,
    repository: canonical?.repository ?? null,
    number: canonical?.number ?? null,
    authorityKey: observation?.authorityKey ?? null,
  }
}

export async function writeTaskLink(
  db: Db,
  organizationId: string,
  taskId: string,
  input: TaskLinkWrite,
  by: Attribution,
  now = Date.now(),
): Promise<void> {
  assertTaskKey(taskId)
  const targetKey = input.targetKey.trim()
  if (!targetKey) throw new Error('A task link needs a target.')
  const targetScope = canonicalTargetScope(input.kind, (input.targetScope ?? '').trim())
  const title = await snapshotTitle(organizationId, { ...input, targetKey, targetScope })
  const facts = await linkFacts(db, organizationId, input, by, targetScope, targetKey)
  const createdBy = await creatorOf(by, async () => null)

  const pinned = input.pinned === undefined ? null : input.pinned ? 1 : 0

  await db.run(sql`
    INSERT INTO ${resourceLinks}(
      organization_id, source_kind, source_id, target_kind, target_scope, target_key, relation, title, url, source, status,
      pinned, owner_session_id, origin_session_id, repository, number, authority_key, keeps_session, author, created_by, created_at
    ) VALUES (
      ${organizationId}, 'issue', ${taskId}, ${input.kind}, ${targetScope}, ${targetKey}, ${facts.relation}, ${title}, ${facts.url},
      ${facts.source}, 'active',
      COALESCE(${pinned}, 0), ${input.outputOfSessionId ?? null}, ${facts.originSessionId},
      ${facts.repository}, ${facts.number}, ${facts.authorityKey}, 0,
      ${facts.author}, ${createdBy}, ${now}
    )
    ON CONFLICT(organization_id, source_kind, source_id, target_kind, target_scope, target_key) DO UPDATE SET
      title = excluded.title,
      url = COALESCE(excluded.url, resource_links.url),
      pinned = COALESCE(${pinned}, resource_links.pinned)
  `)
  if (pinned === 1) {
    await db.run(sql`
      UPDATE ${resourceLinks} SET pinned = 0
      WHERE ${sourceClause('issue', taskId)} AND resource_links.organization_id = ${organizationId} AND resource_links.pinned = 1
        AND NOT (resource_links.target_kind = ${input.kind} AND resource_links.target_scope = ${targetScope} AND resource_links.target_key = ${targetKey})
    `)
  }
  await appendActivity(organizationId, taskChanged(taskId, by, 'linked', {
    target: { kind: input.kind, scope: targetScope, key: targetKey, title },
  }, now), db)
}

export async function claimSessionOutputLink(db: Db, organizationId: string, taskId: string, target: IssueLinkTarget): Promise<boolean> {
  return (await db.run(sql`
    UPDATE ${resourceLinks} SET relation = 'reference', owner_session_id = NULL
    WHERE ${edgeClause(taskEdge(taskId, target))} AND resource_links.organization_id = ${organizationId} AND resource_links.relation = 'output'
  `)).changes > 0
}

export async function deleteSessionOutputLinks(db: Db, organizationId: string, taskId: string, sessionId: string): Promise<boolean> {
  return (await db.run(sql`
    DELETE FROM ${resourceLinks} WHERE ${sourceClause('issue', taskId)} AND resource_links.organization_id = ${organizationId}
      AND resource_links.relation = 'output' AND resource_links.owner_session_id = ${sessionId}
  `)).changes > 0
}

export async function setTaskLinkPin(
  db: Db,
  organizationId: string,
  taskId: string,
  target: IssueLinkTarget,
  pinned: boolean,
): Promise<boolean> {
  const flag = pinned ? 1 : 0
  const edge = taskEdge(taskId, target)
  const inOrganization = sql`resource_links.organization_id = ${organizationId}`
  const changed = await db.run(sql`
    UPDATE ${resourceLinks} SET pinned = ${flag}
    WHERE ${edgeClause(edge)} AND ${inOrganization} AND resource_links.pinned <> ${flag}
  `)
  if (changed.changes === 0) return false
  if (pinned) {
    await db.run(sql`
      UPDATE ${resourceLinks} SET pinned = 0
      WHERE ${sourceClause('issue', taskId)} AND ${inOrganization} AND resource_links.pinned = 1
        AND NOT (resource_links.target_kind = ${edge.targetKind} AND resource_links.target_scope = ${edge.targetScope} AND resource_links.target_key = ${edge.targetKey})
    `)
  }
  return true
}

export async function deleteTaskLink(
  db: Db,
  scope: RecordScope,
  taskId: string,
  kind: IssueLinkKind,
  targetKey: string,
  targetScope = '',
  by: Attribution,
  now = Date.now(),
): Promise<boolean> {
  const edge = taskEdge(taskId, { kind, targetScope, targetKey })
  const inScope = sql`${edgeClause(edge)} AND ${scopeClause(scope, sql`resource_links.organization_id`)}`
  const existing = titleRowSchema.nullish().parse(await db.get(sql`
    SELECT title, organization_id FROM ${resourceLinks} WHERE ${inScope}
  `))
  if (!existing) return false

  await db.run(sql`DELETE FROM ${resourceLinks} WHERE ${inScope}`)
  await appendActivity(existing.organization_id, taskChanged(taskId, by, 'unlinked', {
    target: { kind, scope: edge.targetScope, key: targetKey, title: existing.title },
  }, now), db)
  return true
}

export async function readTaskLinks(db: Db, actor: Actor, taskId: string, scope: RecordScope = recordScopeOf(actor.principal)): Promise<IssueLink[]> {
  const rows = taskLinkRowSchema.array().parse(await db.all(sql`
    SELECT resource_links.source_id AS issue_id, resource_links.target_kind AS kind, resource_links.target_scope, resource_links.target_key,
      resource_links.title, resource_links.url, resource_links.author, ${sessionIdIfVisible(actor, sql`resource_links.origin_session_id`)} AS origin_session_id,
      ${sessionIdIfVisible(actor, sql`resource_links.owner_session_id`)} AS owner_session_id,
      resource_links.created_at, resource_links.pinned, o.state AS pr_state, o.title AS pr_title
    FROM ${resourceLinks} ${OBSERVATION_JOIN}
    WHERE ${scopeClause(scope, sql`resource_links.organization_id`)} AND ${TASK_LINK} AND resource_links.source_id = ${taskId} AND ${visibleIssueLink(actor)}
    ORDER BY resource_links.created_at DESC, resource_links.target_kind, resource_links.target_key
  `))
  const live = await linkTargetRecordsFor(
    scope,
    rows.map((row) => ({ kind: row.kind, targetScope: row.target_scope, targetKey: row.target_key })),
  )
  const links = rows.map((row) => linkFromRow(row, live))
  const held = new Set(rows.filter((row) => row.kind === 'pr').map((row) => pullRequestKey(row.target_scope, row.target_key)))
  for (const row of await readSessionOwnedPrRows(db, actor, [taskId], scope)) {
    const key = pullRequestKey(row.repository, row.number)
    if (held.has(key)) continue
    held.add(key)
    const link: IssueLink = {
      issueId: taskId,
      kind: 'pr',
      targetScope: row.repository,
      targetKey: String(row.number),
      title: titleOf(row) || `#${row.number}`,
      url: row.url,
      createdBy: linkCreator(row),
      ownerSessionId: row.session_id,
      linkedAt: row.created_at,
    }
    if (row.pr_state === 'missing') link.missing = true
    links.push(link)
  }
  return links.sort((left, right) => right.linkedAt - left.linkedAt)
}

export async function readTasksLinkingTargets(
  db: Db,
  actor: Actor,
  targets: IssueLinkTarget[],
): Promise<IssueLinkedIssue[]> {
  const wanted = targets.slice(0, LINKED_TASKS_TARGET_CAP)
  if (!wanted.length) return []
  const clause = sql.join(wanted.map((target) =>
    sql`(resource_links.target_kind = ${target.kind} AND resource_links.target_scope = ${canonicalTargetScope(target.kind, target.targetScope)} AND resource_links.target_key = ${target.targetKey})`), sql` OR `)
  const rows = linkedTaskRowSchema.array().parse(await db.all(sql`
    SELECT
      resource_links.source_id AS issue_id, resource_links.target_kind AS kind, resource_links.target_scope, resource_links.target_key,
      issues.title, issues.category, issues.reference
    FROM ${resourceLinks}
    LEFT JOIN ${issues} ON issues.id = resource_links.source_id AND ${readableIssue(actor, sql`issues.id`)}
    WHERE ${TASK_LINK} AND (${clause}) AND ${visibleIssueLink(actor)}
    ORDER BY resource_links.created_at DESC
  `))
  return rows.map((row) => {
    const linked: IssueLinkedIssue = {
      issueId: row.issue_id,
      kind: row.kind,
      targetScope: row.target_scope,
      targetKey: row.target_key,
      title: row.title ?? row.issue_id,
      category: row.category ?? 'open',
    }
    if (row.reference !== null) linked.reference = row.reference
    return linked
  })
}

export async function readPrLinkInterests(db: Db, scope: RecordScope, byOrganization = false): Promise<PrLinkInterest[]> {
  const organization = byOrganization ? sql`resource_links.organization_id, ` : sql``
  const rows = prLinkInterestRowSchema.array().parse(await db.all(sql`
    SELECT ${organization}resource_links.target_scope, resource_links.target_key, MAX(o.state) AS pr_state,
      MAX(o.updated_at) AS pr_updated_at,
      MAX(CASE WHEN issues.category = 'done' THEN 0 ELSE 1 END) AS active
    FROM ${resourceLinks}
    LEFT JOIN ${issues} ON issues.id = resource_links.source_id
    ${OBSERVATION_JOIN}
    WHERE ${scopeClause(scope, sql`resource_links.organization_id`)}
      AND ${TASK_PR} AND resource_links.target_scope <> ''
    GROUP BY ${organization}resource_links.target_scope, resource_links.target_key
  `))
  const interests: PrLinkInterest[] = []
  for (const row of rows) {
    const number = Number(row.target_key)
    if (!Number.isSafeInteger(number) || number <= 0) continue
    interests.push({
      organizationId: row.organization_id, projectScope: row.target_scope, number, isActive: row.active === 1,
      state: row.pr_state, updatedAt: row.pr_updated_at,
    })
  }
  return interests
}

export async function recordPullRequestObservation(
  repository: string,
  scopes: readonly string[],
  number: number,
  pullRequest: PullRequest | null,
  organizationId?: string,
): Promise<void> {
  const { sessionIds, tasks } = await recordObservation(database(), { repository, number, scopes, pullRequest, organizationId })
  for (const sessionId of sessionIds) emitSessionPullRequestsChanged(sessionId)
  for (const [taskId, organizationIds] of tasks) emitChanged(taskId, [...organizationIds])
}

export async function linkedPullRequestIsMerged({ projectScope, number }: PrLinkTarget): Promise<boolean> {
  return pullRequestObservedMerged(database(), projectScope, number)
}

function linkSnapshotOf(
  row: { pr_state: PrLinkState | null; pr_draft: number | null; pr_updated_at: string | null; url: string | null; title: string; pr_title: string | null },
  number: number,
): IssuePrSnapshot | null {
  if (!row.pr_state || row.pr_state === 'missing' || row.pr_updated_at === null || row.url === null) return null
  const parsed = parseGitHubPullRequestUrl(row.url)
  if (!parsed) return null
  return {
    number, url: parsed.url, title: titleOf(row),
    state: row.pr_state, draft: row.pr_draft === 1, updatedAt: row.pr_updated_at,
    baseRepo: parsed.baseRepo,
  }
}

export async function readTaskPrLinks(db: Db, actor: Actor, taskIds?: readonly string[]): Promise<TaskSidebarPrLinks> {
  if (taskIds && !taskIds.length) return {}
  const onlyTasks = taskIds
    ? sql` AND resource_links.source_id IN (${sql.join(taskIds.map((taskId) => sql`${taskId}`), sql`, `)})`
    : sql``
  const rows = taskPrLinkRowSchema.array().parse(await db.all(sql`
    SELECT resource_links.source_id AS issue_id, resource_links.target_scope, resource_links.target_key, resource_links.title, resource_links.url,
      resource_links.author, ${sessionIdIfVisible(actor, sql`resource_links.origin_session_id`)} AS origin_session_id, resource_links.created_at, ${OBSERVATION_COLUMNS}
    FROM ${resourceLinks} ${OBSERVATION_JOIN}
    WHERE ${TASK_PR}${onlyTasks} AND ${visibleIssueLink(actor)}
    ORDER BY resource_links.created_at DESC, resource_links.source_id, resource_links.target_scope, resource_links.target_key DESC
  `))
  const dated = new Map<string, Array<{ link: IssueSidebarPrLink; linkedAt: number }>>()
  const held = new Set<string>()
  const add = (taskId: string, link: IssueSidebarPrLink, linkedAt: number) => {
    const entries = dated.get(taskId)
    if (entries) entries.push({ link, linkedAt })
    else dated.set(taskId, [{ link, linkedAt }])
  }
  for (const row of rows) {
    const number = Number(row.target_key)
    if (!Number.isSafeInteger(number) || number <= 0) continue
    const link: IssueSidebarPrLink = {
      number,
      title: titleOf(row),
      targetScope: row.target_scope,
      createdBy: linkCreator(row),
    }
    const snapshot = linkSnapshotOf(row, number)
    if (snapshot) link.snapshot = snapshot
    if (row.pr_state === 'missing') link.missing = true
    if (row.url !== null) link.url = row.url
    if (row.origin_session_id !== null) link.originSessionId = row.origin_session_id
    held.add(`${row.issue_id}\0${pullRequestKey(row.target_scope, number)}`)
    add(row.issue_id, link, row.created_at)
  }
  for (const row of await readSessionOwnedPrRows(db, actor, taskIds)) {
    const key = `${row.issue_id}\0${pullRequestKey(row.repository, row.number)}`
    if (held.has(key)) continue
    held.add(key)
    const link: IssueSidebarPrLink = {
      number: row.number,
      title: titleOf(row) || `#${row.number}`,
      targetScope: row.repository,
      url: row.url,
      createdBy: linkCreator(row),
      ownerSessionId: row.session_id,
    }
    const snapshot = linkSnapshotOf(row, row.number)
    if (snapshot) link.snapshot = snapshot
    if (row.pr_state === 'missing') link.missing = true
    add(row.issue_id, link, row.created_at)
  }
  const links: TaskSidebarPrLinks = {}
  for (const [taskId, entries] of dated) {
    links[taskId] = entries.sort((left, right) => right.linkedAt - left.linkedAt).map((entry) => entry.link)
  }
  return links
}

const linkedTaskIdRowSchema = z.object({ issue_id: z.string() })

export async function emitPullRequestTasksChanged(scope: RecordScope, targetScope: string, number: number): Promise<void> {
  const rows = linkedTaskIdRowSchema.array().parse(await database().all(sql`
    SELECT DISTINCT resource_links.source_id AS issue_id FROM ${resourceLinks}
    WHERE ${scopeClause(scope, sql`resource_links.organization_id`)} AND ${TASK_PR}
      AND lower(resource_links.target_scope) = lower(${targetScope}) AND resource_links.target_key = ${String(number)}
  `))
  for (const row of rows) emitChanged(row.issue_id, organizationsIn(scope))
}
