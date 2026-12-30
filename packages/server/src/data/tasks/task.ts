import { serializeTaskWrite } from './task-writes'
import type { TaskInvolvement } from '@solus/contracts/task-data'
import { sql } from 'drizzle-orm'
import { subjectKey } from '@solus/contracts/notifications'
import { parseIssueKey, issueKey, issueSourceKey, supportsAssigneeSearch, type IssueRef, type IssueSource, type IssueStatusCategory } from '@solus/contracts/task-sources'
import type {
  Issue,
  IssueAssigneeCandidate,
  IssueCommentAudience,
  IssueCreateInput,
  IssueDetails,
  IssueField,
  IssueMoveTarget,
  IssueSnapshot,
  IssueSummary,
  IssueUpdatePatch,
} from '@solus/contracts/task-types'
import type { Actor } from '../../admission/actor'
import { createLogger } from '../../logger'
import { deleteActivityFor } from '../activity/activity'
import { deleteThreadsOf } from '../comments/comment-threads'
import { deleteEdgesOf } from '../links/resource-links'
import { resolve } from '../notifications/store'
import { LOCAL_ORGANIZATION_ID } from '../../host/machine-kind'
import { classifyProviderFailure, taskWriteError } from './providers/failures'
import { taskAdapters } from './providers/registry'
import type { ProviderTask, ProviderTaskDetails, TaskHome } from './providers/types'
import { issueSourceItems, issues } from './schema'
import { personalResourceState } from '../personal-state/schema'
import { assetReferencesIn } from './task-assets'
import { notifyTaskAssignments } from './task-assignment'
import { taskAttachments } from './task-attachments'
import { stateColumnOf, storeProviderTask, storeTaskColumn } from './task-cache'
import {
  commentsForTask,
  discardUnsentComment,
  hasComment,
  markCommentFailed,
  markCommentSent,
  requireUnsentComment,
  storeProviderComments,
  storeSentComment,
  storeUnsentComment,
  taskThreads,
  type NewTaskComment,
} from './task-comments'
import { taskSessions } from './task-sessions'
import { loadTaskSource, loadTaskSources, sourceItemsOfTask, type StoredTaskSource } from './task-source-store'
import { readTaskSource } from './task-sources'
import { database, emitChanged, issueReaderKey, loadTask, loadTaskSummaries, readTask, taskHomeOf } from './task-store'


const log = createLogger('main', 'task')

function refOf(taskId: string): IssueRef {
  const ref = parseIssueKey(taskId)
  if (!ref) throw new Error(`"${taskId}" is not a task of GitHub or Jira.`)
  return ref
}

async function fetchTask(taskId: string): Promise<Issue> {
  const ref = refOf(taskId)
  return storeTaskDetails(await taskAdapters().provider(ref.provider).fetch(ref))
}

async function storeTaskDetails(answer: ProviderTaskDetails): Promise<Issue> {
  const task = await storeProviderTask(answer.task)
  await database().transaction((db) => storeProviderComments(db, task.id, answer.comments, answer.commentsTruncated))
  return task
}

export async function cachedTask(actor: Actor, taskId: string): Promise<Issue> {
  return await readTask(actor, taskId) ?? await fetchTask(taskId)
}

async function writableTask(actor: Actor, taskId: string): Promise<{ task: Issue; home: TaskHome }> {
  const task = await cachedTask(actor, taskId)
  const home = await taskHomeOf(taskId)
  if (!home) throw new Error(`Solus cannot write to task ${task.reference ?? taskId}: read it again.`)
  return { task, home }
}

export async function taskDetails(actor: Actor, taskId: string): Promise<IssueDetails> {
  return detailsOf(actor, await readTask(actor, taskId), taskId)
}

async function acceptedTaskDetails(actor: Actor, taskId: string): Promise<IssueDetails> {
  return detailsOf(actor, await loadTask(taskId, database(), issueReaderKey(actor)), taskId)
}

async function detailsOf(actor: Actor, task: Issue | null, taskId: string): Promise<IssueDetails> {
  if (!task) throw new Error(`Task ${taskId} not found.`)
  const home = task.providerId === 'jira' ? await taskHomeOf(taskId) : null
  return {
    task,
    ...(home?.provider === 'jira' && home.commentAudiences !== undefined && { commentAudiences: home.commentAudiences }),
    comments: await commentsForTask(taskId),
    ...await taskAttachments(actor, taskId),
  }
}

