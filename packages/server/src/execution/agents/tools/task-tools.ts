import { taskSessions, issuesOfSession } from '../../../data/tasks/task-sessions'
import { z } from 'zod'
import { createLogger } from '../../../logger'
import type { AgentTool } from './agent-tool'
import { toolAgentAttribution } from './agent-attribution'
import { commentOnTask, createTask, getTask, moveTask, namedTaskStatus } from '../../../data/tasks/task'
import { listTasks } from '../../../data/tasks/task-store'
import { loadTaskSources, taskSourceLabel } from '../../../data/tasks/task-source-store'
import { applyOpToForeignTask, foreignTaskFor } from '../../../data/tasks/foreign-tasks'
import { formatTaskEpic, formatTaskLink } from '../../../data/tasks/task-context'
import { recordOutboxOp, WAITING_WRITE_NOTE } from '../../../sync/outbox/outbox-store'
import { sessionSettings } from '../../sessions/session-settings'
import { actorFor, type Actor } from '../../../admission/actor'
import { requireToolPrincipal } from '../../../admission/workspace-tool-authority'
import { hostUserKey } from '../../../host/host-user'
import { captureActingScope } from '../../../connection-credentials/acting-scope'
import type { TaskCommentOpPayload, TaskSetStatusOpPayload } from '@solus/contracts/outbox-types'
import { inferIssueSourceKey, issueSourceKey, type IssueSource, type IssueSourceHints } from '@solus/contracts/task-sources'
import { resolvePrimaryRepoRef } from '../../../git/git-helpers'
import { resolveHomePath } from '../../../platform/paths'
import {
  ISSUE_COMMENT_AUDIENCES,
  type IssueSessionLink,
  type Issue as TaskRecord,
  type IssueLink as TaskLinkRecord,
  type IssueSummary,
} from '@solus/contracts/task-types'
import type { AgentId } from '@solus/contracts/types'
import { attributionLabel } from '@solus/contracts/user'
import { mentionsAsText } from '@solus/contracts/mentions'

const log = createLogger('main', 'task-tools.ts')


const CATEGORY_VALUES = ['open', 'active', 'done'] as const
const LIST_STATUS_VALUES = [...CATEGORY_VALUES, 'all'] as const
const PRIORITY_VALUES = ['urgent', 'high', 'medium', 'low'] as const
const LIST_LIMIT = 100


const TASK_KEY_DESC = 'The issue key (github:..., jira:... or linear:...), from the issue context or list_issues.'

const readTaskFields = {
  issue_id: z.string().describe(TASK_KEY_DESC),
}

const updateStatusFields = {
  issue_id: z.string().describe(TASK_KEY_DESC),
  status: z
    .string()
    .describe(`A status category (${CATEGORY_VALUES.join(', ')}), or the exact name of a column that read_issue shows.`),
}

const listTasksFields = {
  status: z
    .enum(LIST_STATUS_VALUES)
    .optional()
    .describe("Filter by status category. Defaults to 'all'."),
  source: z.string().optional().describe('Only this issue source, by source key.'),
}

const createTaskFields = {
  title: z.string().describe('Issue title.'),
  body: z.string().optional().describe('Issue body/description in markdown.'),
  priority: z.enum(PRIORITY_VALUES).optional().describe('Optional priority.'),
  labels: z.array(z.string()).optional().describe('Optional labels.'),
  due_date: z.string().optional().describe('Optional ISO due date, usually YYYY-MM-DD.'),
  column: z.string().optional().describe('Optional column to start in.'),
  source: z.string().optional().describe('Issue source key from list_issues. Without it, the issue goes to the source of the issue this session works on, else to the GitHub repository of this checkout, else to the only source; with several sources and no such match, name one.'),
}

const commentTaskFields = {
  issue_id: z.string().describe(TASK_KEY_DESC),
  audience: z.enum(ISSUE_COMMENT_AUDIENCES).optional().describe(
    'Required on Jira Service Management requests. Use internal for Internal note or public for Reply to customer. Ask the user which audience to use if they did not say. Omit on other issues.',
  ),
  body: z
    .string()
    .describe(
      'Short markdown comment for a teammate: a one-line summary, then bullets for decisions and next steps. Omit logs, tool output, and long reasoning. Put file paths in backticks and use pull request URLs.',
    ),
}

