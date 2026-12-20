import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs'
import { open, type FileHandle } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import { historyPageIsFull, historyPageMustCut, startsHistoryTurn, type ProviderHistoryPage, type SessionLoadMessage } from '@solus/contracts/session-history'
import { formatExchangeTag, formatSessionReport } from '@solus/contracts/session-exchange'
import { attributionSchema } from '@solus/contracts/user'
import type { AgentConversationUpdate, ContextCompaction, NormalizedEvent } from '@solus/contracts/types'
import { createLogger } from '../../logger'
import { OPENING_TURN_LIMIT, OpeningHistory } from './opening-history'
import { historyFileRevision, ProviderHistoryPages } from './history-page-cache'
import {
  buildJsonlAnchor,
  jsonlAnchorCursorSchema,
  LazyPageByteBudget,
  readJsonlTailLines,
  verifyJsonlAnchor,
} from './jsonl-tail-reader'

const log = createLogger('KeptHistory', 'kept-history.ts')

const MAX_CURSOR_UPDATE_BYTES = 8 * 1024

const toolStatusSchema = z.enum(['running', 'completed', 'error'])
const rowSchema = z.object({
  messageId: z.string().optional(),
  role: z.string(),
  content: z.string(),
  timestamp: z.number(),
  toolName: z.string().optional(),
  toolId: z.string().optional(),
  toolInput: z.string().optional(),
  toolStatus: toolStatusSchema.optional(),
  isSubagent: z.boolean().optional(),
  subagentType: z.string().optional(),
  parentToolUseId: z.string().optional(),
  sender: attributionSchema.transform((sender) =>
    sender.kind === 'agent' || sender.kind === 'automation' || sender.kind === 'service' ? sender : undefined,
  ).optional(),
  planContent: z.string().optional(),
  planToolUseId: z.string().optional(),
  compaction: z.object({
    trigger: z.enum(['manual', 'auto']).optional(),
    preTokens: z.number().optional(),
    postTokens: z.number().optional(),
  }).optional(),
  updatesTool: z.literal(true).optional(),
})
type KeptHistoryRow = SessionLoadMessage & { updatesTool?: true }
type ToolUpdateEntry = { content: string; toolStatus: SessionLoadMessage['toolStatus'] }

const cursorSchema = jsonlAnchorCursorSchema.extend({
  updates: z.array(z.tuple([z.string(), z.string(), toolStatusSchema.optional()])).optional(),
})
type KeptCursor = z.infer<typeof cursorSchema>

function estimateRowBytes(row: SessionLoadMessage): number {
  let size = 192 + Buffer.byteLength(row.content)
  if (row.toolInput) size += Buffer.byteLength(row.toolInput)
  if (row.planContent) size += Buffer.byteLength(row.planContent)
  return size
}

function parseHistoryLine(line: string, file: string): KeptHistoryRow | null {
  if (!line.trim()) return null
  try {
    const parsed = rowSchema.safeParse(JSON.parse(line))
    return parsed.success ? parsed.data : null
  } catch {
    log.warn('kept_history_line_unreadable', { file })
    return null
  }
}

function applyBackwardsRow(
  parsed: KeptHistoryRow,
  pendingUpdates: Map<string, ToolUpdateEntry>,
): SessionLoadMessage | null {
  const { updatesTool, ...message } = parsed
  if (updatesTool && message.toolId) {
    const key = `${message.timestamp}:${message.toolId}`
    if (!pendingUpdates.has(key)) pendingUpdates.set(key, { content: message.content, toolStatus: message.toolStatus })
    return null
  }
  if (message.toolStatus === 'running' && message.toolId) {
    const key = `${message.timestamp}:${message.toolId}`
    const update = pendingUpdates.get(key)
    if (update) {
      message.content = update.content
      message.toolStatus = update.toolStatus
      pendingUpdates.delete(key)
    }
  }
  return message
}

