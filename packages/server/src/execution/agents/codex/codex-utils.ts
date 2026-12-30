import { codexSoundOutput, isCodexSound } from './codex-sound'
import { cutText, cutTextEnd } from '@solus/contracts/text-cut'
import { createReadStream, existsSync, writeFileSync } from 'node:fs'
import { open, stat, type FileHandle } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mediaTypeFor } from '@solus/contracts/media-types'
import { createInterface } from 'node:readline'
import { MemoryCache } from '@solus/contracts/cache'
import { z } from 'zod'
import { encodePathAsFolder, stripInjectedContext } from '../utils'
import { buildJsonlAnchor, readJsonlLines, verifyJsonlAnchor, type JsonlAnchorCursor, type JsonlTailLine } from '../jsonl-tail-reader'
import { extractPlanTitle } from '../plan-text'
import type { AnnotationIndex } from '../../../plans/annotations'
import { isSolusWorktreePath, worktreeProjectRoot } from '@solus/contracts/types'
export { isSolusWorktreePath, worktreeProjectRoot }
import type { AgentId, PermissionMode, PlanDescriptor } from '@solus/contracts/types'
import type { SessionLoadMessage } from '@solus/contracts/session-history'
import type { ApprovalsReviewer, AskForApproval, SandboxPolicy } from './generated/v2'
import { resolveHomePath } from '../../../platform/paths'
import { sessionIdOfThread } from '../../../data/sessions/session-lineage'
import { storeToolResultImages } from '../../../data/assets/transcript-images'
import { toolResultMedia } from '../../../data/assets/tool-result-media'
import { isAuthFailureMessage } from '../auth-failure'
import { SOLUS_DIRECT_MCP_SERVER, SOLUS_MCP_SERVER } from './codex-solus-tools'

export function isCodexRelease(version: string | undefined, sinceMinor: number): boolean {
  const match = version?.match(/^(\d+)\.(\d+)\.(\d+)(-.+)?$/)
  if (!match) return false
  const [major, minor] = [Number(match[1]), Number(match[2])]
  return major > 0 || minor > sinceMinor || (minor === sinceMinor && !match[4])
}

const stringValueSchema = z.string()
const finiteNumberSchema = z.number().finite()
const messageContentPartSchema = z.union([
  z.string(),
  z.object({ text: z.string().optional() }),
])
const turnErrorSchema = z.union([
  z.string(),
  z.object({ message: z.string() }),
])
const spawnedThreadItemSchema = z.union([
  z.object({
    type: z.literal('subAgentActivity'),
    kind: z.literal('started'),
    id: z.string(),
    agentThreadId: z.string(),
  }),
  z.object({
    type: z.literal('collabAgentToolCall'),
    tool: z.literal('spawnAgent'),
    id: z.string(),
    receiverThreadIds: z.array(z.string().min(1)),
  }),
])
const toolResultSchema = z.object({
  contentItems: z.array(messageContentPartSchema).optional(),
  content: z.array(messageContentPartSchema).optional(),
})
const mcpResultContentSchema = z.object({ content: z.array(z.unknown()) })
const planItemSchema = z.object({
  step: z.string().optional(),
  text: z.string().optional(),
  description: z.string().optional(),
  title: z.string().optional(),
  status: z.string().optional(),
})
const planTextSchema = z.object({
  id: z.union([z.string(), finiteNumberSchema]).optional(),
  text: z.string().optional(),
  content: z.union([z.string(), z.array(messageContentPartSchema)]).optional(),
  markdown: z.string().optional(),
  message: z.union([
    z.string(),
    z.object({ content: z.union([z.string(), z.array(messageContentPartSchema)]).optional() }),
  ]).optional(),
  outputText: z.string().optional(),
  output_text: z.string().optional(),
  output: z.union([z.string(), z.array(messageContentPartSchema)]).optional(),
})

interface ImageArtifactNodeObject {
  path?: string
  filePath?: string
  filepath?: string
  file_path?: string
  outputPath?: string
  output_path?: string
  localPath?: string
  local_path?: string
  imagePath?: string
  image_path?: string
  savedPath?: string
  saved_path?: string
  dataUrl?: string
  data_url?: string
  url?: string
  imageUrl?: string
  image_url?: string
  data?: string
  result?: ImageArtifactNode
  output?: ImageArtifactNode
  outputs?: ImageArtifactNode
  image?: ImageArtifactNode
  images?: ImageArtifactNode
  content?: ImageArtifactNode
  contentItems?: ImageArtifactNode
}

type ImageArtifactNode = string | ImageArtifactNode[] | ImageArtifactNodeObject

