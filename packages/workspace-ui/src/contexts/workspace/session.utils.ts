import type { AgentId, Attachment, Message, NormalizedEvent, PromptImageRef, PermissionRequest, PermissionOption, QuestionRequest, RequestExpiry, RuntimeSessionInfo, TodoItem, SessionProgress, Session, SessionMeta, DiffComment, PlanComment } from '@solus/contracts/types'
import { solusAgentToolName } from '@solus/contracts/agent-tools'
import { formatReviewComment } from '@solus/contracts/review-comment'
import { attributionLabel } from '@solus/contracts/user'
import { draftWithUnsentRemarks } from '@solus/contracts/question-answer'
import { AUTO_MODEL_ID } from '@solus/contracts/model-routing'
import { storedAttachmentImageMime, videoMimeType } from '@solus/contracts/media-types'
import { z } from 'zod'
import { pendingHandoffProvider } from '../../components/conversation/lib/pending-handoff'
import { hostPathBaseName, isAbsoluteHostPath, UPLOAD_NAME_PREFIX } from '@solus/contracts/host-path'
import { readAnnotationPrompt } from '../../components/browser/lib/annotation-prompt'

let msgCounter = 0
export const nextMsgId = () => `msg-${++msgCounter}`

export const AGENT_INTERRUPT_NOTICE = '[Request interrupted by user]'

const AGENT_NOTICE_RE = /^\s*\[(request interrupted|request cancelled|request canceled)[^\]]*\]\s*$/i

/**
 * A turn the provider was told not to answer. It arrives as ordinary assistant
 * text — unbracketed — so nothing else marks it as machine-written, and the
 * bracketed form turns up on the user side of a resumed transcript.
 */
const NO_REPLY_RE = /^\s*\[?\s*no response requested\.?\s*\]?\s*$/i

/** A no-reply turn is a state of the run, not an answer to print as prose. */
export function isNoReplyNotice(content: string): boolean {
  return NO_REPLY_RE.test(content)
}

/** Notices the agent SDK injects to keep its transcript valid — nobody typed them. */
export function isAgentNotice(content: string): boolean {
  return AGENT_NOTICE_RE.test(content) || NO_REPLY_RE.test(content)
}

// Friendly labels where the product has intentionally named the action.
const SOLUS_TOOL_LABELS = new Map([
  ['list_works', 'List works'],
  // Saved transcripts name the tool before it was renamed.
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
  ['start_sessions', 'Start sessions'],
  ['send_session', 'Send to session'],
  ['codex_subagent', 'Codex subagent'],
])

/** Display name for a tool: friendly Solus label when applicable, otherwise the raw name. */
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

/** How far back a running tool can plausibly sit: enough for the largest live
 *  exchange (hundreds of tool rows) without walking a 5k-message transcript. */
const RUNNING_TOOL_SCAN_DEPTH = 250

/** The most specific user-facing label for a live session's current phase. */
export function computeCurrentActivity(session: Session): string {
  if (session.permissionQueue[0] && !session.permissionQueue[0].expired) return `Waiting for permission: ${session.permissionQueue[0].toolTitle}`
  if (session.questionQueue[0] && !session.questionQueue[0].expired) return 'Waiting for your input...'
  if (session.isStreamingText) return 'Writing...'
  // A running tool always sits near the tail (the current exchange), so bound
  // the reverse walk instead of scanning — and subscribing to — the whole
  // transcript. Depth-bounded rather than stopping at the last user message so
  // a mid-turn steering message cannot hide a still-running tool's label.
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
  if (event.guestTurn) request.guestTurn = true
  if (event.supportsFeedback) request.supportsFeedback = true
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
  if (event.responseMode) request.responseMode = event.responseMode
  if (event.turnAuthor) request.turnAuthor = event.turnAuthor
  return request
}

/** Marks a queued permission or question as no longer answerable, in place.
 *  A message-mode question is answered by a new message, so it never expires. */
export function expireRequest(session: Session, questionId: string, expiry: RequestExpiry): void {
  const permission = session.permissionQueue.find((request) => request.questionId === questionId)
  if (permission) permission.expired = expiry
  const question = session.questionQueue.find((request) => request.questionId === questionId)
  if (question && question.responseMode !== 'message') question.expired = expiry
}

/** Removes the cards that only remain to say why they were closed. */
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

/** Removes the questions that end with their run. A message-mode question is
 *  answered by a new message, so it stays. */
export function dropBlockingQuestions(session: Session): void {
  for (let index = 0; index < session.questionQueue.length;) {
    const request = session.questionQueue[index]
    if (request.responseMode === 'message') { index++; continue }
    recoverQuestionRemarks(session, request)
    session.questionQueue.splice(index, 1)
  }
}

/** A question closed without an answer: the words typed in its card go to the
 *  end of the session's composer draft, so the user does not lose them. Call
 *  this only for a question that leaves unanswered. An answered question takes
 *  its remarks with it. */
export function recoverQuestionRemarks(session: Session, request: QuestionRequest): void {
  if (!request.remarks) return
  const text = draftWithUnsentRemarks(session.prompt.text, Object.values(request.remarks))
  if (text !== session.prompt.text) session.prompt.text = text
  delete request.remarks
}

