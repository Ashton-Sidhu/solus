import { visibleQuestions } from './question-submissions'
import type { AgentId, Attachment, Message, NormalizedEvent, PromptImageRef, PermissionRequest, PermissionOption, QuestionRequest, RequestExpiry, RuntimeSessionInfo, TodoItem, SessionProgress, Session, SessionMeta, DiffComment, PlanComment } from '@solus/contracts/types'
import { solusAgentToolName } from '@solus/contracts/agent-tools'
import { formatReviewComment } from '@solus/contracts/review-comment'
import { attributionLabel } from '@solus/contracts/user'
import { draftWithUnsentRemarks } from '@solus/contracts/question-answer'
import { storedAttachmentImageMime, videoMimeType } from '@solus/contracts/media-types'
import type { WireSessionLoadMessage } from '@solus/contracts/session-history'
import { z } from 'zod'
import { pendingHandoffProvider } from '../../components/conversation/lib/pending-handoff'
import { hostPathBaseName, isAbsoluteHostPath, UPLOAD_NAME_PREFIX } from '@solus/contracts/host-path'
import { readAnnotationPrompt } from '../../components/browser/lib/annotation-prompt'

let msgCounter = 0
export const nextMsgId = () => `msg-${++msgCounter}`

export const AGENT_INTERRUPT_NOTICE = '[Request interrupted by user]'

export { isAgentNotice, isNoReplyNotice } from '@solus/client-core/conversation-notices'

export function subagentFields(
  row: Pick<WireSessionLoadMessage, 'role' | 'toolName' | 'isSubagent' | 'subagentType'>,
): Pick<Message, 'subMessages' | 'subagentType'> | undefined {
  if (row.role !== 'tool') return undefined
  if (row.isSubagent) return { subMessages: [], subagentType: row.subagentType }
  if (row.toolName === 'mcp__solus__codex_subagent') return { subMessages: [], subagentType: 'codex' }
  const baseToolName = row.toolName?.slice(row.toolName.lastIndexOf('.') + 1)
  if (baseToolName === 'claude_subagent' || row.toolName === 'Task' || row.toolName === 'Agent') {
    return { subMessages: [], subagentType: 'claude' }
  }
  return undefined
}

const SOLUS_TOOL_LABELS = new Map([
  ['list_works', 'List works'],
  ['find_works', 'Find works'],
  ['read_work', 'Read work'],
  ['create_work', 'Create work'],
  ['update_work', 'Update work'],
  ['render_artifact', 'Render artifact'],
  ['save_app', 'Save app'],
  ['deploy_app', 'Deploy app'],
  ['publish_app', 'Publish app'],
  ['unpublish_app', 'Unpublish app'],
  ['export_app', 'Export app'],
  ['preview_app', 'Preview app'],
  ['checkout_app', 'Check out app'],
  ['list_apps', 'List apps'],
  ['inspect_app', 'Inspect app'],
  ['retry_app_run', 'Retry app run'],
  ['set_app_signal_action', 'Set app signal action'],
  ['delegate_task', 'Delegate task'],
  ['task_status', 'Check task status'],
  ['task_cancel', 'Cancel task'],
  ['solus_session_start', 'Start sessions'],
  ['solus_session_send', 'Send to session'],
  ['codex_subagent', 'Codex subagent'],
])

export function prettyToolName(name: string): string {
  const key = solusAgentToolName(name)
  return key ? (SOLUS_TOOL_LABELS.get(key) ?? key) : name
}

export function findLastUserIndex(messages: Message[]): number {
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i].role === 'user') return i
  }
  return -1
}

const RUNNING_TOOL_SCAN_DEPTH = 250

export function computeCurrentActivity(session: Session): string {
  if (session.permissionQueue[0] && !session.permissionQueue[0].expired) return `Waiting for permission: ${session.permissionQueue[0].toolTitle}`
  const question = visibleQuestions(session)[0]
  if (question && !question.expired) return 'Waiting for your input...'
  if (session.isStreamingText) return 'Writing...'
  const scanFloor = Math.max(0, session.messages.length - RUNNING_TOOL_SCAN_DEPTH)
  for (let i = session.messages.length - 1; i >= scanFloor; i--) {
    const message = session.messages[i]
    if (message.role === 'tool' && message.toolStatus === 'running' && message.toolName) {
      return `Running ${prettyToolName(message.toolName)}...`
    }
  }
  if (session.currentActivity) return session.currentActivity
  if (session.status === 'connecting') return session.agentSessionId ? 'Resuming...' : 'Starting session...'
  if (session.status === 'running') return 'Thinking...'
  if (session.status === 'dead') return 'Session ended'
  return ''
}

