import { withClaudeForkedSkills } from './claude-forked-skills'
import { routeClaudeTaskReplies } from './claude-subagent-protocol'
import { createReadStream } from 'node:fs'
import { open } from 'node:fs/promises'
import { createInterface } from 'node:readline'
import { historyPageIsFull, historyPageMustCut, startsHistoryTurn, type ProviderHistoryPage, type SessionLoadMessage } from '@solus/contracts/session-history'
import { claudeHistoryRows } from './claude-session-helpers'
import {
  buildJsonlAnchor,
  JSONL_TAIL_FIRST_BLOCK_BYTES,
  jsonlAnchorCursorSchema,
  LazyPageByteBudget,
  readJsonlTailLines,
  verifyJsonlAnchor,
} from '../jsonl-tail-reader'

/** Stored bytes one page may read inside a turn. Tool output the transcript
 *  does not return can make a line far larger than its row. */
const TURN_READ_BYTES = 16 * 1024 * 1024

/** Fast conservative upper bound for a row's serialized byte size without allocating JSON. */
function estimateRowBytes(row: SessionLoadMessage): number {
  if (row.imageAttachments?.length || row.toolImages?.length || row.toolAudio?.length || row.questionAnswer) {
    return Buffer.byteLength(JSON.stringify(row))
  }
  let size = 256 + Buffer.byteLength(row.content)
  if (row.toolInput) size += Buffer.byteLength(row.toolInput)
  if (row.planContent) size += Buffer.byteLength(row.planContent)
  return size
}

/** Read backwards from a byte boundary, decoding only complete UTF-8 lines,
 * until `turnLimit` user turns are complete or the page is full at a turn
 * start; then the cursor is the line the page starts at. A turn past the hard
 * budget, or past `TURN_READ_BYTES` read, is cut inside. Appending live
 * messages cannot shift an older page's boundary. */
export async function loadClaudeHistoryPage(filePath: string, turnLimit: number, before?: string): Promise<ProviderHistoryPage> {
  const file = await open(filePath, 'r')
  try {
    const stat = await file.stat()
    const inode = String(stat.ino)
    const cursor = before ? jsonlAnchorCursorSchema.parse(JSON.parse(before)) : null
    const beforeTime = cursor
      ? claudeHistoryRows((await verifyJsonlAnchor(file, cursor, inode, stat.size)).toString('utf8'))[0]?.timestamp
      : undefined
    const messages: SessionLoadMessage[] = []
    const budget = new LazyPageByteBudget(estimateRowBytes)
    let turns = 0
    let lineBytes = 0
    let bytes = 0
    let nextBefore: string | null = null

    await readJsonlTailLines(file, cursor?.offset ?? stat.size, (line) => {
      lineBytes += line.bytes.length
      const rows = claudeHistoryRows(line.bytes.toString('utf8'))
      if (!rows.length) return false
      for (const row of rows.reverse()) {
        messages.push(row)
        bytes = budget.add(row)
      }
      const pageEnds = rows.some(startsHistoryTurn) && (++turns >= turnLimit || historyPageIsFull(messages.length, bytes))
      if (pageEnds || historyPageMustCut(messages.length, bytes) || lineBytes >= TURN_READ_BYTES) {
        nextBefore = line.offset > 0 ? JSON.stringify(buildJsonlAnchor(line.offset, inode, line.bytes)) : null
        return true
      }
      return false
    })

    return {
      messages: withClaudeForkedSkills(filePath, routeClaudeTaskReplies(messages.reverse()), beforeTime),
      before: nextBefore,
    }
  } finally {
    await file.close()
  }
}

/** The rows from the start of the file through its first turn. Lines are read
 *  forward and the read stops where the second turn starts, so the rest of the
 *  file is never parsed. */
export async function loadClaudeFirstTurn(filePath: string): Promise<SessionLoadMessage[]> {
  const input = createReadStream(filePath, { highWaterMark: JSONL_TAIL_FIRST_BLOCK_BYTES })
  const lines = createInterface({ input, crlfDelay: Infinity })
  const messages: SessionLoadMessage[] = []
  let turnStarted = false
  let beforeTime: number | undefined
  try {
    for await (const line of lines) {
      const rows = claudeHistoryRows(line)
      const prompt = rows.find(startsHistoryTurn)
      if (prompt) {
        if (turnStarted) {
          beforeTime = prompt.timestamp
          break
        }
        turnStarted = true
      }
      for (const row of rows) messages.push(row)
    }
  } finally {
    lines.close()
    input.destroy()
  }
  return withClaudeForkedSkills(filePath, routeClaudeTaskReplies(messages), beforeTime)
}