function encodeCursor(
  offset: number,
  inode: string,
  anchor: Buffer,
  pendingUpdates: ReadonlyMap<string, ToolUpdateEntry>,
): string {
  const base: KeptCursor = buildJsonlAnchor(offset, inode, anchor)
  if (pendingUpdates.size > 0) {
    const updates: Array<[string, string, SessionLoadMessage['toolStatus']]> = []
    let bytes = 0
    for (const [key, value] of pendingUpdates) {
      const entryBytes = Buffer.byteLength(key) + Buffer.byteLength(value.content) + 32
      if (bytes + entryBytes > MAX_CURSOR_UPDATE_BYTES) break
      updates.push([key, value.content, value.toolStatus])
      bytes += entryBytes
    }
    if (updates.length > 0) base.updates = updates
  }
  return JSON.stringify(base)
}

export class KeptHistory {
  private readonly historyPages = new ProviderHistoryPages()

  constructor(private readonly directory: string) {}

  fileName(threadId: string): string {
    return `${threadId.replace(/[^\w-]/g, '_')}.jsonl`
  }

  file(threadId: string): string {
    return join(this.directory, this.fileName(threadId))
  }

  read(threadId: string): SessionLoadMessage[] {
    const file = this.file(threadId)
    return existsSync(file) ? this.readLines(file) : []
  }

  private readLines(file: string): SessionLoadMessage[] {
    const rows: SessionLoadMessage[] = []
    const runningTools = new Map<string, SessionLoadMessage>()
    for (const line of readFileSync(file, 'utf8').split('\n')) {
      const parsed = parseHistoryLine(line, file)
      if (!parsed) continue
      const { updatesTool, ...message } = parsed
      if (updatesTool && message.toolId) {
        const key = `${message.timestamp}:${message.toolId}`
        const earlier = runningTools.get(key)
        if (earlier) {
          earlier.content = message.content
          earlier.toolStatus = message.toolStatus
        }
        runningTools.delete(key)
      } else {
        rows.push(message)
        if (message.toolStatus === 'running' && message.toolId) {
          runningTools.set(`${message.timestamp}:${message.toolId}`, message)
        }
      }
    }
    return rows
  }

  append(threadId: string, rows: KeptHistoryRow[]): void {
    try {
      mkdirSync(this.directory, { recursive: true })
      const lines = rows.map((row) => `${JSON.stringify(row)}\n`).join('')
      appendFileSync(this.file(threadId), lines)
    } catch (error) {
      log.warn('kept_history_write_failed', { error: error instanceof Error ? error.message : String(error) })
    }
  }

  appendToolUpdate(threadId: string, row: SessionLoadMessage): void {
    this.append(threadId, [{ ...row, role: 'tool_result', updatesTool: true }])
  }

  load(threadId: string, limit?: number): SessionLoadMessage[] {
    const rows = this.read(threadId)
    return limit === undefined ? rows : rows.slice(-limit)
  }

  firstTurn(threadId: string): SessionLoadMessage[] {
    const rows = this.read(threadId)
    const first = rows.findIndex(startsHistoryTurn)
    const second = first < 0 ? -1 : rows.findIndex((row, index) => index > first && startsHistoryTurn(row))
    return second < 0 ? rows : rows.slice(0, second)
  }

  async page(threadId: string, turnLimit: number, before?: string, cachePage = false): Promise<ProviderHistoryPage> {
    const filePath = this.file(threadId)
    if (!cachePage) return this.readPageFromDisk(filePath, turnLimit, before)
    const revision = await historyFileRevision(filePath)
    if (!revision) return { messages: [], before: null }
    const key = JSON.stringify([filePath, turnLimit, before])
    const limits = turnLimit > 5 ? [5, turnLimit] : [turnLimit]
    const { page } = await this.historyPages.readOrLoad(
      key,
      revision,
      () => historyFileRevision(filePath),
      async () => {
        if (before !== undefined || turnLimit === 1) return this.readPageFromDisk(filePath, turnLimit, before)
        const pages = await this.readPagesFromDisk(filePath, limits)
        if (limits.length > 1 && await historyFileRevision(filePath) === revision) {
          for (const [limit, loadedPage] of pages) {
            if (limit !== turnLimit) this.historyPages.save(JSON.stringify([filePath, limit, undefined]), revision, loadedPage)
          }
        }
        return pages.get(turnLimit) ?? { messages: [], before: null }
      },
    )
    return page
  }