export function normalizeTodoStatus(status: string | undefined): TodoItem['status'] {
  if (status === undefined) return 'pending'
  const normalized = status.trim().replace(/[\s-]/g, '_').toLowerCase()
  if (normalized === 'completed' || normalized === 'pending') return normalized
  if (normalized === 'in_progress' || normalized === 'inprogress') return 'in_progress'
  if (normalized === 'complete' || normalized === 'done' || normalized === 'success') return 'completed'
  if (normalized === 'running' || normalized === 'active' || normalized === 'current') return 'in_progress'
  return 'pending'
}

export function toPermissionRequest(event: Extract<NormalizedEvent, { type: 'permission_request' }>): PermissionRequest {
  const request: PermissionRequest = {
    questionId: event.questionId,
    toolTitle: event.toolName,
    toolDescription: event.toolDescription,
    toolInput: event.toolInput,
    options: event.options.map((o: PermissionOption) => ({
      optionId: o.id,
      kind: o.kind,
      label: o.label,
    })),
  }
  if (event.turnAuthor) request.turnAuthor = event.turnAuthor
  if (event.supportsFeedback) request.supportsFeedback = true
  if (event.subagent) request.subagent = event.subagent
  return request
}

export function toQuestionRequest(event: Extract<NormalizedEvent, { type: 'question_request' }>): QuestionRequest {
  const request: QuestionRequest = {
    questionId: event.questionId,
    questions: event.questions,
  }
  if (event.kind) request.kind = event.kind
  if (event.hostLink) request.hostLink = event.hostLink
  if (event.hostProviders) request.hostProviders = event.hostProviders
  if (event.cloudMachine) request.cloudMachine = event.cloudMachine
  if (event.continueHost) request.continueHost = event.continueHost
  if (event.productFeedback) request.productFeedback = event.productFeedback
  if (event.responseMode) request.responseMode = event.responseMode
  if (event.turnAuthor) request.turnAuthor = event.turnAuthor
  return request
}

export function expireRequest(session: Session, questionId: string, expiry: RequestExpiry): void {
  const permission = session.permissionQueue.find((request) => request.questionId === questionId)
  if (permission) permission.expired = expiry
  const question = session.questionQueue.find((request) => request.questionId === questionId)
  if (question && (expiry === 'closed' || question.responseMode !== 'message')) question.expired = expiry
}

export function dropExpiredRequests(session: Session): void {
  for (let index = session.permissionQueue.length - 1; index >= 0; index--) {
    if (session.permissionQueue[index].expired) session.permissionQueue.splice(index, 1)
  }
  for (let index = 0; index < session.questionQueue.length;) {
    const request = session.questionQueue[index]
    if (!request.expired) { index++; continue }
    recoverQuestionRemarks(session, request)
    session.questionQueue.splice(index, 1)
  }
}

export function dropBlockingQuestions(session: Session): void {
  for (let index = 0; index < session.questionQueue.length;) {
    const request = session.questionQueue[index]
    if (request.responseMode === 'message') { index++; continue }
    recoverQuestionRemarks(session, request)
    session.questionQueue.splice(index, 1)
  }
}

export function recoverQuestionRemarks(session: Session, request: QuestionRequest): void {
  if (!request.remarks) return
  const text = draftWithUnsentRemarks(session.prompt.text, Object.values(request.remarks))
  if (text !== session.prompt.text) session.prompt.text = text
  delete request.remarks
}

export function hasAnswerableRequest(session: Session): boolean {
  return session.permissionQueue.some((request) => !request.expired)
    || visibleQuestions(session).some((request) => !request.expired)
}

export function progressFromTodos(todos: TodoItem[]): SessionProgress {
  const currentStep = todos.filter((t) => t.status === 'completed').length
  return { todos, currentStep, totalSteps: todos.length }
}

const rawTodoSchema = z.object({
  content: z.string().optional(),
  step: z.string().optional(),
  text: z.string().optional(),
  description: z.string().optional(),
  title: z.string().optional(),
  status: z.string().optional(),
})

const todoToolInputSchema = z.object({
  todos: z.array(rawTodoSchema).optional(),
  plan: z.array(rawTodoSchema).optional(),
})

type RawTodo = z.infer<typeof rawTodoSchema>
type TodoToolInput = z.infer<typeof todoToolInputSchema>

function todoContent(value: RawTodo): string {
  return (value.content || value.step || value.text || value.description || value.title || '').trim()
}

function todosFromList(items: RawTodo[] | undefined): TodoItem[] | null {
  if (!items) return null
  const todos: TodoItem[] = items
    .map((todo) => ({
      content: todoContent(todo),
      status: normalizeTodoStatus(todo.status),
    }))
    .filter((todo) => todo.content)

  return todos.length > 0 ? todos : null
}