export async function getTask(
  actor: Actor, taskId: string,
  options?: { resolved?: ProviderTaskDetails; providerMetadata?: boolean }
): Promise<IssueDetails> {
  const before = await loadTask(taskId)
  const personKey = issueReaderKey(actor)
  try {
    const ref = refOf(taskId)
    const answer = options?.resolved ?? await taskAdapters().provider(ref.provider).fetch(ref, options)
    const task = await storeTaskDetails(answer)
    if (!before || before.updatedAt !== task.updatedAt || before.category !== task.category || before.state.name !== task.state.name || before.state.id !== task.state.id) emitChanged(taskId)
    if (before && task.assignee && task.assignee !== before.assignee) {
      const assignment = { taskId, title: task.title, provider: task.providerId, assignee: task.assignee, updatedAt: task.updatedAt }
      await notifyTaskAssignments([assignment], personKey).catch((error) => {
        log.warn('task_assignment_notify_failed', { taskId, error: error instanceof Error ? error.message : String(error) })
      })
    }
    const details = await acceptedTaskDetails(actor, taskId)
    return {
      ...details,
      ...(answer.providerMetadata && { providerMetadata: answer.providerMetadata }),
      ...(answer.statusOptions && { statusOptions: answer.statusOptions }),
    }
  } catch (error) {
    const cached = await readTask(actor, taskId)
    if (!cached) throw taskWriteError(error)
    log.warn('task_read_from_cache', { taskId, error: error instanceof Error ? error.message : String(error) })
    return { ...await detailsOf(actor, cached, taskId), fromCache: true }
  }
}

export async function taskSnapshot(actor: Actor, taskId: string): Promise<IssueSnapshot> {
  return { details: await detailsOf(actor, await cachedTask(actor, taskId), taskId), sessions: (await taskSessions(actor, taskId))[taskId] ?? [] }
}

const PATCH_FIELDS: IssueField[] = ['title', 'body', 'labels', 'assignee', 'priority', 'dueDate']
const FIELD_NAMES = {
  title: 'the title',
  body: 'the description',
  labels: 'labels',
  assignee: 'the assignee',
  priority: 'the priority',
  dueDate: 'the due date',
} satisfies Record<IssueField, string>

function assertPublishable(home: TaskHome, body: string): void {
  const blocked = taskAdapters().provider(home.provider).unpublishableAssets(home, body)
  if (!blocked.length) return
  const where = home.provider === 'jira' ? 'Jira' : home.provider === 'linear' ? 'Linear' : home.kind === 'draft' ? 'A GitHub draft item' : 'GitHub'
  throw new Error(`${where} cannot hold .${blocked[0].extension} attachments. Remove the file, or add it on the provider.`)
}

async function publishedBody(home: TaskHome, body: string): Promise<string> {
  if (!assetReferencesIn(body).length) return body
  assertPublishable(home, body)
  const provider = taskAdapters().provider(home.provider)
  return provider.publishAssets(home, body)
}

export function updateTask(actor: Actor, taskId: string, patch: IssueUpdatePatch): Promise<Issue> {
  return serializeTaskWrite(taskId, () => updateTaskNow(actor, taskId, patch))
}

async function updateTaskNow(actor: Actor, taskId: string, patch: IssueUpdatePatch): Promise<Issue> {
  const { task, home } = await writableTask(actor, taskId)
  if (patch.assignees && (patch.assignees.length > 100 || patch.assignees.some((login) => !login.trim()))) throw new Error('Invalid assignees.')
  if (patch.assignees !== undefined && !task.writableFields.includes('assignee')) throw new Error('This provider does not accept assignee changes.')
  const fields = PATCH_FIELDS.filter((field) => patch[field] !== undefined || field === 'assignee' && patch.assignees !== undefined)
  if (!fields.length) return task
  const refused = fields.find((field) => !task.writableFields.includes(field))
  if (refused) throw new Error(`${task.reference ?? 'This task'} does not take a change of ${FIELD_NAMES[refused]} from Solus.`)
  if (patch.title !== undefined && !patch.title.trim()) throw new Error('Task title cannot be empty.')
  let updated: ProviderTask
  try {
    const body = patch.body === undefined ? undefined : await publishedBody(home, patch.body)
    updated = await taskAdapters().provider(home.provider).update(home, body === undefined ? patch : { ...patch, body }, providerTaskOf(task, home))
  } catch (error) {
    throw taskWriteError(error)
  }
  const stored = await storeProviderTask(updated)
  emitChanged(taskId)
  return stored
}