const listTasksInputSchema = z.object(listTasksFields)
const readTaskInputSchema = z.object(readTaskFields)
const updateStatusInputSchema = z.object(updateStatusFields)
const createTaskInputSchema = z.object(createTaskFields)
const commentTaskInputSchema = z.object(commentTaskFields)


const READ_TASK_DESC =
  'Read a GitHub, Jira or Linear issue by its issue key: description, state, columns, epic, comments, linked items, and linked session IDs. Use solus_session_read for a session.'
const UPDATE_DESC =
  'Move an issue to a status category (open, active, done) or to a named column. This writes to GitHub, Jira or Linear.'
const LIST_TASKS_DESC =
  'List the GitHub, Jira and Linear issues of your issue sources, with their issue keys and status category.'
const CREATE_TASK_DESC =
  'Create a real issue on GitHub, Jira or Linear, in one of your issue sources. Other people see it at once.'
const COMMENT_TASK_DESC =
  'Post a comment on an issue on GitHub, Jira or Linear, for durable findings, status, or handoff notes.'

export interface TaskToolCtx {
  sessionId?: string
  agentProvider?: AgentId
  cwd?: string
}

interface TaskToolDeps {
  ctx: TaskToolCtx
  onTaskCreated?: (task: { taskId: string; title: string; url: string | null }) => void
}

export interface TaskToolResult {
  ok: boolean
  text: string
}

interface TaskToolArgs {
  body?: unknown
  column?: unknown
  due_date?: unknown
  labels?: unknown
  priority?: unknown
  source?: unknown
  status?: unknown
  issue_id?: unknown
  title?: unknown
}

function taskLine(task: IssueSummary): string {
  const meta = [task.priority ?? 'no priority', task.assignee ?? 'unassigned'].join(', ')
  return `${task.id}  [${task.category}]  ${task.reference ? `${task.reference}  ` : ''}${task.title}  (${meta})`
}

interface TaskToolCall {
  args: TaskToolArgs
  deps: TaskToolDeps
  personKey: string
  actor: Actor
}


const NO_TASK_SOURCE = 'You have no issue source. A person adds a GitHub, Jira or Linear issue source on the Issues page of Solus.'

async function listTasksTool({ args, deps, actor }: TaskToolCall): Promise<TaskToolResult> {
  const input = listTasksInputSchema.parse(args)
  const status = input.status ?? 'all'
  const sources = sessionSettings(deps.ctx.sessionId)?.preferences?.issueSources
  if (sources && !sources.length) return { ok: true, text: NO_TASK_SOURCE }
  const sourceKeys = new Set(input.source ? [input.source.trim()] : sources?.map(issueSourceKey) ?? [])
  let tasks = await listTasks(actor)
  if (sourceKeys.size) tasks = tasks.filter((task) => task.placements.some((placement) => sourceKeys.has(placement.sourceKey)))
  if (status !== 'all') tasks = tasks.filter((task) => task.category === status)
  const lines = tasks.slice(0, LIST_LIMIT).map(taskLine)
  const suffix = tasks.length > LIST_LIMIT ? `\n\nNote: ${tasks.length - LIST_LIMIT} more issues matched. Narrow the list with status.` : ''
  const header = sources?.length ? `Issue sources: ${sources.map(issueSourceKey).join(', ')}\n\n` : ''
  return { ok: true, text: `${header}${lines.length ? `Issues:\n${lines.join('\n')}${suffix}` : 'No issues matched.'}` }
}

