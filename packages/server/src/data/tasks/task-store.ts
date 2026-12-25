import { afterDatabaseCommit } from '../../db/database'
import { sql, type SQL } from 'drizzle-orm'
import { z } from 'zod'
import { getDatabase, type Db } from '../../db/database'
import { createLogger } from '../../logger'
import { subjectKey } from '@solus/contracts/notifications'
import { parseGitHubPullRequestUrl } from '@solus/contracts/providers'
import { parseIssueKey, issueKey } from '@solus/contracts/task-sources'
import { issueSourceAccess, issueSourceItems, issueSources, issues } from './schema'
import { commentThreads } from '../comments/schema'
import { resourceLinks } from '../links/schema'
import { resolve } from '../notifications/store'
import { personalResourceState } from '../personal-state/schema'
import { LOCAL_ORGANIZATION_ID } from '../../host/machine-kind'
import { recordTaskChange } from './task-revisions'
import { taskCategory } from './status-category'
import { ownerKeyOf, type Actor } from '../../admission/actor'
import { hostUserKey } from '../../host/host-user'
import { linkedToVisibleSession, seesWholeScope } from '../links/visible-links'
import type { ProviderTask, TaskHome } from './providers/types'
import type { Issue, IssueAssigneeCandidate, IssueColumn, IssuePlacement, IssueSummary } from '@solus/contracts/task-types'


const log = createLogger('main', 'task-store')

const categorySchema = z.enum(['open', 'active', 'done'])
const prioritySchema = z.enum(['urgent', 'high', 'medium', 'low'])
const fieldSchema = z.enum(['title', 'body', 'labels', 'assignee', 'priority', 'dueDate'])
export const taskEpicSchema = z.object({
  provider: z.enum(['github', 'jira', 'linear']),
  externalId: z.string(),
  url: z.string(),
  title: z.string(),
  body: z.string(),
})
export const taskHomeSchema: z.ZodType<TaskHome> = z.union([
  z.object({
    provider: z.literal('github'), kind: z.literal('issue'), owner: z.string(), repo: z.string(), number: z.number(),
    boardItems: z.array(z.object({
      projectId: z.string(),
      itemId: z.string(),
      priority: z.object({ fieldId: z.string(), options: z.array(z.object({ id: z.string(), name: z.string() })) }).optional(),
      dueFieldId: z.string().optional(),
    })).optional(),
    canSetStatus: z.boolean().optional(),
  }),
  z.object({ provider: z.literal('github'), kind: z.literal('draft'), projectId: z.string(), itemId: z.string() }),
  z.object({
    provider: z.literal('jira'), cloudId: z.string(), key: z.string(),
    commentAudiences: z.boolean().optional(),
    transitions: z.array(z.object({
      id: z.string(),
      to: z.object({ id: z.string(), name: z.string(), statusCategory: z.object({ key: z.string() }) }),
    })).optional(),
  }),
  z.object({ provider: z.literal('linear'), workspaceId: z.string(), issueId: z.string(), teamId: z.string() }),
])
export const taskColumnsSchema: z.ZodType<IssueColumn[]> = z.array(z.object({ id: z.string(), name: z.string(), category: categorySchema }))

const authorSchema = z.object({ login: z.string(), avatarUrl: z.string().optional() })
const assigneesSchema = z.array(authorSchema.extend({ accountId: z.string().optional() }))

const taskRowSchema = z.object({
  id: z.string(),
  provider: z.enum(['github', 'jira', 'linear']),
  kind: z.enum(['issue', 'draft']),
  reference: z.string().nullable(),
  url: z.string().nullable(),
  title: z.string(),
  body: z.string(),
  state_name: z.string(),
  state_category: categorySchema,
  state_id: z.string().nullable(),
  category: categorySchema,
  assignees: z.string(),
  author: z.string().nullable(),
  comment_count: z.coerce.number().nullable(),
  labels: z.string(),
  priority: prioritySchema.nullable(),
  due_date: z.string().nullable(),
  epic: z.string().nullable(),
  writable_fields: z.string(),
  home: z.string(),
  created_at: z.coerce.number().nullable(),
  updated_at: z.coerce.number(),
  last_read_at: z.coerce.number().nullable(),
  pr_url: z.string().nullable(),
})
const taskSummaryRowSchema = taskRowSchema.omit({ body: true, epic: true })