function providerTaskOf(task: Issue, home: TaskHome): ProviderTask {
  return {
    ref: refOf(task.id),
    kind: task.kind,
    reference: task.reference,
    url: task.url,
    title: task.title,
    body: task.body,
    state: { ...task.state },
    stateId: task.state.id,
    assignees: task.assignees ? [...task.assignees] : undefined,
    assignee: task.assignee,
    assigneeAvatarUrl: task.assigneeAvatarUrl,
    author: task.author,
    commentCount: task.commentCount,
    labels: [...task.labels],
    priority: task.priority,
    dueDate: task.dueDate,
    epic: task.epic,
    writableFields: [...task.writableFields],
    home,
    createdAt: task.createdAt,
    updatedAt: task.updatedAt,
  }
}

function firstColumnOf(source: StoredTaskSource, category: IssueStatusCategory): string | null {
  return source.columns.find((column) => column.category === category)?.id ?? null
}

export function moveTask(actor: Actor, taskId: string, target: IssueMoveTarget): Promise<Issue> {
  return serializeTaskWrite(taskId, () => moveTaskNow(actor, taskId, target))
}

async function moveTaskNow(actor: Actor, taskId: string, target: IssueMoveTarget): Promise<Issue> {
  const { task, home } = await writableTask(actor, taskId)
  const items = await sourceItemsOfTask(taskId)
  const sources = await loadTaskSources(items.map((item) => item.sourceKey))
  const adapters = taskAdapters()
  const current = providerTaskOf(task, home)
  try {
    if ('sourceKey' in target) {
      const item = items.find((candidate) => candidate.sourceKey === target.sourceKey)
      const source = sources.get(target.sourceKey)
      if (!item || !source) throw new Error(`${task.reference ?? 'This task'} is not in that task source.`)
      if (!source.columns.some((column) => column.id === target.columnId)) throw new Error(`${source.label} has no such column.`)
      const moved = await adapters.source(source.source.kind).move({
        source: source.source, writeState: source.writeState, home, itemId: item.itemId, columnId: target.columnId, current,
      })
      if (moved) await storeProviderTask(moved)
      if (source.source.kind !== 'github-repo') await storeTaskColumn(taskId, target.sourceKey, target.columnId)
    } else if ('statusId' in target) {
      await moveToRepositoryStatus(home, target.statusId, current)
    } else if (home.provider !== 'github') {
      if (task.state.category !== target.category) await storeProviderTask(await adapters.provider(home.provider).setState(home, target.category, current))
    } else {
      const wantsDone = target.category === 'done'
      if (home.kind === 'issue' && (task.state.category === 'done') !== wantsDone) {
        await storeProviderTask(await adapters.provider('github').setState(home, target.category, current))
      }
      for (const item of items) {
        const source = sources.get(item.sourceKey)
        if (source?.source.kind !== 'github-project') continue
        const columnId = firstColumnOf(source, target.category)
        if (!columnId || columnId === item.columnId) continue
        await adapters.source('github-project').move({ source: source.source, writeState: source.writeState, home, itemId: item.itemId, columnId, current })
        await storeTaskColumn(taskId, item.sourceKey, columnId)
      }
    }
  } catch (error) {
    throw taskWriteError(error)
  } finally {
    emitChanged(taskId)
  }
  const moved = await loadTask(taskId)
  if (!moved) throw new Error(`Task ${taskId} not found.`)
  return moved
}

async function moveToRepositoryStatus(home: TaskHome, statusId: string, current: ProviderTask): Promise<void> {
  const provider = taskAdapters().provider(home.provider)
  const moved = await provider.setNamedStatus?.(home, statusId, current)
  if (!moved) throw new Error('This task does not take a repository issue status.')
  await storeProviderTask(moved)
}

const STATUS_CATEGORIES: readonly IssueStatusCategory[] = ['open', 'active', 'done']

export interface NamedTaskStatus {
  target: IssueMoveTarget
  category: IssueStatusCategory
}

