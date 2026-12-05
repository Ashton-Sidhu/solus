import type { Message } from '@solus/contracts/types'
import type { TimelineTurn } from '@solus/client-core/turn-timeline'
import { isAgentNotice } from '../../../../contexts/workspace/session.utils'

export interface SessionActivity {
  turns: TimelineTurn[]
  toolCallTimes: number[]
  promptIndexes: number[]
  agentMessages: Message[]
}

const PROMPT_PREVIEW_LENGTH = 240

function promptPreview(content: string): string {
  const line = content.replace(/\s+/g, ' ').trim()
  return line.length > PROMPT_PREVIEW_LENGTH ? `${line.slice(0, PROMPT_PREVIEW_LENGTH - 1)}…` : line
}

export function scanSessionActivity(messages: readonly Message[]): SessionActivity {
  const activity: SessionActivity = { turns: [], toolCallTimes: [], promptIndexes: [], agentMessages: [] }
  let turn: TimelineTurn | null = null
  for (let index = 0; index < messages.length; index++) {
    const message = messages[index]
    if ((message.role === 'tool' && message.subMessages) || message.agentConversationRef) activity.agentMessages.push(message)
    if (message.role === 'user' && !isAgentNotice(message.content)) {
      turn = { id: message.id, startedAt: message.timestamp, endedAt: message.timestamp, prompt: promptPreview(message.content) }
      activity.turns.push(turn)
      activity.promptIndexes.push(index)
      continue
    }
    if (!turn) continue
    turn.endedAt = Math.max(turn.endedAt, message.timestamp, message.toolCompletedAt ?? 0)
    if (message.role === 'tool') activity.toolCallTimes.push(message.timestamp)
  }
  return activity
}

export function turnMessages(messages: readonly Message[], activity: SessionActivity, turnIndex: number): Message[] {
  return messages.slice(activity.promptIndexes[turnIndex], activity.promptIndexes[turnIndex + 1])
}