function parseTodoToolInput(input: string): TodoToolInput | null {
  const decoded = JSON.parse(input)
  const direct = todoToolInputSchema.safeParse(decoded)
  if (direct.success) return direct.data
  const encoded = z.string().safeParse(decoded)
  if (!encoded.success) return null
  const trimmed = encoded.data.trim()
  if (!trimmed.startsWith('{')) return null
  const nested = todoToolInputSchema.safeParse(JSON.parse(trimmed))
  return nested.success ? nested.data : null
}

export function progressTodosFromTool(toolName: string | undefined, toolInput: string | undefined): TodoItem[] | null {
  if (!toolName || !toolInput) return null

  const normalizedToolName = toolName.trim().toLowerCase()
  const isTodoWrite = normalizedToolName === 'todowrite'
  const isCodexPlanUpdate = normalizedToolName === 'update_plan' || normalizedToolName.endsWith('.update_plan')
  if (!isTodoWrite && !isCodexPlanUpdate) return null

  const input = parseTodoToolInput(toolInput)
  if (!input) return null

  if (isTodoWrite) return todosFromList(input.todos)
  return todosFromList(input.plan ?? input.todos)
}

export function progressFromMessages(messages: Message[]): SessionProgress | null {
  for (let i = messages.length - 1; i >= 0; i--) {
    const msg = messages[i]
    try {
      const todos = progressTodosFromTool(msg.toolName, msg.toolInput)
      if (todos) return progressFromTodos(todos)
    } catch {  }
  }
  return null
}

export function removeAssistantPlanDuplicate(messages: Message[], planContent: string): void {
  const planText = planContent.trim()
  if (!planText) return

  const lastUserIdx = findLastUserIndex(messages)
  for (let i = messages.length - 1; i > lastUserIdx; i--) {
    const message = messages[i]
    if (message.role !== 'assistant' || message.toolName) continue

    const trimmedContent = message.content.trim()
    if (trimmedContent === planText) {
      messages.splice(i, 1)
      return
    }

    const contentWithoutTrailingWhitespace = message.content.trimEnd()
    if (!contentWithoutTrailingWhitespace.endsWith(planText)) continue

    const remaining = contentWithoutTrailingWhitespace.slice(0, -planText.length).trimEnd()
    if (remaining) {
      message.content = remaining
    } else {
      messages.splice(i, 1)
    }
    return
  }
}

export function formatInlineComments(comments: PlanComment[]): string {
  return comments
    .filter((c) => !c.resolvedAt)
    .map((c) => {
      const anchor = c.pin
        ? `At ${Math.round(c.pin.x * 100)}% across, ${Math.round(c.pin.y * 100)}% down the render ("${c.selectedText}")`
        : `On "${c.selectedText}"`
      const head = `- ${anchor}${c.author?.kind === 'user' ? ` — ${c.author.user.displayName}` : ''}: ${c.comment}`
      const replies = (c.replies ?? []).map(
        (r) => `  - ${r.author ? attributionLabel(r.author) : 'User'}: ${r.text}`,
      )
      return [head, ...replies].join('\n')
    })
    .join('\n')
}

function normalizeDiffSelectedCode(code: string): string {
  return code
    .replace(/\r\n/g, '\n')
    .replace(/\n+/g, (newlines, offset, source) => {
      if (offset + newlines.length === source.length) return ''
      return '\n'.repeat(Math.ceil(newlines.length / 2))
    })
}

export function formatDiffInlineComments(comments: DiffComment[]): string {
  return comments
    .map((c) => {
      const range = c.startLine === c.endLine ? `${c.startLine}` : `${c.startLine}-${c.endLine}`
      const selectedCode = normalizeDiffSelectedCode(c.selectedCode)
      const extension = /\.([^./\\]+)$/.exec(c.filePath)?.[1]
      return formatReviewComment({
        sectionId: 'changes',
        sectionTitle: 'Changes',
        filePath: c.filePath,
        startIndex: c.startLine,
        endIndex: c.endLine,
        rangeLabel: range,
        text: c.comment,
        diff: selectedCode,
        fenceLanguage: extension ?? 'text',
      })
    })
    .join('\n')
}

export function applyRuntimeConfig(session: Session, info: RuntimeSessionInfo): void {
  if (info.modelConfig && !pendingHandoffProvider(session)) {
    session.run.modelConfig.modelId = info.modelConfig.modelId
    session.run.modelConfig.reasoningEffort = info.modelConfig.reasoningEffort
    session.run.modelConfig.contextWindow = info.modelConfig.contextWindow
    session.run.modelConfig.fastMode = info.modelConfig.fastMode
  }
  if (info.permissionMode) session.run.permissionMode = info.permissionMode
}