export type TaskRow = z.infer<typeof taskRowSchema>
type TaskSummaryRow = z.infer<typeof taskSummaryRowSchema>

type TasksChangedListener = (taskId: string | undefined, organizationIds: readonly string[]) => void
const changedListeners = new Set<TasksChangedListener>()

export function onTasksChanged(listener: TasksChangedListener): () => void {
  changedListeners.add(listener)
  return () => changedListeners.delete(listener)
}

/** `organizationIds` names whose links changed. The Solus API tells nobody about a change that names none. */
export function emitChanged(taskId?: string, organizationIds: readonly string[] = []): void {
  void afterDatabaseCommit(async () => {
    recordTaskChange(taskId)
    for (const listener of changedListeners) {
      try {
        listener(taskId, organizationIds)
      } catch (error) {
        log.error('tasks_changed_listener_failed', {
          error: error instanceof Error ? error.message : String(error),
        })
      }
    }
  })
}

export function jsonValue<T>(value: string | null, schema: z.ZodType<T>): T | undefined {
  if (value === null) return undefined
  try {
    return schema.parse(JSON.parse(value))
  } catch {
    return undefined
  }
}

export const database = getDatabase

export function normalizedOptional(value: string | null | undefined): string | null {
  if (value === undefined || value === null) return null
  return value.trim() || null
}

export function assertTaskKey(taskId: string): void {
  if (!parseIssueKey(taskId)) throw new Error(`"${taskId}" is not a task of GitHub or Jira.`)
}

function taskSummaryFromRow(row: TaskSummaryRow, placements: IssuePlacement[]): IssueSummary {
  const task: IssueSummary = {
    id: row.id,
    providerId: row.provider,
    kind: row.kind,
    title: row.title,
    url: row.url,
    state: {
      name: row.state_name, category: row.state_category,
      ...(row.provider === 'github' && row.state_id !== null && { id: row.state_id }),
    },
    category: row.category,
    placements,
    assignees: jsonValue(row.assignees, assigneesSchema) ?? [],
    labels: jsonValue(row.labels, z.array(z.string())) ?? [],
    writableFields: jsonValue(row.writable_fields, z.array(fieldSchema)) ?? [],
    updatedAt: row.updated_at,
  }
  if (row.reference !== null) task.reference = row.reference
  const first = task.assignees?.[0]
  if (first) {
    task.assignee = first.login
    if (first.avatarUrl !== undefined) task.assigneeAvatarUrl = first.avatarUrl
  }
  const author = jsonValue(row.author, authorSchema)
  if (author) task.author = author
  if (row.comment_count !== null) task.commentCount = row.comment_count
  if (row.due_date !== null) task.dueDate = row.due_date
  if (row.priority !== null) task.priority = row.priority
  if (row.pr_url !== null) task.pr = { url: row.pr_url, number: parseGitHubPullRequestUrl(row.pr_url)?.number ?? 0 }
  if (row.created_at !== null) task.createdAt = row.created_at
  if (row.last_read_at !== null) task.lastReadAt = row.last_read_at
  return task
}

function taskFromRow(row: TaskRow, placements: IssuePlacement[]): Issue {
  const task: Issue = { ...taskSummaryFromRow(row, placements), body: row.body }
  const epic = jsonValue(row.epic, taskEpicSchema)
  if (epic) task.epic = epic
  return task
}

const TASK_PR_URL = sql`(SELECT resource_links.url FROM ${resourceLinks}
    WHERE resource_links.source_kind = 'issue' AND resource_links.source_id = issues.id AND resource_links.target_kind = 'pr' AND resource_links.url IS NOT NULL
    ORDER BY resource_links.created_at DESC LIMIT 1) AS pr_url`