  private async openHistoryFile(filePath: string): Promise<FileHandle | null> {
    try {
      return await open(filePath, 'r')
    } catch (error) {
      if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return null
      throw error
    }
  }

  private async readPagesFromDisk(filePath: string, turnLimits: readonly number[]): Promise<Map<number, ProviderHistoryPage>> {
    const sortedLimits = [...new Set(turnLimits.filter((limit) => limit > 0))].sort((a, b) => a - b)
    if (!sortedLimits.length) return new Map()
    const file = await this.openHistoryFile(filePath)
    if (!file) return new Map(sortedLimits.map((limit) => [limit, { messages: [], before: null }]))
    try {
      const stat = await file.stat()
      const inode = String(stat.ino)
      const pendingUpdates = new Map<string, ToolUpdateEntry>()
      const reversed: SessionLoadMessage[] = []
      const budget = new LazyPageByteBudget(estimateRowBytes)
      const window = new OpeningHistory()
      const snapshots = new Map<number, { count: number; before: string | null }>()
      let nextLimitIndex = 0
      let turns = 0

      await readJsonlTailLines(file, stat.size, (entry) => {
        const parsed = parseHistoryLine(entry.bytes.toString('utf8'), filePath)
        if (!parsed) return false
        const message = applyBackwardsRow(parsed, pendingUpdates)
        if (!message) return false
        reversed.push(message)
        window.add(message)
        const bytes = budget.add(message)
        const startsTurn = startsHistoryTurn(message)
        if (startsTurn) turns += 1
        const fullOnTurn = startsTurn && historyPageIsFull(reversed.length, bytes)
        const mustStop = historyPageMustCut(reversed.length, bytes)
        const openingEnds = pendingUpdates.size === 0 && window.full(reversed.length, stat.size - entry.offset, startsTurn)
        let computedCursor: string | null | undefined
        while (nextLimitIndex < sortedLimits.length) {
          const limit = sortedLimits[nextLimitIndex]!
          const pageEnds = (startsTurn && turns >= limit) || fullOnTurn || (openingEnds && limit <= OPENING_TURN_LIMIT)
          if (!pageEnds && !mustStop) break
          if (computedCursor === undefined) {
            computedCursor = entry.offset > 0 ? encodeCursor(entry.offset, inode, entry.bytes, pendingUpdates) : null
          }
          snapshots.set(limit, { count: reversed.length, before: computedCursor })
          nextLimitIndex++
        }
        return nextLimitIndex >= sortedLimits.length
      })

      const pages = new Map<number, ProviderHistoryPage>()
      const clonesRows = sortedLimits.length > 1
      for (const limit of sortedLimits) {
        const snapshot = snapshots.get(limit) ?? { count: reversed.length, before: null }
        const ordered = reversed.slice(0, snapshot.count).reverse()
        pages.set(limit, {
          messages: clonesRows ? ordered.map((row) => ({ ...row })) : ordered,
          before: snapshot.before,
        })
      }
      return pages
    } finally {
      await file.close()
    }
  }

