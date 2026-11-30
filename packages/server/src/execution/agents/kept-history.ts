import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs'
import { open, type FileHandle } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import { historyPageIsFull, historyPageMustCut, startsHistoryTurn, type ProviderHistoryPage, type SessionLoadMessage } from '@solus/contracts/session-history'
import { formatExchangeTag, formatSessionReport } from '@solus/contracts/session-exchange'
import { attributionSchema } from '@solus/contracts/user'
import type { AgentConversationUpdate, NormalizedEvent } from '@solus/contracts/types'
import { createLogger } from '../../logger'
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
    sender.kind === 'agent' || sender.kind === 'automation' ? sender : undefined,
  ).optional(),
  planContent: z.string().optional(),
  planToolUseId: z.string().optional(),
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

/**
 * The transcript rows that Solus keeps for a provider whose own history it
 * does not read: the replay backend, and the ACP backend
 * (docs/plans/antigravity-provider.md §5.4). One JSONL file per provider
 * thread, a row on each line: a turn only appends, so the session cloud copy
 * carries the file as it carries a provider's own (`threadFiles`).
 */
export class KeptHistory {
  private readonly historyPages = new ProviderHistoryPages()

  constructor(private readonly directory: string) {}

  /** The thread's file name, also its name in a session's cloud copy. */
  fileName(threadId: string): string {
    return `${threadId.replace(/[^\w-]/g, '_')}.jsonl`
  }

  /** The thread's file on this host. */
  file(threadId: string): string {
    return join(this.directory, this.fileName(threadId))
  }

  read(threadId: string): SessionLoadMessage[] {
    const file = this.file(threadId)
    return existsSync(file) ? this.readLines(file) : []
  }

  /** A line that does not parse, such as one a crash cut short, is left out; the others still read. */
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

  /** Keep the update in the append-only file and apply it at the original row on read. */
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

  /**
   * Read backwards from a byte boundary in growing chunks (64 KiB to 2 MiB)
   * until `turnLimit` user turns are complete or the page is full at a turn
   * start. Huge turns past `historyPageMustCut` split cleanly at a line
   * boundary. Appending live messages cannot shift an older page's boundary.
   * When `cachePage` is true, revision-validated pages are served from memory.
   */
  async page(threadId: string, turnLimit: number, before?: string, cachePage = false): Promise<ProviderHistoryPage> {
    const filePath = this.file(threadId)
    if (!cachePage) return this.readPageFromDisk(filePath, turnLimit, before)
    const revision = await historyFileRevision(filePath)
    if (!revision) return { messages: [], before: null }
    const key = JSON.stringify([filePath, turnLimit, before])
    const { page } = await this.historyPages.readOrLoad(
      key,
      revision,
      () => historyFileRevision(filePath),
      () => this.readPageFromDisk(filePath, turnLimit, before),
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

/** The rows one turn adds to its session's kept history. */
export class TurnHistory {
  private readonly messages: SessionLoadMessage[] = []
  private readonly tools = new Map<string, SessionLoadMessage>()
  private readonly exchanges = new Map<string, SessionLoadMessage>()
  private text: SessionLoadMessage | null = null
  /** The turn's own prose, which is its result. */
  resultText = ''

  constructor(prompt?: string) {
    if (prompt === undefined) return
    this.messages.push({ role: 'user', content: prompt, timestamp: Date.now() })
  }

  record(event: NormalizedEvent): void {
    if (event.type === 'text_chunk') this.recordText(event)
    else if (event.type === 'assistant_message' && event.parentToolUseId) {
      this.push({ role: 'assistant', content: event.text, parentToolUseId: event.parentToolUseId, timestamp: Date.now() })
    } else if (event.type === 'user_message') {
      this.push({ role: 'user', content: event.text, sender: event.sender, timestamp: Date.now() })
    } else if (event.type === 'agent_conversation_update') this.recordExchange(event.update)
    else if (event.type === 'tool_call') this.recordToolCall(event)
    else if (event.type === 'tool_call_update' || event.type === 'tool_call_complete' || event.type === 'tool_result') this.recordToolProgress(event)
    else if (event.type === 'thinking' && event.state === 'stop' && event.text) this.push({ role: 'reasoning', content: event.text, timestamp: Date.now() })
    else if (event.type === 'plan' && event.planContent.trim()) {
      const row: SessionLoadMessage = { role: 'plan', content: '', planContent: event.planContent, timestamp: Date.now() }
      if (event.planToolUseId) row.planToolUseId = event.planToolUseId
      this.push(row)
    }
  }

  /** Store the same tool receipt that the history projection uses to rebuild an agent card. */
  private recordExchange(update: AgentConversationUpdate): void {
    if (update.phase === 'dispatched') {
      const started = update.origin === 'created'
      const row: SessionLoadMessage = {
        role: 'tool',
        toolId: update.messageId,
        toolName: started ? 'start_sessions' : 'send_session',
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

  /** A row that is not prose: the prose after it starts a new row. */
  private push(row: SessionLoadMessage): void {
    this.text = null
    this.messages.push(row)
  }

  private recordText(event: Extract<NormalizedEvent, { type: 'text_chunk' }>): void {
    // A sub-agent's prose belongs to its own transcript, not this turn's answer.
    if (event.parentToolUseId) return
    this.resultText += event.text
    if (!this.text) {
      this.text = { role: 'assistant', content: '', timestamp: Date.now() }
      this.messages.push(this.text)
    }
    this.text.content += event.text
  }

  private recordToolCall(event: Extract<NormalizedEvent, { type: 'tool_call' }>): void {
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
    // A tool the turn never finished reads as finished once the turn is over.
    for (const [toolId, row] of this.tools) {
      if (row.toolStatus === 'running' && !keepRunning?.has(toolId)) row.toolStatus = 'completed'
    }
    return this.messages
  }
}
