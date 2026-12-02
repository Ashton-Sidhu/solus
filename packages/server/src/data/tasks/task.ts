import { serializeTaskWrite } from './task-writes'
import type { TaskInvolvement } from '@solus/contracts/task-data'
import { sql } from 'drizzle-orm'
import { parseIssueKey, issueKey, issueSourceKey, type IssueRef, type IssueSource, type IssueStatusCategory } from '@solus/contracts/task-sources'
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
import type { RecordScope } from '../../admission/principal'
import { createLogger } from '../../logger'
import { deleteActivityFor } from '../activity/activity'
import { deleteThreadsOf } from '../comments/comment-threads'
import { deleteEdgesOf } from '../links/resource-links'
import { removeNotificationsFor } from '../notifications/store'
import { LOCAL_ORGANIZATION_ID } from '../../host/machine-kind'
import { taskWriteError } from './providers/failures'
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
import { database, emitChanged, loadTask, loadTaskSummaries, taskHomeOf } from './task-store'

/**
 * The task itself, as GitHub or Jira owns it
 * (docs/plans/provider-owned-tasks.md §5). A read asks the provider and writes
 * the answer over the host's copy. A write goes to the provider first: on
 * success the copy takes the provider's answer and clients are told; on
 * failure the caller gets the error and the copy does not change. There is no
 * local write that waits for the provider, except a comment that was not sent.
 *
 * What Solus owns about a task (session links, links, snoozes) is in
 * `task-attachments.ts` and needs no copy of the task.
 */

const log = createLogger('main', 'task')

function refOf(taskId: string): IssueRef {
  const ref = parseIssueKey(taskId)
  if (!ref) throw new Error(`"${taskId}" is not a task of GitHub or Jira.`)
  return ref
}

/** Read one task from its provider with its comments, and write it over the host's copy. */
async function fetchTask(taskId: string): Promise<Issue> {
  const ref = refOf(taskId)
  return storeTaskDetails(await taskAdapters().provider(ref.provider).fetch(ref))
}

async function storeTaskDetails(answer: ProviderTaskDetails): Promise<Issue> {
  const task = await storeProviderTask(answer.task, { detail: true })
  await database().transaction((db) => storeProviderComments(db, task.id, answer.comments, answer.commentsTruncated))
  return task
}

/** The host's copy of a task; a task the host never read is read from its provider first. */
export async function cachedTask(taskId: string): Promise<Issue> {
  return await loadTask(taskId) ?? await fetchTask(taskId)
}

/** The copy and what the adapter needs to write to it. */
async function writableTask(taskId: string): Promise<{ task: Issue; home: TaskHome }> {
  const task = await cachedTask(taskId)
  const home = await taskHomeOf(taskId)
  if (!home) throw new Error(`Solus cannot write to task ${task.reference ?? taskId}: read it again.`)
  return { task, home }
}

/** The host's copy of a task with its comments and its attachments in `scope`, with the read time of `personKey`. */
export async function taskDetails(scope: RecordScope, taskId: string, personKey: string | null = null): Promise<IssueDetails> {
  const task = await loadTask(taskId, database(), personKey)
  if (!task) throw new Error(`Task ${taskId} not found.`)
  const home = task.providerId === 'jira' ? await taskHomeOf(taskId) : null
  return {
    task,
    ...(home?.provider === 'jira' && home.commentAudiences !== undefined && { commentAudiences: home.commentAudiences }),
    comments: await commentsForTask(taskId),
    ...await taskAttachments(scope, taskId),
  }
}

/**
 * Read one task from its provider, with its comments and its attachments on
 * this host. When the provider does not answer and the host has a copy, the
 * answer is that copy with `fromCache`. `personKey` is the person who reads:
 * they are told when the read shows that the task became theirs.
 */