  private async readPageFromDisk(filePath: string, turnLimit: number, before?: string): Promise<ProviderHistoryPage> {
    const file = await this.openHistoryFile(filePath)
    if (!file) return { messages: [], before: null }
    try {
      const stat = await file.stat()
      const inode = String(stat.ino)
      const cursor = before ? cursorSchema.parse(JSON.parse(before)) : null
      if (cursor) await verifyJsonlAnchor(file, cursor, inode, stat.size)
      const pendingUpdates = new Map<string, ToolUpdateEntry>(
        cursor?.updates?.map(([key, content, toolStatus]) => [key, { content, toolStatus }]) ?? [],
      )
      const reversed: SessionLoadMessage[] = []
      const budget = new LazyPageByteBudget(estimateRowBytes)
      let turns = 0
      let firstLineOffset = cursor?.offset ?? stat.size
      let firstLineAnchor: Buffer | null = null

      await readJsonlTailLines(file, cursor?.offset ?? stat.size, (entry) => {
        const parsed = parseHistoryLine(entry.bytes.toString('utf8'), filePath)
        if (!parsed) return false
        const message = applyBackwardsRow(parsed, pendingUpdates)
        if (!message) return false
        reversed.push(message)
        firstLineOffset = entry.offset
        firstLineAnchor = entry.bytes
        const bytes = budget.add(message)
        if (startsHistoryTurn(message)) {
          turns += 1
          return turns >= turnLimit || historyPageIsFull(reversed.length, bytes)
        }
        return historyPageMustCut(reversed.length, bytes)
      })

      reversed.reverse()
      const nextBefore = firstLineOffset > 0 && firstLineAnchor
        ? encodeCursor(firstLineOffset, inode, firstLineAnchor, pendingUpdates)
        : null
      return { messages: reversed, before: nextBefore }
    } finally {
      await file.close()
    }
  }
}

export class TurnHistory {
  private readonly messages: SessionLoadMessage[] = []
  private readonly tools = new Map<string, SessionLoadMessage>()
  private readonly exchanges = new Map<string, SessionLoadMessage>()
  private text: SessionLoadMessage | null = null
  resultText = ''

  constructor(prompt?: string) {
    if (prompt === undefined) return
    this.messages.push({ role: 'user', content: prompt, timestamp: Date.now() })
  }

  record(event: NormalizedEvent): void {
    if (event.type === 'text_chunk') this.recordText(event)
    else if (event.type === 'assistant_message' && event.parentToolUseId) {
      this.push({ role: 'assistant', messageId: event.messageId, content: event.text, parentToolUseId: event.parentToolUseId, timestamp: Date.now() })
    } else if (event.type === 'user_message') {
      this.push({ role: 'user', content: event.text, sender: event.sender, timestamp: Date.now() })
    } else if (event.type === 'agent_conversation_update') this.recordExchange(event.update)
    else if (event.type === 'tool_call') this.recordToolCall(event)
    else if (event.type === 'tool_call_update' || event.type === 'tool_call_complete' || event.type === 'tool_result') this.recordToolProgress(event)
    else if (event.type === 'thinking') this.recordThought(event)
    else if (event.type === 'context_compaction') this.recordCompaction(event)
    else if (event.type === 'error') this.push({ role: 'system', content: `Error: ${event.message}`, timestamp: Date.now() })
    else if (event.type === 'plan' && event.planContent.trim()) {
      const row: SessionLoadMessage = { role: 'plan', content: '', planContent: event.planContent, timestamp: Date.now() }
      if (event.planToolUseId) row.planToolUseId = event.planToolUseId
      this.push(row)
    }
  }

  private recordExchange(update: AgentConversationUpdate): void {
    if (update.phase === 'dispatched') {
      const started = update.origin === 'created'
      const row: SessionLoadMessage = {
        role: 'tool',
        toolId: update.messageId,
        toolName: started ? 'solus_session_start' : 'solus_session_send',
        toolStatus: 'completed',
        toolInput: JSON.stringify(started
          ? { sessions: [{ title: update.title, prompt: update.prompt, agent_provider: update.provider }] }
          : { session_id: update.sessionId, message: update.prompt }),
        content: formatExchangeTag({
          messageId: update.messageId,
          sessionId: update.sessionId,
          provider: update.provider,
          serverId: update.serverId,
          item: started ? 0 : undefined,
        }),
        timestamp: update.dispatchedAt,
      }
      this.exchanges.set(update.messageId, row)
      this.push(row)
    } else if (update.phase === 'settled') {
      const row = this.exchanges.get(update.messageId)
      if (!row) return
      row.content += '\n\n' + formatSessionReport({
        messageId: update.messageId,
        sessionId: update.sessionId,
        status: update.status,
        durationMs: update.durationMs,
        outputs: update.outputs ?? [],
        reply: update.replyText,
      })
      this.exchanges.delete(update.messageId)
    }
  }

