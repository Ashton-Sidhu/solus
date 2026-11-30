import { open, readdir } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { z } from 'zod'
import type { SessionLoadMessage } from '@solus/contracts/session-history'
import type { ContextCompaction } from '@solus/contracts/types'
import { encodePathAsFolder, stripInjectedContext } from '../utils'
import { stripAttachedFileLines } from '@solus/contracts/injected-context'
import { claudeToolResultText, parseClaudeTaskNotification } from './claude-subagent-protocol'
import { storeToolResultImages } from '../../../data/assets/transcript-images'
import { toolResultMedia } from '../../../data/assets/tool-result-media'
import type { ThreadFile } from '../../../sync/sessions/session-archive-writer'

const HEAD_BYTES = 4096
export const MAX_SESSION_HEAD_BYTES = 4 * 1024 * 1024
// Claude Code's `/rename` appends a `{"type":"custom-title",...}` line to the end
// of the transcript. Read a small tail window to surface it without paying the
// SDK's 64KB head+tail cost on every file. A rename buried before this much
// trailing transcript (rare) is missed and the session falls back to its prompt.
const CMD_METADATA_REGEX = /<command-(?:name|message)>[\s\S]*?<\/command-(?:name|message)>/g
const CMD_ARGS_REGEX = /<command-args>([\s\S]*?)<\/command-args>/
const CMD_ARGS_BLOCK_REGEX = /<command-args>[\s\S]*?<\/command-args>/g
const CMD_NAME_REGEX = /<command-name>\s*([^<\s]+)\s*<\/command-name>/

/**
 * Find a Claude transcript by the caller's path first, then by the path recorded
 * by the session index. Claude can move a transcript into an agent worktree
 * after the session starts, while a restored tab still carries the project root.
 */
export function resolveClaudeSessionFilePath(
  projectsRoot: string,
  sessionId: string,
  requestedProjectPath: string,
  indexedProjectPath?: () => string | undefined,
): string | null {
  const filePathFor = (projectPath: string): string => {
    const folderName = projectPath.startsWith('-')
      ? projectPath
      : encodePathAsFolder(projectPath)
    return join(projectsRoot, folderName, `${sessionId}.jsonl`)
  }

  const requestedFilePath = filePathFor(requestedProjectPath)
  if (existsSync(requestedFilePath)) return requestedFilePath

  const fallbackProjectPath = indexedProjectPath?.()
  if (!fallbackProjectPath || fallbackProjectPath === requestedProjectPath) return null
  const fallbackFilePath = filePathFor(fallbackProjectPath)
  return existsSync(fallbackFilePath) ? fallbackFilePath : null
}

/**
 * The files Claude keeps for one thread: its transcript, and everything under
 * the `<threadId>/` folder beside it (subagent transcripts and the tool results
 * that the transcript names by path). Another host needs all of them to
 * continue the thread.
 */
export async function claudeThreadFiles(transcriptPath: string, threadId: string): Promise<ThreadFile[]> {
  const files: ThreadFile[] = [{ key: 'main', relativePath: `${threadId}.jsonl`, path: transcriptPath }]
  const folder = join(dirname(transcriptPath), threadId)
  const entries = await readdir(folder, { withFileTypes: true, recursive: true }).catch(() => [])
  for (const entry of entries) {
    if (!entry.isFile()) continue
    const path = join(entry.parentPath, entry.name)
    const inFolder = path.slice(folder.length + 1).split(/[\\/]/)
    files.push({ key: inFolder.join('_').replace(/[^A-Za-z0-9._-]/g, '_'), relativePath: [threadId, ...inFolder].join('/'), path })
  }
  return files
}