const imageArtifactNodeSchema: z.ZodType<ImageArtifactNode> = z.lazy(() => z.union([
  z.string(),
  z.array(imageArtifactNodeSchema),
  z.object({
    path: z.string().optional(),
    filePath: z.string().optional(),
    filepath: z.string().optional(),
    file_path: z.string().optional(),
    outputPath: z.string().optional(),
    output_path: z.string().optional(),
    localPath: z.string().optional(),
    local_path: z.string().optional(),
    imagePath: z.string().optional(),
    image_path: z.string().optional(),
    savedPath: z.string().optional(),
    saved_path: z.string().optional(),
    dataUrl: z.string().optional(),
    data_url: z.string().optional(),
    url: z.string().optional(),
    imageUrl: z.string().optional(),
    image_url: z.string().optional(),
    data: z.string().optional(),
    result: imageArtifactNodeSchema.optional(),
    output: imageArtifactNodeSchema.optional(),
    outputs: imageArtifactNodeSchema.optional(),
    image: imageArtifactNodeSchema.optional(),
    images: imageArtifactNodeSchema.optional(),
    content: imageArtifactNodeSchema.optional(),
    contentItems: imageArtifactNodeSchema.optional(),
  }),
]))

function parsedString<Value>(value: Value): string | undefined {
  const parsed = stringValueSchema.safeParse(value)
  return parsed.success ? parsed.data : undefined
}

function parsedFiniteNumber<Value>(value: Value): number | undefined {
  const parsed = finiteNumberSchema.safeParse(value)
  return parsed.success ? parsed.data : undefined
}

export interface CodexThreadSummary {
  id?: string
  name?: string | null
  preview?: string | null
  cwd?: string | null
  path?: string | null
  updatedAt?: number | string | null
  createdAt?: number | string | null
}

export interface CodexTurnHistory {
  id?: string
  itemsView?: 'notLoaded' | 'summary' | 'full'
  status?: string | null
  error?: unknown
  startedAt?: number | string | null
  completedAt?: number | string | null
  durationMs?: number | null
  items?: CodexHistoryItem[]
}

export function codexForkCutoffTurnId(
  turns: CodexTurnHistory[],
  activeTurnId: string | null,
): string | undefined {
  if (turns.length === 0) return undefined
  if (activeTurnId) {
    const activeIndex = turns.findIndex((turn) => turn.id === activeTurnId)
    if (activeIndex === -1) return turns[turns.length - 1]?.id
    return activeIndex > 0 ? turns[activeIndex - 1]?.id : undefined
  }
  return turns.length > 1 ? turns[turns.length - 2]?.id : undefined
}

export type CodexHistoryItem = {
  id?: string
  type?: string
  text?: string
  content?: Array<{ type?: string; text?: string; url?: string; path?: string }>
  command?: string
  path?: string
  aggregatedOutput?: string
  result?: unknown
  error?: unknown
  status?: string
  name?: string
  server?: string
  tool?: string
  namespace?: string
  arguments?: unknown
  contentItems?: unknown[] | null
  success?: boolean | null
  changes?: unknown[]
  summary?: unknown
  kind?: string
  agentThreadId?: string
  agentPath?: string
}

export interface ScannedCodexPlan {
  provider: AgentId
  planToolUseId: string
  sessionId: string
  threadId: string
  projectPath: string
  cwd: string
  timestamp: number
  title: string
  excerpt: string
  planContent: string
  derivedStatus: 'pending' | 'accepted' | 'rejected'
  commentCount: number
  bookmarked: boolean
  bookmarkedAt?: number
}

export function isNormalStreamingTextNotification(
  kind: 'notification' | 'server-request',
  msg: { method?: string },
  params: any,
): boolean {
  return kind === 'notification' &&
    msg.method === 'item/agentMessage/delta' &&
    stringValueSchema.safeParse(params?.delta).success
}

interface FoundCodexPlan {
  planToolUseId: string
  timestamp: number
  content: string
}

interface CodexPlanScan {
  offset: number
  activePlanTurn: { turnId: string; timestamp: number } | null
  plans: Map<string, FoundCodexPlan>
}

const codexPlanScans = new MemoryCache<string, CodexPlanScan & { lastLine: JsonlAnchorCursor }>({ maxEntries: 2048 })

// Appends leave the last scanned line in place. A rewritten file does not, even when it reuses the inode.
async function resumeCodexPlanScan(file: FileHandle, path: string, inode: string, size: number): Promise<CodexPlanScan> {
  const earlier = codexPlanScans.get(path)
  if (earlier && size >= earlier.offset) {
    try {
      await verifyJsonlAnchor(file, earlier.lastLine, inode, size)
      return { ...earlier, plans: new Map(earlier.plans) }
    } catch {}
  }
  return { offset: 0, activePlanTurn: null, plans: new Map() }
}