  private recordThought(event: Extract<NormalizedEvent, { type: 'thinking' }>): void {
    if (event.state !== 'stop' || !event.text) return
    this.push({ role: 'reasoning', content: event.text, timestamp: Date.now(), ...(event.parentToolUseId && { parentToolUseId: event.parentToolUseId }) })
  }

  private recordCompaction(event: Extract<NormalizedEvent, { type: 'context_compaction' }>): void {
    if (event.state !== 'stop' || event.failed) return
    const compaction: ContextCompaction = {}
    if (event.trigger) compaction.trigger = event.trigger
    if (event.preTokens !== undefined) compaction.preTokens = event.preTokens
    if (event.postTokens !== undefined) compaction.postTokens = event.postTokens
    this.push({ role: 'system', content: '', compaction, timestamp: Date.now() })
  }

  private push(row: SessionLoadMessage): void {
    this.text = null
    this.messages.push(row)
  }

  private recordText(event: Extract<NormalizedEvent, { type: 'text_chunk' }>): void {
    if (event.parentToolUseId) return
    this.resultText += event.text
    if (event.messageId !== this.text?.messageId) {
      this.text = event.messageId
        ? this.messages.findLast(row => row.role === 'assistant' && row.messageId === event.messageId) ?? null
        : null
    }
    if (!this.text) {
      this.text = { role: 'assistant', messageId: event.messageId, content: '', timestamp: Date.now() }
      this.messages.push(this.text)
    }
    this.text.content += event.text
  }

  private recordToolCall(event: Extract<NormalizedEvent, { type: 'tool_call' }>): void {
    const launch = event.isSubagent ? this.tools.get(event.toolId) : undefined
    if (launch) {
      launch.isSubagent = true
      launch.toolName = event.toolName
      launch.toolStatus = 'running'
      if (event.subagentType) launch.subagentType = event.subagentType
      if (event.toolInput !== undefined) launch.toolInput = event.toolInput
      return
    }
    const row: SessionLoadMessage = { role: 'tool', content: event.content ?? '', toolName: event.toolName, toolId: event.toolId, toolStatus: 'running', timestamp: Date.now() }
    if (event.toolInput !== undefined) row.toolInput = event.toolInput
    if (event.parentToolUseId) row.parentToolUseId = event.parentToolUseId
    if (event.isSubagent) row.isSubagent = true
    if (event.subagentType) row.subagentType = event.subagentType
    this.tools.set(event.toolId, row)
    this.push(row)
  }

  private recordToolProgress(event: Extract<NormalizedEvent, { type: 'tool_call_update' | 'tool_call_complete' | 'tool_result' }>): void {
    const toolId = event.type === 'tool_result' ? event.toolUseId : event.toolId
    const row = toolId ? this.tools.get(toolId) : undefined
    if (!row) return
    if (event.type === 'tool_result') {
      if (event.isAsyncLaunch && !event.isError) return
      row.content = event.content
      row.toolStatus = event.isError ? 'error' : 'completed'
      return
    }
    if (event.toolInput !== undefined) row.toolInput = event.toolInput
    if (event.type === 'tool_call_update' && event.content !== undefined) row.content += event.content
    if (event.type === 'tool_call_complete' && event.outcome) row.toolStatus = event.outcome.status === 'failed' ? 'error' : 'completed'
  }

  rows(keepRunning?: ReadonlySet<string>): SessionLoadMessage[] {
    for (const [toolId, row] of this.tools) {
      if (row.toolStatus === 'running' && !keepRunning?.has(toolId)) row.toolStatus = 'completed'
    }
    return this.messages
  }
}