const claudeTextBlockSchema = z.object({ type: z.literal('text'), text: z.string() })
const claudeImageBlockSchema = z.object({
  type: z.literal('image'),
  source: z.object({
    type: z.literal('base64'),
    media_type: z.string().regex(/^image\/[a-z0-9.+-]+$/i),
    data: z.string(),
  }),
})
const claudeToolResultBlockSchema = z.object({
  type: z.literal('tool_result'),
  tool_use_id: z.string().optional(),
  is_error: z.boolean().optional(),
  content: z.union([
    z.string(),
    // `passthrough` keeps an image block's source for the asset store.
    z.array(z.object({ text: z.string().optional() }).passthrough()),
  ]).optional(),
})
const claudeToolUseBlockSchema = z.object({
  type: z.literal('tool_use'),
  name: z.string().optional(),
  id: z.string().optional(),
  input: z.object({
    plan: z.string().optional(),
    planFilePath: z.string().optional(),
  }).passthrough().optional(),
})
const claudeThinkingBlockSchema = z.object({
  type: z.literal('thinking'),
  thinking: z.string(),
})
const claudeContentBlockSchema = z.discriminatedUnion('type', [
  claudeTextBlockSchema,
  claudeImageBlockSchema,
  claudeToolResultBlockSchema,
  claudeToolUseBlockSchema,
  claudeThinkingBlockSchema,
])
const claudeTranscriptLineSchema = z.object({
  type: z.string().optional(),
  uuid: z.string().optional(),
  timestamp: z.union([z.string(), z.number()]).optional(),
  slug: z.string().optional(),
  cwd: z.string().optional(),
  isSidechain: z.boolean().optional(),
  isMeta: z.boolean().optional(),
  subtype: z.string().optional(),
  /** On a `compact_boundary` system line. Claude writes it in camel case here,
   *  unlike the snake-case `compact_metadata` of the live stream. */
  compactMetadata: z.object({
    trigger: z.enum(['manual', 'auto']).optional().catch(undefined),
    preTokens: z.number().optional().catch(undefined),
    postTokens: z.number().optional().catch(undefined),
  }).optional().catch(undefined),
  parent_tool_use_id: z.string().optional(),
  /** On the synthetic assistant line Claude writes for a failed API call. */
  error: z.string().optional().catch(undefined),
  message: z.object({
    content: z.union([z.string(), z.array(claudeContentBlockSchema)]).optional(),
    model: z.string().optional(),
  }).optional(),
  toolUseResult: z.object({
    agentId: z.string().optional(),
    isAsync: z.boolean().optional(),
    status: z.string().optional(),
  }).optional().catch(undefined),
  /** On an `attachment` line. A prompt sent while a turn ran is a
   *  `queued_command` with `commandMode: 'prompt'`, and has no user line. */
  attachment: z.object({
    type: z.string(),
    prompt: z.union([z.string(), z.array(claudeContentBlockSchema)]).optional(),
    commandMode: z.string().optional(),
  }).optional().catch(undefined),
})

export interface SessionHeadMeta {
  validated: boolean
  slug: string | null
  firstMessage: string | null
  cwd: string | null
  isSidechain: boolean
}

function extractPromptText(content: string): string {
  const args = content.match(CMD_ARGS_REGEX)?.[1]?.trim()
  if (args) return args

  const commandName = content.match(CMD_NAME_REGEX)?.[1]?.trim()
  const stripped = content
    .replaceAll(CMD_METADATA_REGEX, '')
    .replaceAll(CMD_ARGS_BLOCK_REGEX, '')
    .trim()
  return stripped || commandName || ''
}

export function parseHeadMeta(lines: string[]): SessionHeadMeta {
  const meta: SessionHeadMeta = {
    validated: false,
    slug: null,
    firstMessage: null,
    cwd: null,
    isSidechain: false,
  }

  for (const line of lines) {
    try {
      const parsed = claudeTranscriptLineSchema.safeParse(JSON.parse(line))
      if (!parsed.success) continue
      const obj = parsed.data
      if (obj.isSidechain) {
        meta.isSidechain = true
        break
      }
      if (!meta.validated && obj.type && obj.uuid && obj.timestamp) {
        meta.validated = true
      }
      if (obj.slug && !meta.slug) meta.slug = obj.slug
      if (obj.cwd && !meta.cwd) meta.cwd = obj.cwd
      if (obj.type === 'user' && !meta.firstMessage && !obj.isMeta) {
        const content = obj.message?.content
        const textContent = z.string().safeParse(content)
        if (textContent.success) {
          const text = stripAttachedFileLines(stripInjectedContext(extractPromptText(textContent.data)))
          meta.firstMessage = text.substring(0, 100) || null
        } else if (Array.isArray(content)) {
          const textPart = content.find((part) => part.type === 'text')
          const raw = textPart?.type === 'text' ? extractPromptText(textPart.text) : ''
          const text = stripAttachedFileLines(stripInjectedContext(raw))
          meta.firstMessage = text.substring(0, 100) || null
        }
      }
    } catch {}
    if (meta.validated && meta.firstMessage && meta.cwd && meta.slug) break
  }
  return meta
}