function columnsOf(names: readonly string[]): SQL {
  return sql.join(names.map((name) => sql`${sql.identifier('issues')}.${sql.identifier(name)}`), sql`, `)
}
function readerReadColumn(personKey: string | null): SQL {
  if (personKey === null) return sql`NULL AS last_read_at`
  return sql`(SELECT personal_resource_state.viewed_at FROM ${personalResourceState}
    WHERE personal_resource_state.organization_id = ${LOCAL_ORGANIZATION_ID} AND personal_resource_state.resource_kind = 'issue'
      AND personal_resource_state.resource_id = issues.id AND personal_resource_state.created_by = ${personKey}) AS last_read_at`
}

const TASK_COLUMNS = taskRowSchema.keyof().options.filter((name) => name !== 'pr_url' && name !== 'last_read_at')
const taskSelect = (personKey: string | null) => sql`SELECT ${columnsOf(TASK_COLUMNS)}, ${TASK_PR_URL}, ${readerReadColumn(personKey)} FROM ${issues}`
const taskSummarySelect = (personKey: string | null) => sql`SELECT ${columnsOf(TASK_COLUMNS.filter((name) => name !== 'body' && name !== 'epic'))}, ${TASK_PR_URL}, ${readerReadColumn(personKey)} FROM ${issues}`

const placementRowSchema = z.object({ issue_id: z.string(), source_key: z.string(), column_id: z.string().nullable() })

async function placementsOf(db: Db, taskIds: readonly string[], personKey?: string): Promise<Map<string, IssuePlacement[]>> {
  const placements = new Map<string, IssuePlacement[]>()
  if (!taskIds.length) return placements
  const readByPerson = personKey === undefined
    ? sql``
    : sql` AND EXISTS (SELECT 1 FROM ${issueSourceAccess} WHERE issue_source_access.source_key = issue_source_items.source_key
        AND issue_source_access.user_id = ${personKey} AND issue_source_access.checked_at IS NOT NULL)`
  const rows = placementRowSchema.array().parse(await db.all(sql`
    SELECT issue_id, source_key, column_id FROM ${issueSourceItems}
    WHERE issue_id IN (${sql.join(taskIds.map((taskId) => sql`${taskId}`), sql`, `)})${readByPerson}
    ORDER BY source_key
  `))
  for (const row of rows) {
    const placement = { sourceKey: row.source_key, columnId: row.column_id }
    const held = placements.get(row.issue_id)
    if (held) held.push(placement)
    else placements.set(row.issue_id, [placement])
  }
  return placements
}

export async function loadTask(id: string, db: Db = database(), personKey: string | null = null): Promise<Issue | null> {
  const row = taskRowSchema.nullish().parse(await db.get(sql`${taskSelect(personKey)} WHERE issues.id = ${id}`))
  if (!row) return null
  return taskFromRow(row, (await placementsOf(db, [id])).get(id) ?? [])
}

export async function taskHomeOf(id: string, db: Db = database()): Promise<TaskHome | null> {
  const row = z.object({ home: z.string() }).nullish().parse(await db.get(sql`SELECT home FROM ${issues} WHERE id = ${id}`))
  return row ? jsonValue(row.home, taskHomeSchema) ?? null : null
}

export function issueReaderKey(actor: Actor): string {
  return ownerKeyOf(actor) ?? hostUserKey()
}

export function listedIssue(actor: Actor, issueId: SQL): SQL {
  return sql`(
      EXISTS (SELECT 1 FROM ${issueSourceItems} JOIN ${issueSourceAccess} ON issue_source_access.source_key = issue_source_items.source_key
        WHERE issue_source_items.issue_id = ${issueId} AND issue_source_access.user_id = ${issueReaderKey(actor)} AND issue_source_access.checked_at IS NOT NULL)
      OR ${linkedToVisibleSession(actor, issueId)}
    )`
}

export function readableIssue(actor: Actor, issueId: SQL): SQL {
  return seesWholeScope(actor) ? sql`1 = 1` : listedIssue(actor, issueId)
}

