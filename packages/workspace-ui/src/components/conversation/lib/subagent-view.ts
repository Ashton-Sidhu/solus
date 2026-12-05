import type { Message } from '@solus/contracts/types'
import { parseSubagentInput, subagentInputText } from '@solus/contracts/subagent-input'
import { subagentState } from './subagent-group'


export function reportText(message: Message): string {
  if (subagentState(message) === 'running') return ''

  const result = message.report?.trim()
  if (result) return result
  return (message.subMessages ?? [])
    .findLast((m) => m.role === 'assistant' && m.content.trim())
    ?.content.trim() ?? ''
}

export function subagentConversation(message: Message): Message[] {
  const subs = message.subMessages ?? []
  const messages: Message[] = []
  const brief = subagentInputText(parseSubagentInput(message.toolInput)).trim()
  if (brief && !subs.some((m) => m.role === 'user')) {
    messages.push({ id: `${message.id}:brief`, role: 'user', content: brief, timestamp: message.timestamp })
  }
  messages.push(...subs)
  const report = reportText(message)
  const lastProse = subs.findLast((m) => m.role === 'assistant' && m.content.trim())?.content.trim()
  if (report && report !== lastProse) {
    messages.push({
      id: `${message.id}:report`,
      role: 'assistant',
      content: report,
      timestamp: message.toolCompletedAt ?? message.timestamp,
    })
  }
  return messages
}