export async function readSessionHeadMeta(filePath: string): Promise<ReturnType<typeof parseHeadMeta>> {
  const fh = await open(filePath, 'r')
  try {
    const stat = await fh.stat()
    let windowBytes = Math.min(HEAD_BYTES, stat.size, MAX_SESSION_HEAD_BYTES)
    let meta: SessionHeadMeta
    while (true) {
      const headBuf = Buffer.allocUnsafe(windowBytes)
      const { bytesRead } = await fh.read(headBuf, 0, windowBytes, 0)
      const headLines = headBuf.subarray(0, bytesRead).toString('utf8').split('\n').filter(Boolean)
      meta = parseHeadMeta(headLines)
      if (meta.validated || windowBytes >= stat.size || windowBytes >= MAX_SESSION_HEAD_BYTES) return meta
      windowBytes = Math.min(stat.size, windowBytes * 4, MAX_SESSION_HEAD_BYTES)
    }
  } finally {
    await fh.close()
  }
}


export function parseJsonlLine(line: string): SessionLoadMessage | null {
  return claudeHistoryRows(line)[0] ?? null
}

const claudeUserBlockSchema = z.discriminatedUnion('type', [
  claudeTextBlockSchema,
  claudeImageBlockSchema,
  claudeToolResultBlockSchema,
])
const claudeAssistantBlockSchema = z.discriminatedUnion('type', [
  claudeTextBlockSchema,
  claudeToolUseBlockSchema,
  claudeThinkingBlockSchema,
])
const claudeTimestampSchema = z.union([z.string(), z.number()]).optional()
const claudeUserLineSchema = z.object({
  type: z.literal('user'),
  timestamp: claudeTimestampSchema,
  isMeta: z.boolean().optional(),
  parent_tool_use_id: z.string().optional(),
  message: z.object({
    content: z.union([z.string(), z.array(claudeUserBlockSchema)]).optional(),
  }).optional(),
  toolUseResult: z.object({
    agentId: z.string().optional(),
    isAsync: z.boolean().optional(),
    status: z.string().optional(),
  }).optional().catch(undefined),
})
const claudeAssistantLineSchema = z.object({
  type: z.literal('assistant'),
  uuid: z.string().optional(),
  timestamp: claudeTimestampSchema,
  isSidechain: z.boolean().optional(),
  parent_tool_use_id: z.string().optional(),
  error: z.string().optional().catch(undefined),
  message: z.object({
    content: z.array(claudeAssistantBlockSchema).optional(),
    model: z.string().optional(),
  }).optional(),
})
const claudeCompactLineSchema = z.object({
  type: z.literal('system'),
  subtype: z.literal('compact_boundary'),
  uuid: z.string().optional(),
  timestamp: claudeTimestampSchema,
  compactMetadata: z.object({
    trigger: z.enum(['manual', 'auto']).optional().catch(undefined),
    preTokens: z.number().optional().catch(undefined),
    postTokens: z.number().optional().catch(undefined),
  }).optional().catch(undefined),
})
const claudeQueuedPromptLineSchema = z.object({
  type: z.literal('attachment'),
  uuid: z.string().optional(),
  timestamp: claudeTimestampSchema,
  attachment: z.object({
    type: z.literal('queued_command'),
    commandMode: z.literal('prompt'),
    prompt: z.union([z.string(), z.array(claudeUserBlockSchema)]),
  }),
})
const claudeHistoryLineSchema = z.discriminatedUnion('type', [
  claudeUserLineSchema,
  claudeAssistantLineSchema,
  claudeCompactLineSchema,
  claudeQueuedPromptLineSchema,
])

