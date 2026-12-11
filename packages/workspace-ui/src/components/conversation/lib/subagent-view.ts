import type { Message } from '@solus/contracts/types'
import { parseSubagentInput, subagentInputText } from '@solus/contracts/subagent-input'
import { subagentState } from './subagent-group'

export function findSubagentCall(messages: readonly Message[], call: { toolId?: string; messageId?: string }): Message | undefined {
  const direct = messages.findLast((message) => call.toolId ? message.toolId === call.toolId : message.id === call.messageId)
  if (direct) return direct
  for (let index = messages.length - 1; index >= 0; index--) {
    const children = messages[index].subMessages
    const nested = children?.length ? findSubagentCall(children, call) : undefined
    if (nested) return nested
  }
  return undefined
}

export function subagentBrief(call: Message): Message | null {
  const brief = subagentInputText(parseSubagentInput(call.toolInput)).trim()
  return brief ? { id: `${call.id}:brief`, role: 'user', content: brief, timestamp: call.timestamp } : null
}

export function subagentReport(call: Message, children: readonly Message[]): Message | null {
  if (subagentState(call) === 'running') return null
  const report = call.report?.trim()
  if (!report) return null
  const lastProse = children.findLast((message) => message.role === 'assistant' && message.content.trim())?.content.trim()
  if (report === lastProse) return null
  return { id: `${call.id}:report`, role: 'assistant', content: report, timestamp: call.toolCompletedAt ?? call.timestamp }
}

export function subagentConversation(brief: Message | null, children: readonly Message[], report: Message | null): Message[] {
  const messages: Message[] = brief && !children.some((message) => message.role === 'user') ? [brief] : []
  for (const child of children) messages.push(child)
  if (report) messages.push(report)
  return messages
}