async function readTaskTool({ args, deps, actor }: TaskToolCall): Promise<TaskToolResult> {
  const input = readTaskInputSchema.parse(args)
  const id = input.issue_id.trim()
  if (!id) return { ok: false, text: 'read_issue requires an issue_id.' }
  const foreign = foreignTaskFor(deps.ctx.sessionId, id)
  const details = foreign ? foreign.details : await getTask(actor, id)
  return {
    ok: true,
    text: (details.commentAudiences ? 'Jira Service Management: choose internal or public when posting a comment.\n\n' : '') + formatTaskForAgent(details.task, await columnNamesOf(details.task), details.comments.map((comment) => ({
      author: comment.author ? attributionLabel(comment.author) : comment.externalAuthor ?? 'unknown',
      body: mentionsAsText(comment.body),
      unsent: comment.unsent === true,
      internal: comment.audience === 'internal',
    })), details.links, foreign?.sessions ?? (await taskSessions(actor, id))[id] ?? [], details.fromCache === true),
  }
}

async function updateTaskStatusTool({ args, deps, actor }: TaskToolCall): Promise<TaskToolResult> {
  const input = updateStatusInputSchema.parse(args)
  const id = input.issue_id.trim()
  if (!id) return { ok: false, text: 'update_issue_status requires an issue_id.' }
  const status = input.status.trim()
  if (!status) return { ok: false, text: 'update_issue_status requires a status.' }
  const foreign = foreignTaskFor(deps.ctx.sessionId, id)
  const named = foreign ? null : await namedTaskStatus(actor, id, status)
  if (!named) {
    const payload: TaskSetStatusOpPayload = { status, actor: await toolAgentAttribution(deps.ctx) }
    const op = await recordOutboxOp(actor, { domain: 'tasks', resourceId: id, name: 'set-status', payload, sessionId: deps.ctx.sessionId })
    applyOpToForeignTask(deps.ctx.sessionId, op)
    return { ok: true, text: `The move of issue ${id} to "${status}" is not made yet. ${WAITING_WRITE_NOTE}` }
  }
  const moved = await moveTask(actor, id, named.target)
  return { ok: true, text: `Issue ${moved.reference ?? moved.id} is now ${moved.state.name} (${moved.category}) on ${providerName(moved)}.` }
}

async function createTaskTool({ args, deps, personKey, actor }: TaskToolCall): Promise<TaskToolResult> {
  const parsed = createTaskInputSchema.parse(args)
  const title = parsed.title.trim()
  if (!title) return { ok: false, text: 'create_issue requires a non-empty title.' }
  const sources = sessionSettings(deps.ctx.sessionId)?.preferences?.issueSources ?? []
  if (!sources.length) return { ok: false, text: NO_TASK_SOURCE }
  const chosen = await newTaskSource(parsed.source?.trim(), sources, deps.ctx, actor)
  if ('refusal' in chosen) return { ok: false, text: chosen.refusal }
  const { source } = chosen
  const labels = parsed.labels?.map((label) => label.trim()).filter(Boolean)
  const columnName = parsed.column?.trim().toLowerCase()
  let columnId: string | undefined
  if (columnName) {
    const stored = (await loadTaskSources([issueSourceKey(source)])).get(issueSourceKey(source))
    columnId = stored?.columns.find((column) => column.name.toLowerCase() === columnName)?.id
    if (!columnId) return { ok: false, text: `The issue source ${issueSourceKey(source)} has no column "${parsed.column}".${stored ? ` Its columns: ${stored.columns.map((column) => column.name).join(', ')}.` : ''}` }
  }
  const task = await createTask({
    source,
    title,
    body: parsed.body ?? '',
    priority: parsed.priority,
    labels,
    dueDate: parsed.due_date?.trim() || undefined,
    columnId,
  }, personKey)
  deps.onTaskCreated?.({ taskId: task.id, title: task.title, url: task.url })
  return {
    ok: true,
    text: `Created on ${providerName(task)}.\n\n${formatTaskForAgent(task, await columnNamesOf(task))}`,
  }
}

async function newTaskSource(
  named: string | undefined,
  sources: readonly IssueSource[],
  ctx: TaskToolCtx,
  actor: Actor,
): Promise<{ source: IssueSource } | { refusal: string }> {
  const sourceKey = named || inferIssueSourceKey(sources.map(issueSourceKey), await newTaskHints(ctx, actor))
  const source = sources.find((candidate) => issueSourceKey(candidate) === sourceKey)
  if (source) return { source }
  return {
    refusal: named
      ? `"${named}" is not one of your issue sources: ${await sourceChoices(sources)}.`
      : `Name the issue source with "source": neither the issue of this session nor its repository is one of your sources. Your issue sources: ${await sourceChoices(sources)}.`,
  }
}