export async function readTask(actor: Actor, id: string): Promise<Issue | null> {
  const db = database()
  const row = taskRowSchema.nullish().parse(await db.get(sql`
    ${taskSelect(issueReaderKey(actor))} WHERE issues.id = ${id} AND ${readableIssue(actor, sql`issues.id`)}
  `))
  if (!row) return null
  return taskFromRow(row, (await placementsOf(db, [id])).get(id) ?? [])
}

export async function listTasks(actor: Actor, taskIds?: readonly string[]): Promise<IssueSummary[]> {
  if (taskIds && !taskIds.length) return []
  const db = database()
  const named = taskIds
    ? sql`issues.id IN (${sql.join(taskIds.map((taskId) => sql`${taskId}`), sql`, `)}) AND `
    : sql``
  const rows = taskSummaryRowSchema.array().parse(await db.all(sql`
    ${taskSummarySelect(issueReaderKey(actor))}
    WHERE ${named}${listedIssue(actor, sql`issues.id`)}
    ORDER BY issues.updated_at DESC, issues.id
  `))
  const placements = await placementsOf(db, rows.map((row) => row.id), issueReaderKey(actor))
  return rows.map((row) => taskSummaryFromRow(row, placements.get(row.id) ?? []))
}

export async function loadTaskSummaries(taskIds: readonly string[]): Promise<IssueSummary[]> {
  if (!taskIds.length) return []
  const db = database()
  const rows = taskSummaryRowSchema.array().parse(await db.all(sql`
    ${taskSummarySelect(null)} WHERE issues.id IN (${sql.join(taskIds.map((taskId) => sql`${taskId}`), sql`, `)})
  `))
  const placements = await placementsOf(db, rows.map((row) => row.id))
  return rows.map((row) => taskSummaryFromRow(row, placements.get(row.id) ?? []))
}

export interface TaskCategoryChange {
  taskId: string
  from: Issue['category'] | null
  to: Issue['category']
}

export interface TaskUpsert {
  changed: boolean
  previousAssignee: string | null | undefined
}

const storedFactsRowSchema = z.object({
  epic: z.string().nullable(),
  title: z.string(),
  body: z.string(),
  state_name: z.string(),
  state_category: z.string(),
  state_id: z.string().nullable(),
  assignees: z.string(),
  author: z.string().nullable(),
  comment_count: z.coerce.number().nullable(),
  labels: z.string(),
  priority: z.string().nullable(),
  due_date: z.string().nullable(),
  reference: z.string().nullable(),
  updated_at: z.coerce.number(),
})

function assigneesOf(task: ProviderTask): IssueAssigneeCandidate[] {
  return task.assignees ?? (task.assignee ? [{ login: task.assignee, avatarUrl: task.assigneeAvatarUrl }] : [])
}

async function resolveAssignment(db: Db, task: ProviderTask, previousAssignee: string | null): Promise<void> {
  if (!previousAssignee || assigneesOf(task).some((person) => person.login === previousAssignee)) return
  await resolve(db, LOCAL_ORGANIZATION_ID, subjectKey({ kind: 'issue', issueId: issueKey(task.ref) }))
}