async function findCodexPlans(path: string): Promise<FoundCodexPlan[]> {
  let scan: CodexPlanScan
  let inode: string
  let size: number
  try {
    const file = await open(path, 'r')
    try {
      const fileStat = await file.stat()
      inode = String(fileStat.ino)
      size = fileStat.size
      scan = await resumeCodexPlanScan(file, path, inode, size)
    } finally {
      await file.close()
    }
  } catch {
    return []
  }

  let lastLine: JsonlTailLine | undefined
  let unterminated: Buffer | undefined
  for await (const { offset, bytes, isTerminated } of readJsonlLines(path, scan.offset, size)) {
    if (!isTerminated) {
      unterminated = bytes
      break
    }
    scanCodexPlanLine(scan, bytes)
    scan.offset = offset + bytes.length + 1
    if (bytes.length > 0) lastLine = { offset, bytes }
  }
  if (lastLine) {
    codexPlanScans.set(path, {
      ...scan,
      plans: new Map(scan.plans),
      lastLine: buildJsonlAnchor(lastLine.offset, inode, lastLine.bytes),
    })
  }
  if (unterminated) scanCodexPlanLine(scan, unterminated)
  return [...scan.plans.values()]
}

function scanCodexPlanLine(scan: CodexPlanScan, line: Buffer): void {
  try {
    const obj = JSON.parse(line.toString('utf8'))
    if (obj.type === 'event_msg' && obj.payload?.type === 'task_started') {
      scan.activePlanTurn = startedCodexPlanTurn(obj)
    } else if (obj.type === 'response_item') {
      const plan = codexPlanInItem(obj, scan.activePlanTurn)
      if (plan?.content.trim()) scan.plans.set(plan.planToolUseId, plan)
    }
  } catch {}
}

function startedCodexPlanTurn({ timestamp, payload }: any): CodexPlanScan['activePlanTurn'] {
  if (payload.collaboration_mode_kind !== 'plan') return null
  return {
    turnId: String(payload.turn_id || payload.turnId || toEpochMs(timestamp)),
    timestamp: toEpochMs(payload.started_at ?? timestamp),
  }
}

function codexPlanInItem({ timestamp, payload }: any, activePlanTurn: CodexPlanScan['activePlanTurn']): FoundCodexPlan | null {
  const itemTimestamp = toEpochMs(timestamp)
  const isFinalAnswer = payload?.type === 'message' && payload.role === 'assistant' && payload.phase === 'final_answer'
  if (!activePlanTurn || !isFinalAnswer) return null
  return {
    planToolUseId: `codex-plan-${activePlanTurn.turnId}`,
    timestamp: activePlanTurn.timestamp || itemTimestamp,
    content: textFromCodexMessageContent(payload.content),
  }
}

export async function scanCodexPlans(thread: CodexThreadSummary, annotations: AnnotationIndex): Promise<ScannedCodexPlan[]> {
  if (!thread.id || !thread.path) return []

  const threadId = thread.id
  const cwd = resolveHomePath(thread.cwd || process.cwd())
  const projectPath = encodePathAsFolder(cwd)
  const plans = await findCodexPlans(thread.path)
  return plans.map((plan) => makeCodexPlan({ ...plan, threadId, projectPath, cwd, annotations }))
}

const ACTIVITY_SCAN_TAIL_BYTES = 64 * 1024
const activityTimestampCache = new MemoryCache<string, { mtimeMs: number; size: number; timestamp: number | null }>({ maxEntries: 512 })

function latestActivityTimestampInLine(line: string): number | null {
  try {
    const obj = JSON.parse(line)
    if (obj.type === 'event_msg' && obj.payload?.type === 'task_started') {
      return parseEpochMs(obj.payload?.started_at ?? obj.timestamp)
    }
    if (obj.type === 'response_item') return parseEpochMs(obj.timestamp)
  } catch {}
  return null
}

async function scanWholeTranscriptActivityTimestamp(transcriptPath: string): Promise<number | null> {
  let latest: number | null = null
  await new Promise<void>((resolve) => {
    const rl = createInterface({ input: createReadStream(transcriptPath) })
    rl.on('line', (line: string) => {
      const timestamp = latestActivityTimestampInLine(line)
      if (timestamp !== null) latest = Math.max(latest ?? 0, timestamp)
    })
    rl.on('close', () => resolve())
    rl.on('error', () => resolve())
  })
  return latest
}