async function newTaskHints(ctx: TaskToolCtx, actor: Actor): Promise<IssueSourceHints> {
  const [linked, repository] = await Promise.all([
    ctx.sessionId ? issuesOfSession(actor, ctx.sessionId) : [],
    ctx.cwd ? resolvePrimaryRepoRef(ctx.cwd).catch(() => null) : null,
  ])
  return {
    taskSourceKeys: linked.length ? [...new Set(linked.flatMap(({ task }) => task.placements.map((placement) => placement.sourceKey)))] : undefined,
    repository: repository?.host.toLowerCase() === 'github.com' ? { owner: repository.owner, repo: repository.repo } : null,
  }
}

async function sourceChoices(sources: readonly IssueSource[]): Promise<string> {
  const stored = await loadTaskSources(sources.map(issueSourceKey))
  return sources
    .map((source) => `${issueSourceKey(source)} (${stored.get(issueSourceKey(source))?.label ?? taskSourceLabel(source)})`)
    .join(', ')
}

async function commentTaskTool({ args, deps, actor }: TaskToolCall): Promise<TaskToolResult> {
  const input = commentTaskInputSchema.parse(args)
  const id = input.issue_id.trim()
  if (!id) return { ok: false, text: 'comment_issue requires an issue_id.' }
  const body = input.body.trim()
  if (!body) return { ok: false, text: 'comment_issue requires a non-empty body.' }
  const author = await toolAgentAttribution(deps.ctx)
  const foreign = foreignTaskFor(deps.ctx.sessionId, id)
  if (foreign) {
    if (foreign.details.task.providerId === 'jira' && foreign.details.commentAudiences !== false && !input.audience) {
      return { ok: false, text: 'Choose Internal note or Reply to customer for this Jira request, or verify the project type on its host.' }
    }
    const payload: TaskCommentOpPayload = { body, author, originSessionId: deps.ctx.sessionId, audience: input.audience }
    const name = input.audience ? 'comment-with-audience' : 'comment'
    const op = await recordOutboxOp(actor, { domain: 'tasks', resourceId: id, name, payload, sessionId: deps.ctx.sessionId })
    applyOpToForeignTask(deps.ctx.sessionId, op)
    return { ok: true, text: `The comment on issue ${id} is not posted yet. ${WAITING_WRITE_NOTE}` }
  }
  const details = await commentOnTask(actor, id, { body, audience: input.audience, by: author, originSessionId: deps.ctx.sessionId })
  const unsent = details.comments.findLast((comment) => comment.unsent && comment.body === body)
  if (unsent) {
    return { ok: false, text: `${providerName(details.task)} did not take the comment (${unsent.sendError ?? 'unknown reason'}). Solus holds it as unsent on the issue; a person can send it again from the issue page.` }
  }
  return { ok: true, text: `Comment posted on ${details.task.reference ?? id} on ${providerName(details.task)}.` }
}

const TASK_TOOLS = new Map<string, (call: TaskToolCall) => Promise<TaskToolResult>>([
  ['list_issues', listTasksTool],
  ['read_issue', readTaskTool],
  ['update_issue_status', updateTaskStatusTool],
  ['create_issue', createTaskTool],
  ['comment_issue', commentTaskTool],
])

async function executeTaskTool(
  name: string,
  args: TaskToolArgs,
  deps: TaskToolDeps,
): Promise<TaskToolResult> {
  const tool = TASK_TOOLS.get(name)
  if (!tool) return { ok: false, text: `Unknown issue tool: ${name}` }
  try {
    return await tool({ args, deps, personKey: captureActingScope()?.personKey ?? hostUserKey(), actor: actorFor(requireToolPrincipal()) })
  } catch (err: unknown) {
    log.error('task_tool_failed', { tool: name, error: err instanceof Error ? err.message : String(err) })
    return { ok: false, text: `Issue tool error: ${err instanceof Error ? err.message : String(err)}` }
  }
}

