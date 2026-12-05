import { z } from 'zod'
import type { AgentId } from '@solus/contracts/types'
import type { SessionLoadMessage } from '@solus/contracts/session-history'

const childIdentitySchema = z.object({ agent_thread_id: z.string().min(1).max(200) })

interface SubagentHistorySelection {
  messages: SessionLoadMessage[]
  provider: AgentId
  threadId?: string
}

export function selectSubagentHistory(messages: SessionLoadMessage[], toolId: string, provider: AgentId): SubagentHistorySelection {
  const call = messages.find((message) => message.role === 'tool'
    && message.toolId === toolId
    && (message.isSubagent || message.toolName === 'Task' || message.toolName === 'Agent'))
  if (!call) throw new Error('This subagent does not belong to this session.')
  const children = messages
    .filter((message) => message.parentToolUseId === toolId)
    .map(({ parentToolUseId: _parent, ...child }) => child)
  const sourceProvider = call.sourceProvider ?? provider
  const mayHaveChildThread = sourceProvider === 'codex' && call.subagentType === 'codex' && !!call.toolInput
  if (children.length || !mayHaveChildThread) return { messages: children, provider: sourceProvider }
  try {
    const input = childIdentitySchema.safeParse(JSON.parse(call.toolInput!))
    if (input.success) return { messages: [], provider: 'codex', threadId: input.data.agent_thread_id }
  } catch {
  }
  return { messages: [], provider: sourceProvider }
}
