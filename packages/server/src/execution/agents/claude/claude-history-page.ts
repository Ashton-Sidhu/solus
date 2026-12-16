import { withClaudeForkedSkills } from './claude-forked-skills'
import { routeClaudeTaskReplies } from './claude-subagent-protocol'
import { createReadStream } from 'node:fs'
import { open } from 'node:fs/promises'
import { createInterface } from 'node:readline'
import { historyPageIsFull, historyPageMustCut, startsHistoryTurn, type ProviderHistoryPage, type SessionLoadMessage } from '@solus/contracts/session-history'
import { OPENING_TURN_LIMIT, OpeningHistory } from '../opening-history'
import { claudeHistoryRows } from './claude-session-helpers'
import {
  buildJsonlAnchor,
  JSONL_TAIL_FIRST_BLOCK_BYTES,
  jsonlAnchorCursorSchema,
  LazyPageByteBudget,
  readJsonlTailLines,
  verifyJsonlAnchor,
} from '../jsonl-tail-reader'

const TURN_READ_BYTES = 16 * 1024 * 1024

function estimateRowBytes(row: SessionLoadMessage): number {
  if (row.imageAttachments?.length || row.toolImages?.length || row.toolAudio?.length || row.questionAnswer) {
    return Buffer.byteLength(JSON.stringify(row))
  }
  let size = 256 + Buffer.byteLength(row.content)
  if (row.toolInput) size += Buffer.byteLength(row.toolInput)
  if (row.planContent) size += Buffer.byteLength(row.planContent)
  return size
}

export async function loadClaudeHistoryPages(filePath: string, turnLimits: readonly number[], opening = true): Promise<Map<number, ProviderHistoryPage>> {
  const sortedLimits = [...new Set(turnLimits.filter((limit) => limit > 0))].sort((a, b) => a - b)
  if (!sortedLimits.length) return new Map()
  const file = await open(filePath, 'r')
  try {
    const stat = await file.stat()
    const inode = String(stat.ino)
    const messages: SessionLoadMessage[] = []
    const budget = new LazyPageByteBudget(estimateRowBytes)
    const window = opening ? new OpeningHistory() : null
    const snapshots = new Map<number, { count: number; before: string | null }>()
    let nextLimitIndex = 0
    let turns = 0
    let lineBytes = 0
    let bytes = 0

    await readJsonlTailLines(file, stat.size, (line) => {
      lineBytes += line.bytes.length
      const rows = claudeHistoryRows(line.bytes.toString('utf8'))
      if (!rows.length) return false
      for (const row of rows.reverse()) {
        messages.push(row)
        window?.add(row)
        bytes = budget.add(row)
      }
      const startsTurn = rows.some(startsHistoryTurn)
      if (startsTurn) turns++
      const fullOnTurn = startsTurn && historyPageIsFull(messages.length, bytes)
      const mustStop = historyPageMustCut(messages.length, bytes) || lineBytes >= TURN_READ_BYTES
      const openingEnds = window?.full(messages.length, lineBytes, startsTurn) === true
      let computedAnchor: string | null | undefined
      while (nextLimitIndex < sortedLimits.length) {
        const limit = sortedLimits[nextLimitIndex]!
        const pageEnds = (startsTurn && turns >= limit) || fullOnTurn || (openingEnds && limit <= OPENING_TURN_LIMIT)
        if (!pageEnds && !mustStop) break
        if (computedAnchor === undefined) {
          computedAnchor = line.offset > 0 ? JSON.stringify(buildJsonlAnchor(line.offset, inode, line.bytes)) : null
        }
        snapshots.set(limit, { count: messages.length, before: computedAnchor })
        nextLimitIndex++
      }
      return nextLimitIndex >= sortedLimits.length
    })

    const pages = new Map<number, ProviderHistoryPage>()
    const clonesRows = sortedLimits.length > 1
    for (const limit of sortedLimits) {
      const snapshot = snapshots.get(limit) ?? { count: messages.length, before: null }
      const ordered = messages.slice(0, snapshot.count).reverse()
      const rows = clonesRows ? ordered.map((row) => ({ ...row })) : ordered
      pages.set(limit, {
        messages: withClaudeForkedSkills(filePath, routeClaudeTaskReplies(rows), undefined),
        before: snapshot.before,
      })
    }
    return pages
  } finally {
    await file.close()
  }
}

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