export async function scanCodexThreadActivityTimestamp(thread: CodexThreadSummary): Promise<number | null> {
  if (!thread.path) return null
  const transcriptPath = thread.path

  let fileStat
  try {
    fileStat = await stat(transcriptPath)
  } catch {
    return null
  }
  const cached = activityTimestampCache.get(transcriptPath)
  if (cached && cached.mtimeMs === fileStat.mtimeMs && cached.size === fileStat.size) return cached.timestamp

  let latest: number | null = null
  try {
    const readStart = Math.max(0, fileStat.size - ACTIVITY_SCAN_TAIL_BYTES)
    const handle = await open(transcriptPath, 'r')
    try {
      const length = fileStat.size - readStart
      const buffer = Buffer.alloc(length)
      const { bytesRead } = await handle.read(buffer, 0, length, readStart)
      const lines = buffer.toString('utf8', 0, bytesRead).split('\n')
      if (readStart > 0) lines.shift()
      for (const line of lines) {
        const timestamp = latestActivityTimestampInLine(line)
        if (timestamp !== null) latest = Math.max(latest ?? 0, timestamp)
      }
    } finally {
      await handle.close()
    }
  } catch {
    return null
  }

  if (latest === null && fileStat.size > ACTIVITY_SCAN_TAIL_BYTES) {
    latest = await scanWholeTranscriptActivityTimestamp(transcriptPath)
  }
  activityTimestampCache.set(transcriptPath, { mtimeMs: fileStat.mtimeMs, size: fileStat.size, timestamp: latest })
  return latest
}

export function makeCodexPlan(opts: {
  threadId: string
  planToolUseId: string
  projectPath: string
  cwd: string
  timestamp: number
  content: string
  annotations: AnnotationIndex
}): ScannedCodexPlan {
  const sessionId = sessionIdOfThread(opts.threadId)
  const ann = opts.annotations.get(`${sessionId}__${opts.planToolUseId}`)
  const status = z.enum(['pending', 'accepted', 'rejected']).catch('pending').parse(ann?.status)
  return {
    provider: 'codex',
    planToolUseId: opts.planToolUseId,
    sessionId,
    threadId: opts.threadId,
    projectPath: opts.projectPath,
    cwd: resolveHomePath(opts.cwd),
    timestamp: opts.timestamp,
    title: ann?.title || extractPlanTitle(opts.content),
    excerpt: extractCodexPlanExcerpt(opts.content),
    planContent: opts.content,
    derivedStatus: status,
    commentCount: ann?.commentCount ?? 0,
    bookmarked: !!ann?.bookmarked,
    bookmarkedAt: ann?.bookmarkedAt,
  }
}

export function groupCodexPlansBySession(scanned: ScannedCodexPlan[]): PlanDescriptor[] {
  const groups = new Map<string, ScannedCodexPlan[]>()
  for (const plan of scanned) {
    let group = groups.get(plan.sessionId)
    if (!group) {
      group = []
      groups.set(plan.sessionId, group)
    }
    group.push(plan)
  }

  const descriptors: PlanDescriptor[] = []
  for (const group of groups.values()) {
    group.sort((a, b) => b.timestamp - a.timestamp)
    const latest = group[0]
    const revisions = group.map((plan) => ({
      planToolUseId: plan.planToolUseId,
      timestamp: plan.timestamp,
      title: plan.title,
      excerpt: plan.excerpt,
      status: plan.derivedStatus,
      commentCount: plan.commentCount,
    }))
    const anyBookmarked = group.some((plan) => plan.bookmarked)
    const latestBookmarkedAt = group.reduce<number | undefined>(
      (max, plan) => (plan.bookmarkedAt ? Math.max(max ?? 0, plan.bookmarkedAt) : max),
      undefined,
    )

    descriptors.push({
      provider: 'codex',
      planToolUseId: latest.planToolUseId,
      sessionId: latest.sessionId,
      projectPath: latest.projectPath,
      cwd: resolveHomePath(latest.cwd),
      timestamp: latest.timestamp,
      title: latest.title,
      excerpt: latest.excerpt,
      status: latest.derivedStatus,
      commentCount: latest.commentCount,
      bookmarked: anyBookmarked,
      bookmarkedAt: latestBookmarkedAt,
      revisions,
    })
  }

  return descriptors.sort((a, b) => b.timestamp - a.timestamp)
}

export function textFromCodexMessageContent<Content>(content: Content): string {
  const plainText = parsedString(content)
  if (plainText !== undefined) return plainText
  const parsed = z.array(messageContentPartSchema).safeParse(content)
  if (!parsed.success) return ''
  return parsed.data.map((part) => parsedString(part) ?? part.text ?? '').join('')
}