export async function namedTaskStatus(actor: Actor, taskId: string, status: string): Promise<NamedTaskStatus> {
  const wanted = status.trim().toLowerCase()
  const category = STATUS_CATEGORIES.find((candidate) => candidate === wanted)
  if (category) return { target: { category }, category }
  await cachedTask(actor, taskId)
  const items = await sourceItemsOfTask(taskId)
  const sources = await loadTaskSources(items.map((item) => item.sourceKey))
  for (const item of items) {
    const column = sources.get(item.sourceKey)?.columns.find((candidate) => candidate.name.toLowerCase() === wanted)
    if (column) return { target: { sourceKey: item.sourceKey, columnId: column.id }, category: column.category }
  }
  const names = [...new Set(items.flatMap((item) => sources.get(item.sourceKey)?.columns.map((column) => column.name) ?? []))]
  throw new Error(`"${status}" is not a status of this task. Use open, active or done${names.length ? `, or a column: ${names.join(', ')}` : ''}.`)
}

export async function moveTaskToStatus(actor: Actor, taskId: string, status: string): Promise<Issue> {
  return moveTask(actor, taskId, (await namedTaskStatus(actor, taskId, status)).target)
}

export async function createTask(input: IssueCreateInput, personKey: string): Promise<Issue> {
  const title = input.title.trim()
  if (!title) throw new Error('Task title cannot be empty.')
  const { source } = input
  const sourceKey = issueSourceKey(source)
  let stored = await loadTaskSource(sourceKey)
  if (stored?.fetchedAt == null) {
    await readTaskSource(source, personKey)
    stored = await loadTaskSource(sourceKey)
  }
  if (input.columnId !== undefined && !stored?.columns.some((column) => column.id === input.columnId)) {
    throw new Error(`${stored?.label ?? 'This task source'} has no such column.`)
  }
  let task: Issue
  try {
    const item = await taskAdapters().source(source.kind).create({
      source,
      writeState: stored?.writeState ?? null,
      draft: {
        title, body: input.body, columnId: input.columnId, assignees: input.assignees, assignee: input.assignee,
        dueDate: input.dueDate, priority: input.priority, labels: input.labels,
      },
    })
    task = await storeProviderTask(item.task, { place: { sourceKey, columnId: item.columnId, itemId: item.itemId } })
  } catch (error) {
    throw taskWriteError(error)
  }
  emitChanged(task.id)
  return task
}

export async function deleteTask(actor: Actor, taskId: string): Promise<boolean> {
  const { task, home } = await writableTask(actor, taskId)
  if (task.kind !== 'draft') throw new Error(`${task.reference ?? 'This task'} is an issue. Close it or move it; Solus deletes only a draft item.`)
  try {
    await taskAdapters().provider(home.provider).remove(home)
  } catch (error) {
    throw taskWriteError(error)
  }
  await database().transaction(async (db) => {
    await db.run(sql`DELETE FROM ${issues} WHERE id = ${taskId}`)
    await db.run(sql`DELETE FROM ${issueSourceItems} WHERE issue_id = ${taskId}`)
    await deleteEdgesOf(db, 'issue', taskId)
    await deleteThreadsOf(db, taskThreads(taskId))
    await deleteActivityFor({ kind: 'issue', id: taskId }, db)
    await resolve(db, LOCAL_ORGANIZATION_ID, subjectKey({ kind: 'issue', issueId: taskId }))
    await db.run(sql`DELETE FROM ${personalResourceState} WHERE resource_kind = 'issue' AND resource_id = ${taskId}`)
  })
  emitChanged()
  return true
}

export async function markTaskRead(actor: Actor, taskId: string, read: boolean): Promise<Issue> {
  await database().run(sql`
    INSERT INTO ${personalResourceState} (organization_id, resource_kind, resource_id, created_by, viewed_at)
    VALUES (${LOCAL_ORGANIZATION_ID}, 'issue', ${taskId}, ${issueReaderKey(actor)}, ${read ? Date.now() : null})
    ON CONFLICT (organization_id, resource_kind, resource_id, created_by) DO UPDATE SET viewed_at = excluded.viewed_at
  `)
  const task = await readTask(actor, taskId)
  if (!task) throw new Error(`Task ${taskId} not found.`)
  emitChanged(taskId)
  return task
}

async function sendComment(home: TaskHome, body: string, audience?: IssueCommentAudience) {
  const provider = taskAdapters().provider(home.provider)
  if (home.provider === 'jira') return provider.comment(home, body, audience)
  if (audience !== undefined) throw new Error('This issue does not support comment audiences.')
  return provider.comment(home, await publishedBody(home, body))
}

interface CommentFailureOptions {
  keepDraftOnFailure?: boolean
  refuseWithoutAccess?: boolean
}

export function commentOnTask(
  actor: Actor,
  taskId: string,
  input: NewTaskComment,
  onFailure: CommentFailureOptions = {},
): Promise<IssueDetails> {
  return serializeTaskWrite(taskId, () => commentOnTaskNow(actor, taskId, input, onFailure))
}

