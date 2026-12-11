import type { WireSessionLoadMessage } from '@solus/contracts/session-history'
import type { Message } from '@solus/contracts/types'
import { subagentFields } from '../../../contexts/workspace/session.utils'

export function providerSubagentMessages(rows: WireSessionLoadMessage[]): Message[] {
  const messages: Message[] = []
  const tools = new Map<string, Message>()
  const fallbackIds = new Map<string, number>()
  const idOf = (row: WireSessionLoadMessage): string => {
    if (row.messageId) return row.messageId
    const id = `child:${row.role}:${row.toolId ?? row.timestamp}`
    const repeats = fallbackIds.get(id) ?? 0
    fallbackIds.set(id, repeats + 1)
    return repeats ? `${id}:${repeats}` : id
  }
  for (const row of rows) {
    if (row.role === 'tool_result') {
      const tool = row.toolResultForId ? tools.get(row.toolResultForId) : undefined
      if (tool) {
        tool.toolStatus = row.status === 'error' ? 'error' : 'completed'
        tool.toolCompletedAt = row.timestamp
        tool.report = row.report
        tool.errorHead = row.errorHead
        tool.contentBytes = row.contentBytes
      }
      continue
    }
    if (row.role === 'reasoning') {
      const thought = row.content.trim()
      if (thought) messages.push({ id: idOf(row), role: 'system', content: '', thoughts: [thought], timestamp: row.timestamp })
      continue
    }
    if (row.role !== 'user' && row.role !== 'assistant' && row.role !== 'tool' && row.role !== 'system' && row.role !== 'plan') continue
    const message: Message = {
      id: idOf(row),
      role: row.role,
      content: row.content,
      timestamp: row.timestamp,
      toolName: row.toolName,
      toolId: row.toolId,
      toolInput: row.toolInput,
      toolStatus: row.toolStatus,
      report: row.report,
      errorHead: row.errorHead,
      contentBytes: row.contentBytes,
      ...subagentFields(row),
    }
    messages.push(message)
    if (row.toolId) tools.set(row.toolId, message)
  }
  return messages
}