/** Whether a person can still answer something this session asks. */
export function hasAnswerableRequest(session: Session): boolean {
  return session.permissionQueue.some((request) => !request.expired)
    || session.questionQueue.some((request) => !request.expired)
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
    } catch { /* malformed input */ }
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

/**
 * A thread as the agent reads it. Resolved threads are dropped — they have
 * been dealt with, and re-sending them reads as a fresh request. Replies come
 * through indented, so a conversation the agent is joining mid-way still has
 * its shape.
 */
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
      // Desktop feedback has no diff rows, so the indexes hold file line numbers.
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

/** Reattach hands back the live run's config so a restored tab stops guessing.
 *  A session whose run contract was lost still reattaches, reporting the config
 *  as null — the tab then keeps the values it restored from its own snapshot
 *  rather than being reset to whatever a bare default would be. */
export function applyRuntimeConfig(session: Session, info: RuntimeSessionInfo): void {
  // The runtime's model is the thread's; an open pick keeps the composer's.
  if (info.modelConfig && !pendingHandoffProvider(session)) {
    session.run.modelConfig.modelId = info.modelConfig.modelId
    session.run.modelConfig.reasoningEffort = info.modelConfig.reasoningEffort
    session.run.modelConfig.contextWindow = info.modelConfig.contextWindow
    session.run.modelConfig.fastMode = info.modelConfig.fastMode
  }
  if (info.permissionMode) session.run.permissionMode = info.permissionMode
}

/**
 * The session that started this one. A local child has a `delegation` record; an
 * independent child, and a child that an agent on another host started, have only
 * their origin (`startedBy`, docs/plans/cross-host-sessions.md §5.5). All of them
 * nest under the parent's row.
 */
export function parentSessionIdOf(meta: Pick<SessionMeta, 'delegation' | 'startedBy'>): string | undefined {
  if (meta.delegation) return meta.delegation.parentSessionId
  return meta.startedBy?.kind === 'session' ? meta.startedBy.sessionId : undefined
}

/**
 * The host names the provider that owns the session's thread now (plans/021).
 * An open pick stays — the next send applies it. A composer with none follows
 * the thread, and the answer is true so the caller moves its model too.
 */
export function followThreadProvider(session: Pick<Session, 'run' | 'threadProvider'>, provider: AgentId): boolean {
  const hasOpenPick = !!pendingHandoffProvider(session)
  session.threadProvider = provider
  if (hasOpenPick || session.run.provider === provider) return false
  session.run.provider = provider
  return true
}

/** Apply Auto's routed model without losing that Auto was the user's choice.
 * `sessionModel` holds the concrete model used by this session; the run keeps
 * the preferred-model sentinel that the next new session must inherit. */
export function applyRoutedModelConfig(
  session: Pick<Session, 'run' | 'sessionModel'>,
  modelConfig: Session['run']['modelConfig'],
): void {
  const preferredModel = session.run.modelConfig.modelId
  Object.assign(session.run.modelConfig, modelConfig)
  if (preferredModel === AUTO_MODEL_ID) {
    session.run.modelConfig.modelId = AUTO_MODEL_ID
  }
  session.sessionModel = modelConfig.modelId
}

/** Host-stored prompt images as message attachments. A client that did not
 *  compose the prompt holds no bytes for it — the ref names the file on the run
 *  host, and the bubble mints a signed URL from it. */
export function imageRefAttachments(refs: PromptImageRef[] | undefined): Message['attachments'] {
  if (!refs?.length) return undefined
  return refs.map((ref) => ({
    name: ref.name ?? '',
    hostPath: ref.hostPath,
    mimeType: ref.mimeType,
    type: 'image' as const,
  }))
}

const ATTACHED_FILE_LINE = /^\[Attached file: (.+)\]$/
const ANNOTATION_LINE = /^\[Browser annotation: (.+)\]$/
const ANNOTATION_CAPTURE_LINE = /^Annotated capture: (.+)$/
const ANNOTATION_MARK_LINE = /^\d+\. /

/** One sent file as the chip that shows it: a video plays, an image shows, others are files. */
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

/** One `[Browser annotation: …]` entry from `lines[start]`, as the chips it was
 *  sent with. Null when the lines are not the shape the composer writes. */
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
  // The page line, a blank line, the heading, then one line per mark.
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

/**
 * A reloaded user turn, split the way the live bubble shows it: the typed text,
 * and what it carried. A sent attachment exists in provider history only as
 * the lines `composeAttachmentContext` puts before the typed text — a
 * `[Attached file: <path>]` line per file, a `[Browser annotation: …]` entry per
 * annotation — and the live bubble keeps the attachments and shows only the
 * text. An annotation comes back as its chips, read from its own words.
 */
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
  // The composer separates the lines from the text with a blank line. Without
  // one, the user typed the bracket themselves.
  const isComposed = attachments.length > 0 && (line === lines.length || lines[line] === '')
  if (!isComposed) return { text: content, attachments: [] }
  return { text: lines.slice(line).join('\n').replace(/^\n+/, ''), attachments }
}