async function commentOnTaskNow(
  actor: Actor, taskId: string, input: NewTaskComment, { keepDraftOnFailure, refuseWithoutAccess }: CommentFailureOptions,
): Promise<IssueDetails> {
  const body = input.body.trim()
  if (!body) throw new Error('Task comment cannot be empty.')
  const { home } = await writableTask(actor, taskId)
  if (input.id && await hasComment(taskId, input.id)) return acceptedTaskDetails(actor, taskId)
  assertPublishable(home, body)
  try {
    await storeSentComment(taskId, { ...input, body }, await sendComment(home, body, input.audience))
  } catch (error) {
    const failure = taskWriteError(error)
    log.warn('task_comment_not_sent', { taskId, error: failure.message })
    if (keepDraftOnFailure || (refuseWithoutAccess && classifyProviderFailure(error).health === 'no_access')) throw failure
    await storeUnsentComment(taskId, { ...input, body }, failure.message)
  }
  emitChanged(taskId)
  return acceptedTaskDetails(actor, taskId)
}

export function retryTaskComment(actor: Actor, taskId: string, commentId: string): Promise<IssueDetails> {
  return serializeTaskWrite(taskId, () => retryTaskCommentNow(actor, taskId, commentId))
}

async function retryTaskCommentNow(actor: Actor, taskId: string, commentId: string): Promise<IssueDetails> {
  const { home } = await writableTask(actor, taskId)
  const thread = await requireUnsentComment(taskId, commentId)
  try {
    await markCommentSent(taskId, thread, await sendComment(home, thread.body, thread.review.issueCommentAudience))
  } catch (error) {
    const sendError = taskWriteError(error).message
    log.warn('task_comment_not_sent', { taskId, commentId, error: sendError })
    await markCommentFailed(taskId, thread, sendError)
  }
  emitChanged(taskId)
  return acceptedTaskDetails(actor, taskId)
}

export function deleteTaskComment(actor: Actor, taskId: string, commentId: string): Promise<IssueDetails> {
  return serializeTaskWrite(taskId, () => deleteTaskCommentNow(actor, taskId, commentId))
}

async function deleteTaskCommentNow(actor: Actor, taskId: string, commentId: string): Promise<IssueDetails> {
  await cachedTask(actor, taskId)
  await requireUnsentComment(taskId, commentId)
  if (await discardUnsentComment(taskId, commentId)) emitChanged(taskId)
  return acceptedTaskDetails(actor, taskId)
}

export async function listTaskAssignees(actor: Actor, target: ({ issueId: string } | { source: IssueSource }) & { query?: string }): Promise<IssueAssigneeCandidate[]> {
  try {
    if ('issueId' in target) {
      const { home } = await writableTask(actor, target.issueId)
      return await taskAdapters().provider(home.provider).assignees(home, target.query)
    }
    if (target.query && !supportsAssigneeSearch(target.source)) return []
    return await taskAdapters().source(target.source.kind).assignees(target.source, target.query)
  } catch (error) {
    throw taskWriteError(error)
  }
}

export async function searchTasks(sources: readonly IssueSource[], query: string, involvement: TaskInvolvement = 'all'): Promise<IssueSummary[]> {
  const text = query.trim()
  if (!text && involvement === 'all') return []
  const stored = await loadTaskSources(sources.map(issueSourceKey))
  const found = new Map<string, { sourceKey: string; columnId: string | null }>()
  let firstError: Error | null = null
  let answered = false
  for (const source of sources) {
    const sourceKey = issueSourceKey(source)
    try {
      for (const task of await taskAdapters().source(source.kind).search(source, text, involvement)) {
        const taskId = issueKey(task.ref)
        await storeProviderTask(task)
        const held = stored.get(sourceKey)
        if (!found.has(taskId)) found.set(taskId, { sourceKey, columnId: (held ? stateColumnOf(held, task) : null) ?? null })
      }
      answered = true
    } catch (error) {
      log.warn('task_search_failed', { sourceKey, error: error instanceof Error ? error.message : String(error) })
      firstError ??= taskWriteError(error)
    }
  }
  if (!answered && firstError) throw firstError
  return (await loadTaskSummaries([...found.keys()])).map((task) => {
    const place = found.get(task.id)
    return task.placements.length || !place ? task : { ...task, placements: [place] }
  })
}