export function parentSessionIdOf(meta: Pick<SessionMeta, 'delegation' | 'startedBy'>): string | undefined {
  if (meta.delegation) return meta.delegation.parentSessionId
  return meta.startedBy?.kind === 'session' ? meta.startedBy.sessionId : undefined
}

export function followThreadProvider(session: Pick<Session, 'run' | 'threadProvider'>, provider: AgentId): boolean {
  const hasOpenPick = !!pendingHandoffProvider(session)
  session.threadProvider = provider
  if (hasOpenPick || session.run.provider === provider) return false
  session.run.provider = provider
  return true
}

export function imageRefAttachments(refs: PromptImageRef[] | undefined): Message['attachments'] {
  if (!refs?.length) return undefined
  return refs.map((ref, index) => ({
    id: `image-ref-${index}-${ref.hostPath}`,
    name: ref.name ?? '',
    path: ref.hostPath,
    hostPath: ref.hostPath,
    mimeType: ref.mimeType,
    width: ref.width,
    height: ref.height,
    type: 'image' as const,
  }))
}

export function inlineImageAttachments(images: ReadonlyArray<{ mimeType: string; dataUrl: string }>): Attachment[] {
  return images.map((image, index) => ({
    id: `inline-image-${index}`,
    name: `Image ${index + 1}`,
    path: '',
    dataUrl: image.dataUrl,
    mimeType: image.mimeType,
    type: 'image',
  }))
}

const ATTACHED_FILE_LINE = /^\[Attached file: (.+)\]$/
const ANNOTATION_LINE = /^\[Browser annotation: (.+)\]$/
const ANNOTATION_CAPTURE_LINE = /^Annotated capture: (.+)$/
const ANNOTATION_MARK_LINE = /^\d+\. /

export function attachedFile(path: string, index: number, serverId: string | undefined): Attachment {
  const name = (hostPathBaseName(path) || path).replace(UPLOAD_NAME_PREFIX, '')
  const imageMime = storedAttachmentImageMime(path)
  if (imageMime) {
    return { id: `history-file-${index}-${path}`, type: 'image', name, path, hostPath: path, mimeType: imageMime, hostServerId: serverId }
  }
  const attachment: Attachment = { id: `history-file-${index}-${path}`, type: 'file', name, path }
  if (isAbsoluteHostPath(path)) {
    attachment.hostPath = path
    if (serverId) attachment.hostServerId = serverId
  }
  const mimeType = videoMimeType({ name })
  if (mimeType) attachment.mimeType = mimeType
  return attachment
}

function attachedAnnotation(
  lines: string[],
  start: number,
  index: number,
  serverId: string | undefined,
): { attachment: Attachment; end: number } | null {
  const name = ANNOTATION_LINE.exec(lines[start])?.[1]
  if (!name) return null
  let line = start + 1
  const capture = ANNOTATION_CAPTURE_LINE.exec(lines[line] ?? '')?.[1]
  if (capture) line++
  let end = line + 3
  while (end < lines.length && ANNOTATION_MARK_LINE.test(lines[end])) end++
  const contextLines = lines.slice(line, end)
  const read = readAnnotationPrompt(contextLines)
  if (!read) return null
  const attachment: Attachment = {
    id: `history-annotation-${index}`,
    type: 'design-selection',
    name,
    path: capture ?? read.pageURL,
    designData: {
      screenshot: '',
      pageURL: read.pageURL,
      viewport: read.viewport,
      browserMarks: read.marks,
      browserAppearance: read.appearance,
      annotationContext: contextLines.join('\n'),
    },
  }
  if (capture && isAbsoluteHostPath(capture)) {
    attachment.hostPath = capture
    attachment.mimeType = 'image/png'
    if (serverId) attachment.hostServerId = serverId
  }
  return { attachment, end }
}

export function splitSentAttachments(
  content: string,
  serverId: string | undefined,
) {
  const lines = content.split('\n')
  const attachments: Attachment[] = []
  let line = 0
  while (line < lines.length) {
    const path = ATTACHED_FILE_LINE.exec(lines[line])?.[1]
    if (path) {
      attachments.push(attachedFile(path, attachments.length, serverId))
      line++
      continue
    }
    const annotation = attachedAnnotation(lines, line, attachments.length, serverId)
    if (!annotation) break
    attachments.push(annotation.attachment)
    line = annotation.end
  }
  const isComposed = attachments.length > 0 && (line === lines.length || lines[line] === '')
  if (!isComposed) return { text: content, attachments: [] }
  return { text: lines.slice(line).join('\n').replace(/^\n+/, ''), attachments }
}