function hasHistoryLineKind(line: string): boolean {
  return line.includes('"user"')
    || line.includes('"assistant"')
    || line.includes('"compact_boundary"')
    || line.includes('"queued_command"')
}

function assistantBlockRow(
  block: z.infer<typeof claudeAssistantBlockSchema>,
  parentToolUseId: string | undefined,
  timestamp: number,
  error: string | undefined,
): SessionLoadMessage | null {
  if (block.type === 'text') {
    if (!block.text) return null
    return {
      role: 'assistant',
      content: block.text,
      parentToolUseId,
      timestamp,
      ...(error === 'authentication_failed' && { loginRefused: true as const }),
    }
  }
  if (block.type === 'tool_use') {
    if (block.name === 'ExitPlanMode') {
      const planContent: string = block.input?.plan || ''
      if (!planContent) return null
      return {
        role: 'plan',
        content: '',
        planContent,
        planFilePath: block.input?.planFilePath || '',
        planToolUseId: block.id || '',
        parentToolUseId,
        timestamp,
      }
    }
    if (!block.name) return null
    return {
      role: 'tool',
      content: '',
      toolName: block.name,
      toolId: block.id,
      toolInput: JSON.stringify(block.input ?? {}),
      parentToolUseId,
      timestamp,
    }
  }
  if (block.type === 'thinking' && block.thinking.trim()) {
    return { role: 'reasoning', content: block.thinking, parentToolUseId, timestamp }
  }
  return null
}

function userTextRow(content: string, parentToolUseId: string | undefined, timestamp: number): SessionLoadMessage | null {
  if (content.includes('<task-notification>')) {
    const notification = parseClaudeTaskNotification(content)
    if (!notification) return null
    return {
      role: 'assistant',
      content: notification.result,
      parentToolUseId: notification.toolUseId,
      ...(notification.taskId && { providerTaskId: notification.taskId }),
      timestamp,
    }
  }
  if (content.includes('This session is being continued from a previous conversation')) return null
  const text = stripInjectedContext(extractPromptText(content))
  return text ? { role: 'user', content: text, parentToolUseId, timestamp } : null
}

function toolResultRow(
  content: z.infer<typeof claudeUserBlockSchema>[],
  parentToolUseId: string | undefined,
  timestamp: number,
  toolUseResult?: z.infer<typeof claudeUserLineSchema>['toolUseResult'],
): SessionLoadMessage | null {
  const result = content.find((block) => block.type === 'tool_result' && block.tool_use_id)
  if (!result || result.type !== 'tool_result') return null
  if (toolUseResult?.isAsync === true || toolUseResult?.status === 'async_launched') return null
  const text = claudeToolResultText(result.content)
  return {
    role: 'tool_result',
    content: text,
    toolResultForId: result.tool_use_id,
    ...(toolUseResult?.agentId && { providerTaskId: toolUseResult.agentId }),
    toolResultIsError: result.is_error,
    toolImages: storeToolResultImages(result.content),
    ...toolResultMedia(text),
    parentToolUseId,
    timestamp,
  }
}

function userHistoryRow(
  content: string | z.infer<typeof claudeUserBlockSchema>[] | undefined,
  parentToolUseId: string | undefined,
  timestamp: number,
  toolUseResult?: z.infer<typeof claudeUserLineSchema>['toolUseResult'],
): SessionLoadMessage | null {
  if (content === undefined) return null
  if (!Array.isArray(content)) return userTextRow(content, parentToolUseId, timestamp)
  if (content.length > 0 && content.every((block) => block.type === 'tool_result')) {
    return toolResultRow(content, parentToolUseId, timestamp, toolUseResult)
  }
  let text = ''
  let imageAttachments: { mimeType: string; dataUrl: string }[] | undefined
  for (const block of content) {
    if (block.type === 'text') text = text ? `${text}\n${block.text}` : block.text
    else if (block.type === 'image') {
      if (!imageAttachments) imageAttachments = []
      imageAttachments.push({
        mimeType: block.source.media_type,
        dataUrl: `data:${block.source.media_type};base64,${block.source.data}`,
      })
    }
  }
  text = stripInjectedContext(text)
  if (!text && !imageAttachments?.length) return null
  return { role: 'user', content: text, imageAttachments, parentToolUseId, timestamp }
}

