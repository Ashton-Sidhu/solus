import { browserCompletionTitle } from '@solus/client-core/browser-completion'
import { hostNoticeKind, watchNotification } from '@solus/client-core/host-notice'
import { viewedImagePath } from '@solus/client-core/viewed-workspace-image'
import { mcpAppLiveToolName } from '@solus/contracts/mcp-apps'
import { isSessionWorktreeSetup } from '@solus/contracts/setup-card'
import type { AgentExchangeStatus } from '@solus/contracts/types'
import { agentCardStatus } from '../lib/agent-cards'
import { savedTurnItems, type ToolItem, type TranscriptItem } from '../lib/transcript-model'

export type FeedEntry =
  | { readonly type: 'none'; readonly signature: string }
  | { readonly type: 'prompt'; readonly signature: string; readonly isOwn: boolean; readonly isCompactCommand: boolean; readonly hasFailedSend: boolean; readonly hasTime: boolean }
  | { readonly type: 'reply'; readonly signature: string; readonly isStreaming: boolean }
  | { readonly type: 'notification'; readonly signature: string; readonly source: 'browser' | 'monitor' }
  | { readonly type: 'notice' | 'artifact' | 'card'; readonly signature: string }
  | { readonly type: 'compaction'; readonly signature: string; readonly isRunning: boolean }
  | { readonly type: 'tool'; readonly signature: string; readonly status: ToolItem['status']; readonly toolName: string; readonly viewsImage: boolean; readonly hasLiveApp: boolean }
  | { readonly type: 'agent'; readonly signature: string; readonly isLive: boolean }

export interface FeedEntryContext {
  readonly sessionId: string
  isLiveAppHeld?(toolId: string): boolean
}

const NONE: FeedEntry = { type: 'none', signature: 'none' }
const NOTICE: FeedEntry = { type: 'notice', signature: 'notice' }
const ARTIFACT: FeedEntry = { type: 'artifact', signature: 'artifact' }
const CARD: FeedEntry = { type: 'card', signature: 'card' }

const LIVE_AGENT_STATUSES: ReadonlySet<AgentExchangeStatus> = new Set([
  'dispatched', 'queued', 'running', 'answered', 'awaiting_input', 'waiting_for_children', 'rate_limited',
])

export const COMPACT_COMMAND = '/compact'

export function feedEntryOf(item: TranscriptItem, context: FeedEntryContext): FeedEntry {
  switch (item.kind) {
    case 'user': {
      if (item.waitsForTurn && (item.delivery === 'queued' || item.delivery === 'sending')) return NONE
      const hasAttachments = item.attachments.length > 0
      if (!item.sender && !hasAttachments) {
        const saved = savedTurnItems.get(item)
        if ((saved?.type === 'user_message' && saved.notification) || watchNotification(item.text, item.via))
          return { type: 'notification', signature: 'notification:monitor', source: 'monitor' }
      }
      const hasFailedSend = item.delivery === 'failed'
      const text = item.text.trim()
      if (!text && !hasAttachments) return NONE
      const isOwn = !item.sender && !hostNoticeKind({ content: item.text, via: item.via })
      const isCompactCommand = !hasAttachments && text.toLowerCase() === COMPACT_COMMAND
      const hasTime = !!item.timestamp && item.timestamp > 0
      return {
        type: 'prompt', isOwn, isCompactCommand, hasFailedSend, hasTime,
        signature: `prompt:${isOwn}:${isCompactCommand}:${hasFailedSend}:${hasTime}`,
      }
    }
    case 'assistant': {
      if (browserCompletionTitle(item.text)) return { type: 'notification', signature: 'notification:browser', source: 'browser' }
      if (!item.text.trim()) return NONE
      const isStreaming = item.streaming === true
      return { type: 'reply', isStreaming, signature: isStreaming ? 'reply:streaming' : `reply:${item.text.length}` }
    }
    case 'tool': {
      if (item.subagent) {
        const isLive = item.status === 'running'
        return { type: 'agent', isLive, signature: `agent:${isLive}` }
      }
      const viewsImage = !!(item.viewedImagePath ?? viewedImagePath(item.toolName, item.input, item.status))
      const hasLiveApp = !!mcpAppLiveToolName(item.toolName) && (item.status === 'running' || !!context.isLiveAppHeld?.(item.toolId))
      return {
        type: 'tool', status: item.status, toolName: item.toolName, viewsImage, hasLiveApp,
        signature: `tool:${item.status}:${viewsImage}:${hasLiveApp}`,
      }
    }
    case 'agent': {
      const isLive = LIVE_AGENT_STATUSES.has(agentCardStatus(item))
      return { type: 'agent', isLive, signature: `agent:${isLive}` }
    }
    case 'notice':
    case 'fork':
      return NOTICE
    case 'compaction': {
      const isRunning = !!item.compaction.isRunning
      return { type: 'compaction', isRunning, signature: `compaction:${isRunning}` }
    }
    case 'artifact':
      return ARTIFACT
    case 'setup':
      return isSessionWorktreeSetup(item.card, context.sessionId) ? NONE : CARD
    default:
      return CARD
  }
}