export function extractCodexPlanExcerpt(planContent: string): string {
  const lines = planContent
    .split(/\r?\n/)
    .map((line) => line.replace(/^#{1,6}\s*/, '').trim())
    .filter(Boolean)
  return lines.slice(0, 2).join(' · ').slice(0, 180)
}

export function codexItemToMessage(item: CodexHistoryItem, timestamp: number): SessionLoadMessage | null {
  if (item.type === 'userMessage') {
    const parts = item.content ?? []
    const content = stripInjectedContext(parts
      .map((part) => part.type === 'text' ? part.text : '')
      .filter(Boolean)
      .join('\n'))
    const message: SessionLoadMessage = { role: 'user', content, timestamp }
    for (const part of parts) {
      const dataUrl = part.type === 'image' ? part.url?.match(/^data:(image\/[a-z0-9.+-]+);base64,/i) : null
      if (dataUrl && part.url) (message.imageAttachments ??= []).push({ mimeType: dataUrl[1]!.toLowerCase(), dataUrl: part.url })
      const localMime = part.type === 'localImage' && part.path ? mediaTypeFor(part.path) : null
      if (localMime?.kind === 'image' && part.path) (message.imageAttachmentRefs ??= []).push({ mimeType: localMime.mime, hostPath: part.path })
    }
    return content || message.imageAttachments || message.imageAttachmentRefs ? message : null
  }

  if (item.type === 'agentMessage') {
    return item.text ? { messageId: item.id, role: 'assistant', content: item.text, timestamp } : null
  }

  if (item.type === 'plan') {
    return item.text
      ? {
          role: 'plan',
          content: '',
          planContent: item.text,
          planToolUseId: `codex-plan-${item.id || timestamp}`,
          timestamp,
        }
      : null
  }

  if (item.type === 'contextCompaction') {
    return { messageId: item.id, role: 'system', content: '', compaction: {}, timestamp }
  }

  if (item.type === 'reasoning') {
    const content = codexReasoningText(item)
    return content ? { messageId: item.id ? 'thought:' + item.id : undefined, role: 'reasoning', content, timestamp } : null
  }

  if (item.type === 'subAgentActivity') {
    if (item.kind === 'started') {
      return {
        role: 'tool',
        content: '',
        toolName: 'spawnAgent',
        toolId: item.id,
        toolInput: codexSubagentActivityInput(item),
        toolStatus: 'running',
        isSubagent: true,
        subagentType: 'codex',
        timestamp,
      }
    }
    if (item.kind === 'interrupted') {
      return {
        role: 'tool_result',
        content: 'Interrupted',
        toolResultForId: item.id,
        toolResultIsError: true,
        timestamp,
      }
    }
    return null
  }

  const toolName = codexToolNameForItem(item)
  if (!toolName) return null

  if (item.type === 'commandExecution') {
    return {
      role: 'tool',
      content: item.aggregatedOutput || item.status || '',
      toolName,
      toolId: item.id,
      toolInput: item.command,
      timestamp,
    }
  }

  if (item.type === 'fileChange') {
    const toolInput = Array.isArray(item.changes)
      ? JSON.stringify({ changes: item.changes })
      : parsedString(item.aggregatedOutput) || parsedString(item.result) || null
    if (!toolInput) return null
    return {
      role: 'tool',
      content: '',
      toolName,
      toolId: item.id,
      toolInput,
      timestamp,
    }
  }

  if (item.type === 'imageGeneration') {
    return {
      role: 'tool',
      content: '',
      toolName,
      toolId: item.id,
      toolInput: JSON.stringify({ path: codexImageArtifactPath(item) ?? undefined }),
      timestamp,
    }
  }

  if (isCodexSound(item)) {
    const media = codexSoundOutput(item)
    return {
      role: 'tool',
      content: '',
      toolName,
      toolId: item.id,
      toolStatus: media.toolLeftOut ? 'error' : 'completed',
      ...media,
      timestamp,
    }
  }

  const isCodexSubagent = item.type === 'collabAgentToolCall' && item.tool === 'spawnAgent'
  const text = codexToolResultText(item.result ?? (item.contentItems ? { contentItems: item.contentItems } : undefined))
  return {
    role: 'tool',
    content: text,
    toolName,
    toolId: item.id,
    toolInput: item.type === 'imageView' && item.path
      ? JSON.stringify({ path: item.path })
      : codexToolInputFromArguments(item.arguments),
    isSubagent: isCodexSubagent || undefined,
    subagentType: isCodexSubagent ? 'codex' : undefined,
    toolImages: storeToolResultImages(mcpResultContentSchema.safeParse(item.result).data?.content ?? item.contentItems),
    ...toolResultMedia(text),
    timestamp,
  }
}

export function codexTurnToMessages(turn: CodexTurnHistory): SessionLoadMessage[] {
  const startedAt = codexTurnStartedAt(turn)
  const messages = (turn.items ?? [])
    .map((item) => codexItemToMessage(item, startedAt))
    .filter((message): message is SessionLoadMessage => message !== null)
  return completeCodexTurnMessages(turn, messages)
}

export function completeCodexTurnMessages(turn: CodexTurnHistory, messages: SessionLoadMessage[]): SessionLoadMessage[] {
  const startedAt = codexTurnStartedAt(turn)
  const durationMs = parsedFiniteNumber(turn.durationMs)
  const completedAt = parseEpochMs(turn.completedAt)
    ?? (durationMs && durationMs > 0
      ? startedAt + durationMs
      : null)
  if (turn.status === 'failed') {
    const parsedError = turnErrorSchema.safeParse(turn.error)
    const error = parsedError.success
      ? parsedString(parsedError.data) ?? parsedError.data.message
      : 'Codex turn failed'
    messages.push({
      role: 'system',
      content: `Error: ${error}`,
      timestamp: completedAt ?? startedAt,
      ...(isAuthFailureMessage(error) && { loginRefused: true as const }),
    })
  }
  if (turn.id && turn.status === 'completed') {
    const response = messages.findLast((message) => message.role === 'assistant' && !message.parentToolUseId)
    if (response) response.forkPointId = turn.id
  }
  const lastMessage = messages.at(-1)
  if (lastMessage && completedAt !== null && completedAt > startedAt) {
    lastMessage.timestamp = completedAt
  }
  return messages
}

export function codexTurnsToMessages(
  turns: CodexTurnHistory[],
  limit?: number,
): SessionLoadMessage[] {
  if (!limit || limit <= 0) {
    const messages: SessionLoadMessage[] = []
    for (const turn of turns) messages.push(...codexTurnToMessages(turn))
    return messages
  }

  const newestTurnMessages: SessionLoadMessage[][] = []
  let messageCount = 0
  for (let index = turns.length - 1; index >= 0 && messageCount < limit; index--) {
    const messages = codexTurnToMessages(turns[index])
    newestTurnMessages.push(messages)
    messageCount += messages.length
  }
  newestTurnMessages.reverse()
  const messages = newestTurnMessages.flat()
  return messages.length > limit ? messages.slice(-limit) : messages
}

export function codexSubagentActivityInput(item: {
  agentThreadId?: unknown
  agentPath?: unknown
}): string {
  const agentPath = parsedString(item.agentPath) ?? ''
  // oxlint-disable-next-line solus/host-path-separators
  const taskName = agentPath.split('/').filter(Boolean).at(-1)?.replaceAll('_', ' ') || 'Sub-agent'
  return JSON.stringify({
    subagent_type: 'codex',
    description: taskName,
    agent_thread_id: parsedString(item.agentThreadId),
    agent_path: agentPath || undefined,
  })
}

export function codexSpawnedThreadLinks<Item>(item: Item): Array<{ threadId: string; toolId: string }> {
  const parsed = spawnedThreadItemSchema.safeParse(item)
  if (!parsed.success) return []
  const candidate = parsed.data
  if (candidate.type === 'subAgentActivity') {
    return [{ threadId: candidate.agentThreadId, toolId: candidate.id }]
  }
  return candidate.receiverThreadIds.map((threadId) => ({ threadId, toolId: candidate.id }))
}

function reasoningParts<Value>(value: Value): string[] {
  const parsed = z.array(messageContentPartSchema).safeParse(value)
  if (!parsed.success) return []
  return parsed.data.map(part => (typeof part === 'string' ? part : part.text ?? '').trim()).filter(Boolean)
}

export function codexReasoningText<Summary, Content>(item: { type?: string; summary?: Summary; content?: Content }): string {
  if (item.type !== 'reasoning') return ''
  const summary = reasoningParts(item.summary)
  const represented = new Set(summary)
  const content = reasoningParts(item.content).filter(part => !represented.has(part))
  return [...summary, ...content].join('\n\n')
}

export function codexToolResultText<Result>(result: Result): string {
  const text = parsedString(result)
  if (text !== undefined) return text
  const parsed = toolResultSchema.safeParse(result)
  if (!parsed.success) return ''
  const content = parsed.data.contentItems ?? parsed.data.content ?? []
  return content
    .map((item) => parsedString(item) ?? item.text ?? '')
    .filter(Boolean)
    .join('\n')
}

export function codexToolInputFromArguments<Arguments>(args: Arguments): string | undefined {
  if (args === undefined) return undefined
  return parsedString(args) ?? JSON.stringify(args)
}

export function codexToolNameForItem(item: { type?: string; name?: string; server?: string; tool?: string; namespace?: string }): string | null {
  switch (item.type) {
    case 'commandExecution':
      return 'exec_command'
    case 'fileChange':
      return 'Edit'
    case 'mcpToolCall':
    case 'mcp_tool_call':
      if (item.server === SOLUS_DIRECT_MCP_SERVER) return item.tool ? `${SOLUS_MCP_SERVER}.${item.tool}` : 'MCP Tool'
      return item.server && item.tool ? `${item.server}.${item.tool}` : item.name || 'MCP Tool'
    case 'dynamicToolCall':
      return item.namespace ? `${item.namespace}.${item.tool}` : item.tool || item.name || 'Tool'
    case 'webSearch':
      return 'WebSearch'
    case 'imageView':
      return 'view_image'
    case 'imageGeneration':
      return 'ImageGeneration'
    case 'collabAgentToolCall':
      return item.tool || item.name || 'Agent'
    case 'functionCall':
    case 'function_call':
      return item.name || item.type
    default:
      return null
  }
}




export function codexImageArtifactPath<Value>(value: Value): string | null {
  const parsed = imageArtifactNodeSchema.safeParse(value)
  if (!parsed.success) return null

  function visit(node: ImageArtifactNode): string | null {
    const text = parsedString(node)
    if (text !== undefined) return imagePathFromString(text)
    if (Array.isArray(node)) {
      for (const entry of node) {
        const found = visit(entry)
        if (found) return found
      }
      return null
    }

    const candidates = [
      node.path,
      node.filePath,
      node.filepath,
      node.file_path,
      node.outputPath,
      node.output_path,
      node.localPath,
      node.local_path,
      node.imagePath,
      node.image_path,
      node.savedPath,
      node.saved_path,
      node.dataUrl,
      node.data_url,
      node.url,
      node.imageUrl,
      node.image_url,
      node.data,
    ]
    for (const candidate of candidates) {
      if (!candidate) continue
      const found = imagePathFromString(candidate)
      if (found) return found
    }

    const nested = [node.result, node.output, node.outputs, node.image, node.images, node.content, node.contentItems]
    for (const child of nested) {
      if (!child) continue
      const found = visit(child)
      if (found) return found
    }
    return null
  }

  return visit(parsed.data)
}

function imagePathFromString(value: string): string | null {
  const trimmed = value.trim()
  if (!trimmed) return null
  if (trimmed.startsWith('data:image/')) return persistImageDataUrl(trimmed)
  if (mediaTypeFor(trimmed)?.kind !== 'image') return null
  return existsSync(trimmed) ? trimmed : null
}

function persistImageDataUrl(dataUrl: string): string | null {
  const match = dataUrl.match(/^data:image\/([a-z0-9.+-]+);base64,(.+)$/i)
  if (!match) return null
  const rawExt = match[1].toLowerCase()
  const ext = rawExt === 'jpeg' ? 'jpg' : rawExt === 'svg+xml' ? 'svg' : rawExt
  if (mediaTypeFor(`image.${ext}`)?.kind !== 'image') return null
  const filePath = join(tmpdir(), `solus-codex-image-${Date.now()}-${Math.random().toString(36).slice(2)}.${ext}`)
  try {
    writeFileSync(filePath, Buffer.from(match[2], 'base64'))
    return filePath
  } catch {
    return null
  }
}

export function toEpochMs(value: number | string | null | undefined): number {
  return parseEpochMs(value) ?? Date.now()
}

export function codexTurnStartedAt(turn: Pick<CodexTurnHistory, 'id' | 'startedAt' | 'completedAt'>): number {
  const started = parseEpochMs(turn.startedAt)
  if (started !== null) return started
  if (turn.id && /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-/i.test(turn.id)) return Number.parseInt(turn.id.slice(0, 8) + turn.id.slice(9, 13), 16)
  return parseEpochMs(turn.completedAt) ?? Date.now()
}

export function parseEpochMs(value: number | string | null | undefined): number | null {
  const numericValue = parsedFiniteNumber(value)
  if (numericValue !== undefined) return numericValue < 10_000_000_000 ? numericValue * 1000 : numericValue
  const stringValue = parsedString(value)
  if (stringValue !== undefined) {
    const parsed = Date.parse(stringValue)
    if (Number.isFinite(parsed)) return parsed
  }
  return null
}

export function toIsoTimestamp(value: number | string | null | undefined): string {
  return new Date(toEpochMs(value)).toISOString()
}

export function approvalPolicyFor(mode: PermissionMode): AskForApproval {
  switch (mode) {
    case 'supervised': return 'untrusted'
    case 'accept-edits':
    case 'auto': return 'on-request'
    case 'full-access':
    case 'plan': return 'never'
  }
}

export function approvalsReviewerFor(mode: PermissionMode): ApprovalsReviewer {
  return mode === 'auto' ? 'auto_review' : 'user'
}

export function sandboxPolicyFor(mode: PermissionMode, writableRoots: readonly string[] = []): SandboxPolicy {
  switch (mode) {
    case 'supervised': return { type: 'readOnly', networkAccess: false }
    case 'accept-edits':
    case 'auto': return { type: 'workspaceWrite', writableRoots: [...writableRoots], networkAccess: false, excludeTmpdirEnvVar: false, excludeSlashTmp: false }
    case 'full-access': return { type: 'dangerFullAccess' }
    case 'plan': return { type: 'readOnly', networkAccess: true }
  }
}

export function planFromCompletedItem(params: any): { id: string; text: string } | null {
  const item = params?.item
  const plan = item?.type === 'plan' ? item : item?.plan
  const text = extractPlanText(plan) || extractPlanText(item)
  if (!text.trim()) return null

  return {
    id: plan?.id ? `codex-plan-${plan.id}` : `codex-plan-${item?.id || params?.turnId || params?.turn?.id || Date.now()}`,
    text,
  }
}

export function planTextFromPlanUpdated(params: any): string {
  const parsed = z.array(planItemSchema).safeParse(params?.plan)
  const plan = parsed.success ? parsed.data : []
  const items = plan
    .map((item) => {
      const content = (item.step || item.text || item.description || item.title || '').trim()
      if (!content) return null
      const marker = planItemMarker(item?.status)
      return marker ? `- ${marker} ${content}` : `- ${content}`
    })
    .filter((line: string | null): line is string => !!line)

  if (items.length === 0) return ''
  return `# Plan\n\n${items.join('\n')}`
}

function planItemMarker(status: string | undefined): string {
  if (!status) return '[ ]'
  const normalized = status.trim().replace(/[\s-]/g, '_').toLowerCase()
  if (normalized === 'completed' || normalized === 'complete' || normalized === 'done' || normalized === 'success') return '[x]'
  if (normalized === 'in_progress' || normalized === 'inprogress' || normalized === 'running' || normalized === 'active' || normalized === 'current') return '(In progress)'
  return '[ ]'
}

export function extractPlanText<Value>(value: Value): string {
  const directText = parsedString(value)
  if (directText !== undefined) return directText

  const parsed = planTextSchema.safeParse(value)
  if (!parsed.success) return ''
  const plan = parsed.data
  for (const candidate of [plan.text, plan.markdown, plan.outputText, plan.output_text]) {
    if (candidate?.trim()) return candidate
  }
  const messageText = parsedString(plan.message)
  if (messageText?.trim()) return messageText
  const messageContent = messageText === undefined && plan.message ? plan.message.content : undefined
  const content = plan.content || messageContent || plan.output
  return textFromCodexMessageContent(content)
}

export function isInterruptedTurnStatus<Status>(status: Status): boolean {
  return status === 'interrupted' || status === 'cancelled' || status === 'canceled' || status === 'aborted'
}

const BACKGROUND_COMMAND_TEXT_CHARS = 400
const BACKGROUND_OUTPUT_TAIL_CHARS = 4_000

export function codexBackgroundCommandWake(item: { command: string; exitCode?: number | null; aggregatedOutput?: string | null }): string {
  const command = item.command.length > BACKGROUND_COMMAND_TEXT_CHARS
    ? `${cutText(item.command, BACKGROUND_COMMAND_TEXT_CHARS)}…`
    : item.command
  const exit = item.exitCode === null || item.exitCode === undefined ? '' : ` (exit ${item.exitCode})`
  const output = (item.aggregatedOutput ?? '').trimEnd()
  const tail = output.length > BACKGROUND_OUTPUT_TAIL_CHARS ? `…${cutTextEnd(output, BACKGROUND_OUTPUT_TAIL_CHARS)}` : output
  const header = `A background command finished after your turn ended${exit}: ${command}`
  return tail ? `${header}\n\nOutput (last part):\n${tail}` : header
}

const SUBAGENT_REPORT_CHARS = 4_000

export function codexSubagentWake(child: { threadId: string; status: 'completed' | 'failed'; report: string }): string {
  const report = child.report.trim()
  const bounded = report.length > SUBAGENT_REPORT_CHARS ? `${cutText(report, SUBAGENT_REPORT_CHARS)}…` : report
  const ending = child.status === 'failed' ? 'failed' : 'finished'
  const header = `A sub-agent you started ${ending} after your turn ended: ${child.threadId}`
  return bounded ? `${header}\n\n${child.status === 'failed' ? 'Error' : 'Report'}:\n${bounded}` : header
}