function assistantHistoryRows(obj: z.infer<typeof claudeAssistantLineSchema>, timestamp: number): SessionLoadMessage[] {
  const content = obj.message?.content
  if (!content?.length) return []
  const parentToolUseId = obj.parent_tool_use_id || undefined
  const rows: SessionLoadMessage[] = []
  let thoughtIndex = 0
  for (const block of content) {
    const row = assistantBlockRow(block, parentToolUseId, timestamp, obj.error)
    if (block.type === 'thinking') {
      if (row && obj.uuid) row.messageId = 'thought:' + obj.uuid + ':' + thoughtIndex
      thoughtIndex++
    }
    if (row) rows.push(row)
  }
  if (obj.uuid && !obj.isSidechain && !parentToolUseId && !obj.error && obj.message?.model !== '<synthetic>') {
    const response = rows.findLast((row) => row.role === 'assistant')
    if (response) response.forkPointId = obj.uuid
  }
  return rows
}

function compactBoundaryRow(obj: z.infer<typeof claudeCompactLineSchema>, timestamp: number): SessionLoadMessage {
  const compaction: ContextCompaction = {}
  if (obj.compactMetadata?.trigger) compaction.trigger = obj.compactMetadata.trigger
  if (obj.compactMetadata?.preTokens !== undefined) compaction.preTokens = obj.compactMetadata.preTokens
  if (obj.compactMetadata?.postTokens !== undefined) compaction.postTokens = obj.compactMetadata.postTokens
  return { messageId: obj.uuid, role: 'system', content: '', compaction, timestamp }
}

export function claudeHistoryRows(line: string): SessionLoadMessage[] {
  if (!line || !hasHistoryLineKind(line)) return []
  try {
    const parsed = claudeHistoryLineSchema.safeParse(JSON.parse(line))
    if (!parsed.success) return []
    const obj = parsed.data
    const timestamp = obj.timestamp !== undefined ? new Date(obj.timestamp).getTime() : 0
    if (obj.type === 'user') {
      if (obj.isMeta) return []
      const row = userHistoryRow(obj.message?.content, obj.parent_tool_use_id || undefined, timestamp, obj.toolUseResult)
      return row ? [row] : []
    }
    if (obj.type === 'assistant') return assistantHistoryRows(obj, timestamp)
    if (obj.type === 'attachment') {
      const row = userHistoryRow(obj.attachment.prompt, undefined, timestamp)
      return row ? [row] : []
    }
    return [compactBoundaryRow(obj, timestamp)]
  } catch {
    return []
  }
}

/** Offer the last visible response in each completed turn. A running turn's
 * saved rows may already contain an assistant UUID, but it cannot be forked yet. */
export function claudeForkResponses(messages: SessionLoadMessage[], latestTurnRunning: boolean): SessionLoadMessage[] {
  let sawResponse = latestTurnRunning
  for (let index = messages.length - 1; index >= 0; index--) {
    const message = messages[index]
    if (message.role === 'user' && !message.parentToolUseId) sawResponse = false
    if (!message.forkPointId) continue
    if (sawResponse) {
      const { forkPointId: _forkPointId, ...row } = message
      messages[index] = row
    }
    sawResponse = true
  }
  return messages
}

/** Find the assistant message immediately before the latest real user prompt.
 * Claude's resumeSessionAt option accepts only an assistant SDK message UUID. */
export function findClaudeForkResumeId(lines: string[]): string | null {
  let lastAssistantId: string | null = null
  let resumeId: string | null = null

  for (const line of lines) {
    try {
      const parsed = claudeTranscriptLineSchema.safeParse(JSON.parse(line))
      if (!parsed.success) continue
      const transcriptLine = parsed.data
      if (transcriptLine.isSidechain || transcriptLine.parent_tool_use_id) continue
      if (transcriptLine.type === 'assistant' && transcriptLine.uuid) {
        lastAssistantId = transcriptLine.uuid
        continue
      }
      if (parseJsonlLine(line)?.role === 'user') resumeId = lastAssistantId
    } catch {}
  }

  return resumeId
}
