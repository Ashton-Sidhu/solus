import { createHash } from 'node:crypto'
import { isArtifactRenderTool } from '@solus/contracts/agent-tools'
import { orchestrationToolOf } from '@solus/contracts/session-exchange'
import { startsHistoryTurn, type SessionHistoryPage, type SessionHistoryPageRequest, type WireSessionLoadMessage } from '@solus/contracts/session-history'
import { isSubagentTool } from './result-projection'

type Row = WireSessionLoadMessage

function hasCard(row: Row): boolean {
  return !!(row.activity || row.parentToolUseId || row.compaction || row.questionAnswer || row.questionResult ||
      row.toolImages?.length || row.toolAudio?.length || row.toolLeftOut?.length || row.secretOutcomes ||
      row.agentConversationResults || row.artifactWorkRef || row.report || row.status === 'error' ||
      row.toolStatus === 'running' || row.toolStatus === 'error')
}

function plainStep(row: Row): boolean {
  if (hasCard(row)) return false
  if (row.role === 'reasoning' || row.role === 'tool_result') return true
  const name = row.toolName
  return row.role === 'tool' && !!row.toolId && !!name && !isSubagentTool(row) && !isArtifactRenderTool(name)
    && !orchestrationToolOf(name) && !/(?:ImageGeneration|create_work|update_work|automations?|AskUserQuestion|request_user_input)$/.test(name)
}

function replyIndex(rows: Row[], start: number): number {
  let reply = -1
  for (let i = start + 1; i < rows.length && !startsHistoryTurn(rows[i]!); i++) {
    const row = rows[i]!
    if (row.role === 'assistant' && !row.parentToolUseId) reply = i
  }
  return reply
}

// Keep card-producing rows and the final response in the timeline. Each contiguous run
// of ordinary work can be restored in place without remounting either neighbour.
export function projectConversationTurns(
  page: SessionHistoryPage,
  request: Pick<SessionHistoryPageRequest, 'turnLimit' | 'before'>,
) {
  const rows = page.messages
  const visible: Row[] = []
  const details = new Map<string, Row[]>()
  let bytes = 0
  const linked = new Map<string, number>()
  for (const [i, row] of rows.entries()) {
    if (row.parentToolUseId) linked.set(row.parentToolUseId, -1)
    if (row.toolResultForId) linked.set(row.toolResultForId, linked.has(row.toolResultForId) ? -1 : i)
  }
  let lastReply = -1
  for (let i = 0; i < rows.length;) {
    const row = rows[i]!
    if (startsHistoryTurn(row)) lastReply = replyIndex(rows, i)
    if (i >= lastReply || !plainStep(row)) {
      visible.push(row)
      i++
      continue
    }
    const start = i
    let tools = 0
    let completedAt = row.timestamp
    const calls = new Set<string>()
    while (i < lastReply && plainStep(rows[i]!)) {
      const step = rows[i]!
      if (step.role === 'tool' && step.toolId) {
        calls.add(step.toolId)
        tools++
      }
      completedAt = Math.max(completedAt, step.timestamp)
      i++
    }
    const work = rows.slice(start, i)
    if (!tools || work.some(step => step.role === 'tool_result' && !calls.has(step.toolResultForId ?? '')) ||
        [...calls].some(id => { const at = linked.get(id); return at !== undefined && (at < start || at >= i) })) {
      visible.push(...work)
      continue
    }
    const serialized = JSON.stringify(work)
    const key = createHash('sha256').update(serialized).digest('hex')
    bytes += Buffer.byteLength(serialized) + work.length * 192
    details.set(key, work)
    const id = 'work:' + key
    visible.push({
      role: 'tool', messageId: id, toolId: id, toolName: 'Work', content: '', timestamp: row.timestamp,
      deferredWork: { key, count: tools, before: request.before, turnLimit: request.turnLimit, completedAt },
    })
  }
  page.messages = visible
  return { details, bytes }
}

export type HistoryWorkIndex = ReturnType<typeof projectConversationTurns>

export function selectWork(index: HistoryWorkIndex, keys: string[], before: string | null): SessionHistoryPage {
  const workDetails: Record<string, Row[]> = {}
  for (const key of keys) {
    const rows = index.details.get(key)
    if (rows) workDetails[key] = rows
  }
  return { messages: [], before, workDetails }
}