function providerName(task: Pick<TaskRecord, 'providerId'>): string {
  return { github: 'GitHub', jira: 'Jira', linear: 'Linear' }[task.providerId]
}

async function columnNamesOf(task: Pick<TaskRecord, 'placements'>): Promise<string[]> {
  const sources = await loadTaskSources(task.placements.map((placement) => placement.sourceKey))
  return task.placements.flatMap((placement) => {
    const source = sources.get(placement.sourceKey)
    if (!source) return []
    const column = source.columns.find((candidate) => candidate.id === placement.columnId)
    return [`${source.label}: ${column?.name ?? 'no column'}`]
  })
}

function taskFactLines(task: TaskRecord, columns: string[]): string[] {
  const facts: Array<[string, string | undefined]> = [
    ['columns', columns.join('; ')],
    ['labels', task.labels.join(', ')],
    ['assignee', task.assignees?.map((person) => person.login).join(', ') || task.assignee],
    ['priority', task.priority],
    ['due', task.dueDate],
  ]
  return facts.flatMap(([name, value]) => value ? [`${name}: ${value}`] : [])
}

function formatTaskForAgent(
  task: TaskRecord,
  columns: string[] = [],
  comments: Array<{ author: string; body: string; unsent: boolean; internal: boolean }> = [],
  links: TaskLinkRecord[] = [],
  sessions: Pick<IssueSessionLink, 'sessionId' | 'sessionTitle' | 'role'>[] = [],
  fromCache = false,
): string {
  const lines = [
    `Issue ${task.id} — "${task.title}"`,
    `${providerName(task)} ${task.kind === 'draft' ? 'draft item' : task.reference ?? 'issue'}${task.url ? ` — ${task.url}` : ''}`,
    `status category: ${task.category}`,
    `state: ${task.state.name}`,
  ]
  if (fromCache) lines.push('(The provider did not answer. This is the last copy that Solus read.)')
  lines.push(...taskFactLines(task, columns))
  if (task.epic) lines.push(...formatTaskEpic(task.epic))
  if (links.length) lines.push('', 'Linked:', ...links.map((link) => `- ${formatTaskLink(link)}`))
  if (sessions.length) {
    lines.push('', 'Sessions (solus_session_read with session_id):')
    for (const session of sessions) lines.push(`- ${session.sessionId} [${session.role ?? 'working'}]${session.sessionTitle ? ` — ${JSON.stringify(session.sessionTitle)}` : ''}`)
  }
  lines.push('', task.body.trim() || '(no description)')
  if (comments.length) {
    lines.push('', 'Comments:')
    for (const comment of comments) lines.push(`- ${comment.author}${comment.internal ? ' (internal note)' : ''}${comment.unsent ? ' (not sent yet)' : ''}: ${comment.body.trim()}`)
  }
  return lines.join('\n')
}

function taskAgentTool(
  name: string,
  description: string,
  inputFields: AgentTool['inputFields'],
  requiresApproval: boolean,
): AgentTool {
  return {
    name,
    description,
    inputFields,
    requiresApproval,
    execute: async (args, context) => executeTaskTool(name, args, {
      ctx: { sessionId: context.sessionId(), agentProvider: context.provider, cwd: resolveHomePath(context.cwd) },
      onTaskCreated: (task) => context.emit({
        type: 'task_created',
        issueId: task.taskId,
        title: task.title,
        url: task.url,
      }),
    }),
  }
}

export const listTasksAgentTool = taskAgentTool('list_issues', LIST_TASKS_DESC, listTasksFields, false)
export const readTaskAgentTool = taskAgentTool('read_issue', READ_TASK_DESC, readTaskFields, false)
export const updateTaskStatusAgentTool = taskAgentTool('update_issue_status', UPDATE_DESC, updateStatusFields, true)
export const createTaskAgentTool = taskAgentTool('create_issue', CREATE_TASK_DESC, createTaskFields, true)
export const commentTaskAgentTool = taskAgentTool('comment_issue', COMMENT_TASK_DESC, commentTaskFields, true)