export async function upsertProviderTask(db: Db, task: ProviderTask, now: number): Promise<TaskUpsert> {
  const id = issueKey(task.ref)
  const existing = storedFactsRowSchema.nullish().parse(await db.get(sql`
    SELECT epic, title, body, state_name, state_category, state_id, assignees, author, comment_count, labels, priority, due_date, reference, updated_at
    FROM ${issues} WHERE id = ${id}
  `))
  let epic = task.epic ?? null
  const heldEpic = existing ? jsonValue(existing.epic, taskEpicSchema) : undefined
  if (epic && !epic.body && heldEpic?.externalId === epic.externalId) epic = { ...epic, body: heldEpic.body }
  const labels = JSON.stringify(task.labels)
  const assignees = JSON.stringify(assigneesOf(task))
  const author = task.author ? JSON.stringify(task.author) : null
  const commentCount = task.commentCount ?? null
  const stateId = task.stateId ?? null
  await db.run(sql`
    INSERT INTO ${issues}(
      id, provider, kind, reference, url, title, body, state_name, state_category, state_id, category,
      assignees, author, comment_count, labels, priority, due_date, epic, writable_fields, home,
      created_at, updated_at, fetched_at
    ) VALUES (
      ${id}, ${task.ref.provider}, ${task.kind}, ${task.reference ?? null}, ${task.url}, ${task.title}, ${task.body},
      ${task.state.name}, ${task.state.category}, ${stateId}, ${taskCategory(task.state.category, [])},
      ${assignees}, ${author}, ${commentCount}, ${labels}, ${task.priority ?? null}, ${task.dueDate ?? null},
      ${epic ? JSON.stringify(epic) : null}, ${JSON.stringify(task.writableFields)}, ${JSON.stringify(task.home)},
      ${task.createdAt ?? null}, ${task.updatedAt}, ${now}
    )
    ON CONFLICT(id) DO UPDATE SET
      kind = excluded.kind, reference = excluded.reference, url = excluded.url, title = excluded.title, body = excluded.body,
      state_name = excluded.state_name, state_category = excluded.state_category, state_id = excluded.state_id,
      assignees = excluded.assignees, labels = excluded.labels,
      author = COALESCE(excluded.author, issues.author), comment_count = COALESCE(excluded.comment_count, issues.comment_count),
      priority = excluded.priority, due_date = excluded.due_date, epic = excluded.epic,
      writable_fields = excluded.writable_fields, home = excluded.home,
      created_at = COALESCE(excluded.created_at, issues.created_at), updated_at = excluded.updated_at, fetched_at = excluded.fetched_at
  `)
  if (!existing) return { changed: true, previousAssignee: undefined }
  const previousAssignee = jsonValue(existing.assignees, assigneesSchema)?.[0]?.login ?? null
  await resolveAssignment(db, task, previousAssignee)
  const changed = listFactsOf(existing) !== JSON.stringify([
    task.title, task.body, task.state.name, task.state.category, stateId, assignees, labels,
    task.priority ?? null, task.dueDate ?? null, task.reference ?? null, task.updatedAt,
    author ?? existing.author, commentCount ?? existing.comment_count,
  ])
  return { changed, previousAssignee }
}

function listFactsOf(stored: z.infer<typeof storedFactsRowSchema>): string {
  return JSON.stringify([
    stored.title, stored.body, stored.state_name, stored.state_category, stored.state_id, stored.assignees, stored.labels,
    stored.priority, stored.due_date, stored.reference, stored.updated_at, stored.author, stored.comment_count,
  ])
}

const categoryFactsRowSchema = z.object({ id: z.string(), state_category: categorySchema, category: categorySchema })
const itemColumnRowSchema = z.object({ issue_id: z.string(), column_id: z.string().nullable(), columns: z.string() })

export async function refreshTaskCategories(db: Db, taskIds: readonly string[], created: ReadonlySet<string> = new Set()): Promise<TaskCategoryChange[]> {
  const ids = [...new Set(taskIds)]
  if (!ids.length) return []
  const named = sql.join(ids.map((taskId) => sql`${taskId}`), sql`, `)
  const facts = categoryFactsRowSchema.array().parse(await db.all(sql`
    SELECT id, state_category, category FROM ${issues} WHERE id IN (${named})
  `))
  const items = itemColumnRowSchema.array().parse(await db.all(sql`
    SELECT issue_source_items.issue_id, issue_source_items.column_id, issue_sources.columns
    FROM ${issueSourceItems} JOIN ${issueSources} ON issue_sources.source_key = issue_source_items.source_key
    WHERE issue_source_items.issue_id IN (${named}) AND issue_source_items.column_id IS NOT NULL
  `))
  const columnCategories = new Map<string, Issue['category'][]>()
  for (const item of items) {
    const column = (jsonValue(item.columns, taskColumnsSchema) ?? []).find((candidate) => candidate.id === item.column_id)
    if (!column) continue
    const held = columnCategories.get(item.issue_id)
    if (held) held.push(column.category)
    else columnCategories.set(item.issue_id, [column.category])
  }
  const changes: TaskCategoryChange[] = []
  for (const fact of facts) {
    const category = taskCategory(fact.state_category, columnCategories.get(fact.id) ?? [])
    const isNew = created.has(fact.id)
    if (category === fact.category && !isNew) continue
    if (category !== fact.category) await db.run(sql`UPDATE ${issues} SET category = ${category} WHERE id = ${fact.id}`)
    if (category === 'done') await resolve(db, LOCAL_ORGANIZATION_ID, subjectKey({ kind: 'issue', issueId: fact.id }))
    changes.push({ taskId: fact.id, from: isNew ? null : fact.category, to: category })
  }
  return changes
}