export async function getTask(
  scope: RecordScope, taskId: string, personKey?: string,
  options?: { resolved?: ProviderTaskDetails; providerMetadata?: boolean }
): Promise<IssueDetails> {
  const before = await loadTask(taskId)
  try {
    const ref = refOf(taskId)
    const answer = options?.resolved ?? await taskAdapters().provider(ref.provider).fetch(ref, options)
    const task = await storeTaskDetails(answer)
    if (!before || before.updatedAt !== task.updatedAt || before.category !== task.category || before.state.name !== task.state.name || before.state.id !== task.state.id) emitChanged(taskId)
    if (personKey && before && task.assignee && task.assignee !== before.assignee) {
      const assignment = { taskId, title: task.title, provider: task.providerId, assignee: task.assignee, updatedAt: task.updatedAt }
      await notifyTaskAssignments([assignment], personKey).catch((error) => {
        log.warn('task_assignment_notify_failed', { taskId, error: error instanceof Error ? error.message : String(error) })
      })
    }
    const details = await taskDetails(scope, taskId, personKey ?? null)
    return {
      ...details,
      ...(answer.providerMetadata && { providerMetadata: answer.providerMetadata }),
      ...(answer.statusOptions && { statusOptions: answer.statusOptions }),
    }
  } catch (error) {
    if (!before) throw taskWriteError(error)
    log.warn('task_read_from_cache', { taskId, error: error instanceof Error ? error.message : String(error) })
    return { ...await taskDetails(scope, taskId, personKey ?? null), fromCache: true }
  }
}

/** What a dispatched prompt carries: the task as the host holds it, read on the
 * task's own host (docs/plans/dispatch-parity.md). The RPC layer attaches the
 * content of linked items (`attachLinkedContent`) before it ships. */
export async function taskSnapshot(scope: RecordScope, taskId: string): Promise<IssueSnapshot> {
  await cachedTask(taskId)
  return { details: await taskDetails(scope, taskId), sessions: (await taskSessions(scope, taskId))[taskId] ?? [] }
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

/** Refuse a body with a local asset that the provider cannot hold for this task: it could never be sent. */
function assertPublishable(home: TaskHome, body: string): void {
  const blocked = taskAdapters().provider(home.provider).unpublishableAssets(home, body)
  if (!blocked.length) return
  const where = home.provider === 'jira' ? 'Jira' : home.provider === 'linear' ? 'Linear' : home.kind === 'draft' ? 'A GitHub draft item' : 'GitHub'
  throw new Error(`${where} cannot hold .${blocked[0].extension} attachments. Remove the file, or add it on the provider.`)
}

/** The body to send: its local assets are uploaded to the provider first. */
async function publishedBody(home: TaskHome, body: string): Promise<string> {
  if (!assetReferencesIn(body).length) return body
  assertPublishable(home, body)
  const provider = taskAdapters().provider(home.provider)
  return provider.publishAssets(home, body)
}

/** Change a task's fields on the provider. A field the provider does not take for this task is refused. */
export function updateTask(taskId: string, patch: IssueUpdatePatch): Promise<Issue> {
  return serializeTaskWrite(taskId, () => updateTaskNow(taskId, patch))
}

async function updateTaskNow(taskId: string, patch: IssueUpdatePatch): Promise<Issue> {
  const { task, home } = await writableTask(taskId)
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

/** The host's copy as an adapter takes it, so a write answers it with the written fields. */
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

/** The first column of a source that has the category: where a move to a category puts a board item. */
function firstColumnOf(source: StoredTaskSource, category: IssueStatusCategory): string | null {
  return source.columns.find((column) => column.category === category)?.id ?? null
}

/**
 * Move a task to one column of one source that lists it, or to a status
 * category. For a category the host chooses: a GitHub issue is closed or
 * reopened, and each GitHub Project that lists the task gets its first column
 * of that category; a Jira issue makes a legal transition to a status of that
 * category, and fails loudly when there is none.
 */
export function moveTask(taskId: string, target: IssueMoveTarget): Promise<Issue> {
  return serializeTaskWrite(taskId, () => moveTaskNow(taskId, target))
}

async function moveTaskNow(taskId: string, target: IssueMoveTarget): Promise<Issue> {
  const { task, home } = await writableTask(taskId)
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
    // A move of several boards can stop part way: clients read what the copy holds now.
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

/** A status that a caller named in words, as the move it means. */
export interface NamedTaskStatus {
  target: IssueMoveTarget
  /** The status category the move gives the task. */
  category: IssueStatusCategory
}

/**
 * Read a status that a caller names in words: a status category (`open`,
 * `active`, `done`) or the name of a column of a source that lists the task.
 * This is what an agent and a dispatched session send. A name that is neither
 * is refused with the columns the task can take.
 */
export async function namedTaskStatus(taskId: string, status: string): Promise<NamedTaskStatus> {
  const wanted = status.trim().toLowerCase()
  const category = STATUS_CATEGORIES.find((candidate) => candidate === wanted)
  if (category) return { target: { category }, category }
  await cachedTask(taskId)
  const items = await sourceItemsOfTask(taskId)
  const sources = await loadTaskSources(items.map((item) => item.sourceKey))
  for (const item of items) {
    const column = sources.get(item.sourceKey)?.columns.find((candidate) => candidate.name.toLowerCase() === wanted)
    if (column) return { target: { sourceKey: item.sourceKey, columnId: column.id }, category: column.category }
  }
  const names = [...new Set(items.flatMap((item) => sources.get(item.sourceKey)?.columns.map((column) => column.name) ?? []))]
  throw new Error(`"${status}" is not a status of this task. Use open, active or done${names.length ? `, or a column: ${names.join(', ')}` : ''}.`)
}

/** Move a task to a status that a caller names in words (`namedTaskStatus`). */
export async function moveTaskToStatus(taskId: string, status: string): Promise<Issue> {
  return moveTask(taskId, (await namedTaskStatus(taskId, status)).target)
}

/**
 * Create a task on the provider, in one of the person's task sources. The
 * caller names the source; no project is needed. `personKey` is whose
 * connection reads the source when the host has not read it yet.
 */
export async function createTask(input: IssueCreateInput, personKey: string): Promise<Issue> {
  const title = input.title.trim()
  if (!title) throw new Error('Task title cannot be empty.')
  const { source } = input
  const sourceKey = issueSourceKey(source)
  // A board write needs what a read of the board gives (the Project's id, the board's project).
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

/**
 * Delete a draft item from its GitHub Project. An issue is closed or moved,
 * never deleted. The attachments of the draft go with it: nothing can name it
 * again.
 */
export async function deleteTask(taskId: string): Promise<boolean> {
  const { task, home } = await writableTask(taskId)
  if (task.kind !== 'draft') throw new Error(`${task.reference ?? 'This task'} is an issue. Close it or move it; Solus deletes only a draft item.`)
  try {
    await taskAdapters().provider(home.provider).remove(home)
  } catch (error) {
    throw taskWriteError(error)
  }
  await database().transaction(async (db) => {
    await db.run(sql`DELETE FROM ${issues} WHERE id = ${taskId}`)
    await db.run(sql`DELETE FROM ${issueSourceItems} WHERE issue_id = ${taskId}`)
    // None of these has a foreign key to the row: the task key is polymorphic.
    await deleteEdgesOf(db, 'issue', taskId)
    await deleteThreadsOf(db, taskThreads(taskId))
    await deleteActivityFor({ kind: 'issue', id: taskId }, db)
    // A notification about a task is the reader's own, in Local (`notifyTaskAssignments`).
    await removeNotificationsFor(db, LOCAL_ORGANIZATION_ID, { kind: 'issue', issueId: taskId })
    await db.run(sql`DELETE FROM ${personalResourceState} WHERE resource_kind = 'issue' AND resource_id = ${taskId}`)
  })
  emitChanged()
  return true
}

/** Mark a task read or not read for one person: their own row, so nobody else's read state changes. */
export async function markTaskRead(taskId: string, personKey: string, read: boolean): Promise<Issue> {
  await database().run(sql`
    INSERT INTO ${personalResourceState} (organization_id, resource_kind, resource_id, created_by, viewed_at)
    VALUES (${LOCAL_ORGANIZATION_ID}, 'issue', ${taskId}, ${personKey}, ${read ? Date.now() : null})
    ON CONFLICT (organization_id, resource_kind, resource_id, created_by) DO UPDATE SET viewed_at = excluded.viewed_at
  `)
  const task = await loadTask(taskId, database(), personKey)
  if (!task) throw new Error(`Task ${taskId} not found.`)
  emitChanged(taskId)
  return task
}

/** Send one comment to the provider. Throws when the provider does not take it. */
async function sendComment(home: TaskHome, body: string, audience?: IssueCommentAudience) {
  const provider = taskAdapters().provider(home.provider)
  // Jira checks the audience before any attachment can be published to the issue.
  if (home.provider === 'jira') return provider.comment(home, body, audience)
  if (audience !== undefined) throw new Error('This issue does not support comment audiences.')
  return provider.comment(home, await publishedBody(home, body))
}

/**
 * Post a comment to the provider. By default a rejected comment stays on this
 * host as `unsent` with the reason. A composer can keep the draft itself and
 * receive the error directly. Unsupported assets always return an error.
 */
export function commentOnTask(
  scope: RecordScope,
  taskId: string,
  input: NewTaskComment,
  { keepDraftOnFailure = false }: { keepDraftOnFailure?: boolean } = {},
): Promise<IssueDetails> {
  return serializeTaskWrite(taskId, () => commentOnTaskNow(scope, taskId, input, keepDraftOnFailure))
}

async function commentOnTaskNow(
  scope: RecordScope, taskId: string, input: NewTaskComment, keepDraftOnFailure: boolean,
): Promise<IssueDetails> {
  const body = input.body.trim()
  if (!body) throw new Error('Task comment cannot be empty.')
  const { home } = await writableTask(taskId)
  if (input.id && await hasComment(taskId, input.id)) return taskDetails(scope, taskId)
  assertPublishable(home, body)
  try {
    await storeSentComment(taskId, { ...input, body }, await sendComment(home, body, input.audience))
  } catch (error) {
    const failure = taskWriteError(error)
    log.warn('task_comment_not_sent', { taskId, error: failure.message })
    if (keepDraftOnFailure) throw failure
    await storeUnsentComment(taskId, { ...input, body }, failure.message)
  }
  emitChanged(taskId)
  return taskDetails(scope, taskId)
}

/** Send an unsent comment again. It stays unsent, with the new reason, when the provider refuses it again. */
export function retryTaskComment(scope: RecordScope, taskId: string, commentId: string): Promise<IssueDetails> {
  return serializeTaskWrite(taskId, () => retryTaskCommentNow(scope, taskId, commentId))
}

async function retryTaskCommentNow(scope: RecordScope, taskId: string, commentId: string): Promise<IssueDetails> {
  const { home } = await writableTask(taskId)
  const thread = await requireUnsentComment(taskId, commentId)
  try {
    await markCommentSent(taskId, thread, await sendComment(home, thread.body, thread.review.issueCommentAudience))
  } catch (error) {
    const sendError = taskWriteError(error).message
    log.warn('task_comment_not_sent', { taskId, commentId, error: sendError })
    await markCommentFailed(taskId, thread, sendError)
  }
  emitChanged(taskId)
  return taskDetails(scope, taskId)
}

/** Discard an unsent comment. A sent comment is deleted on the provider, not here. */
export function deleteTaskComment(scope: RecordScope, taskId: string, commentId: string): Promise<IssueDetails> {
  return serializeTaskWrite(taskId, () => deleteTaskCommentNow(scope, taskId, commentId))
}

async function deleteTaskCommentNow(scope: RecordScope, taskId: string, commentId: string): Promise<IssueDetails> {
  await requireUnsentComment(taskId, commentId)
  if (await discardUnsentComment(taskId, commentId)) emitChanged(taskId)
  return taskDetails(scope, taskId)
}

/** The people the provider permits to be assigned: for one task, or for a new task in one source. */
export async function listTaskAssignees(target: { issueId: string } | { source: IssueSource }): Promise<IssueAssigneeCandidate[]> {
  try {
    if ('issueId' in target) {
      const { home } = await writableTask(target.issueId)
      return await taskAdapters().provider(home.provider).assignees(home)
    }
    return await taskAdapters().source(target.source.kind).assignees(target.source)
  } catch (error) {
    throw taskWriteError(error)
  }
}

/**
 * Ask the provider for the tasks of these sources that match `query`:
 * the only way to reach a task that a truncated source did not list. Each
 * found task gets a copy on this host, so a link or a session can name it. A
 * source that fails is left out; when each source fails the first error is
 * thrown.
 */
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
  // A task past the cap of a source has no placement on this host: it is named in the source that found it.
  return (await loadTaskSummaries([...found.keys()])).map((task) => {
    const place = found.get(task.id)
    return task.placements.length || !place ? task : { ...task, placements: [place] }
  })
}