export async function taskKeyNamed(named: string, db: Db = database()): Promise<string | null> {
  const name = named.trim()
  if (parseIssueKey(name)) return name
  const wanted = name.replace(/\/+$/, '').toLowerCase()
  if (!wanted) return null
  const row = z.object({ id: z.string() }).nullish().parse(await db.get(sql`
    SELECT id FROM ${issues} WHERE lower(rtrim(url, '/')) = ${wanted} OR lower(reference) = ${wanted}
    ORDER BY updated_at DESC LIMIT 1
  `))
  return row?.id ?? null
}

export async function storedTaskIds(db: Db, taskIds: readonly string[]): Promise<Set<string>> {
  if (!taskIds.length) return new Set()
  const rows = z.object({ id: z.string() }).array().parse(await db.all(sql`
    SELECT id FROM ${issues} WHERE id IN (${sql.join(taskIds.map((taskId) => sql`${taskId}`), sql`, `)})
  `))
  return new Set(rows.map((row) => row.id))
}

export async function finishedTaskIds(taskIds: readonly string[]): Promise<Set<string>> {
  if (!taskIds.length) return new Set()
  const rows = z.object({ id: z.string() }).array().parse(await database().all(sql`
    SELECT id FROM ${issues} WHERE category = 'done' AND id IN (${sql.join(taskIds.map((taskId) => sql`${taskId}`), sql`, `)})
  `))
  return new Set(rows.map((row) => row.id))
}

export const UNHELD_TASK_MAX_AGE_MS = 24 * 60 * 60_000
const PRUNE_LIMIT = 500

export async function pruneUnheldTasks(db: Db, leftSource: readonly string[], staleBefore: number): Promise<string[]> {
  const stale = sql`issues.fetched_at < ${staleBefore}`
  const candidates = leftSource.length
    ? sql`(issues.id IN (${sql.join(leftSource.map((taskId) => sql`${taskId}`), sql`, `)}) OR ${stale})`
    : stale
  const rows = z.object({ id: z.string() }).array().parse(await db.all(sql`
    SELECT issues.id FROM ${issues}
    WHERE ${candidates}
      AND NOT EXISTS (SELECT 1 FROM ${issueSourceItems} WHERE issue_source_items.issue_id = issues.id)
      AND NOT EXISTS (SELECT 1 FROM ${resourceLinks} WHERE resource_links.source_kind = 'issue' AND resource_links.source_id = issues.id)
      AND NOT EXISTS (SELECT 1 FROM ${commentThreads} WHERE comment_threads.subject_kind = 'issue' AND comment_threads.subject_id = issues.id
        AND comment_threads.delivery_state = 'pending')
    LIMIT ${PRUNE_LIMIT}
  `))
  const pruned = rows.map((row) => row.id)
  if (!pruned.length) return []
  const named = sql.join(pruned.map((taskId) => sql`${taskId}`), sql`, `)
  await db.run(sql`DELETE FROM ${commentThreads} WHERE subject_kind = 'issue' AND subject_id IN (${named})`)
  await db.run(sql`DELETE FROM ${issues} WHERE id IN (${named})`)
  return pruned
}
