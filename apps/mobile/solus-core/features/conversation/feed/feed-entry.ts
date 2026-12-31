import { browserCompletionParts } from '@solus/client-core/browser-completion'
import { isAgentNotice, isNoReplyNotice, showsActivity } from '@solus/client-core/conversation-notices'
import type { TurnMessage } from '@solus/client-core/conversation-turns'
import { hostNoticeKind, watchNotification } from '@solus/client-core/host-notice'
import { viewedImagePath } from '@solus/client-core/viewed-workspace-image'
import { mcpAppLiveToolName } from '@solus/contracts/mcp-apps'
import { isSessionWorktreeSetup } from '@solus/contracts/setup-card'
import { userKey, type UserId } from '@solus/contracts/user'
import { savedTurnItems, type TranscriptItem } from '../lib/transcript-model'

export interface FeedEntry extends TurnMessage {
  sourceKind: TranscriptItem['kind']
  signature: string
  monitor?: boolean
  isCompactCommand?: boolean
  hasFailedSend?: boolean
  deferred?: boolean
  hasOutputs?: boolean
  viewsImage?: boolean
  hasLiveApp?: boolean
  keepVisible?: boolean
  isCompacting?: boolean
}

export interface FeedEntryContext {
  readonly hasComposer?: boolean
  readonly sessionId: string
  readonly currentUserId?: UserId | null
  isLiveAppHeld?(toolId: string): boolean
}

export const COMPACT_COMMAND = '/compact'

type EntryBase = Pick<FeedEntry, 'id' | 'timestamp' | 'content' | 'sourceKind' | 'signature'>

export function feedEntryOf(item: TranscriptItem, context: FeedEntryContext): FeedEntry | null {
  const id = item.id
  const timestamp = item.kind === 'agent' ? item.startedAt : 'activity' in item ? item.activity.at : item.timestamp ?? 0
  const base: EntryBase = { id, timestamp, content: '', sourceKind: item.kind, signature: item.kind }
  switch (item.kind) {
    case 'user': return promptEntry(item, base)
    case 'plan': return context.hasComposer && item.decision === 'pending' ? null : { ...base, role: 'plan' }
    case 'assistant': {
      if (!item.text.trim()) return null
      const parts = browserCompletionParts(item.text)
      const special = parts ? JSON.stringify(parts) : isNoReplyNotice(item.text)
      return { ...base, role: 'assistant', content: item.text, isStreaming: item.streaming, signature: `reply:${item.streaming || item.text.length}:${special}` }
    }
    case 'tool': return toolEntry(item, base, context)
    case 'agent': return { ...base, role: 'assistant', agentConversationRef: item }
    case 'thought': return { ...base, role: 'system', thoughts: [item.text] }
    case 'review': return { ...base, role: 'assistant', reviewGuideRef: item }
    case 'setup': return isSessionWorktreeSetup(item.card, context.sessionId) ? null : { ...base, role: 'system', keepVisible: true }
    default: return cardEntry(item, base, context)
  }
}

function promptEntry(item: Extract<TranscriptItem, { kind: 'user' }>, base: EntryBase): FeedEntry | null {
  if (item.waitsForTurn && (item.delivery === 'queued' || item.delivery === 'sending')) return null
  const text = item.text.trim()
  if (!text && !item.attachments.length) return null
  if (isAgentNotice(text)) return { ...base, role: 'system', content: text, signature: text }
  const saved = savedTurnItems.get(item)
  const monitor = !item.sender && !item.attachments.length && !!((saved?.type === 'user_message' && saved.notification)
    || watchNotification(text, item.via) || hostNoticeKind({ content: text, via: item.via }) === 'mcp-task')
  const isCompactCommand = !item.attachments.length && text.toLowerCase() === COMPACT_COMMAND
  const { sender, via, author, suggestedBy, promptDelivery } = item
  const hasFailedSend = item.delivery === 'failed'
  return {
    ...base, role: 'user', content: item.text, sender, via, author, suggestedBy, delivery: promptDelivery,
    isCompactCommand, hasFailedSend, monitor,
    signature: `user:${!!sender}:${via}:${monitor}:${isCompactCommand}:${hasFailedSend}:${promptDelivery}:${author && userKey(author.id)}:${suggestedBy && userKey(suggestedBy.id)}`,
  }
}

function toolEntry(item: Extract<TranscriptItem, { kind: 'tool' }>, base: EntryBase, context: FeedEntryContext): FeedEntry {
  const { toolName, status: toolStatus, secretOutcomes, questionAnswer } = item
  const hasOutputs = toolStatus !== 'running' && !!(item.audio?.length || item.leftOut?.length)
  const viewsImage = !!(item.viewedImagePath ?? viewedImagePath(toolName, item.input, toolStatus))
  const hasLiveApp = !!mcpAppLiveToolName(toolName) && (toolStatus === 'running' || !!context.isLiveAppHeld?.(item.toolId))
  return {
    ...base, role: 'tool', deferred: !!item.deferredWork, toolStatus, toolName, questionAnswer, secretOutcomes, hasOutputs, viewsImage, hasLiveApp,
    subMessages: item.subagent ? [] : undefined, toolCompletedAt: item.completedAt,
    signature: `tool:${toolStatus}:${hasOutputs}:${viewsImage}:${hasLiveApp}:${!!secretOutcomes}:${questionAnswer?.questionId}`,
  }
}

function cardEntry(
  item: Exclude<TranscriptItem, { kind: 'user' | 'assistant' | 'tool' | 'agent' | 'thought' | 'review' | 'setup' | 'plan' }>,
  base: EntryBase, context: FeedEntryContext,
): FeedEntry | null {
  if ('activity' in item) return showsActivity(item.activity, context.currentUserId ?? null) ? { ...base, role: 'system', activity: item.activity } : null
  switch (item.kind) {
    case 'answer': return { ...base, role: 'system', questionAnswer: item.answer }
    case 'relay': return { ...base, role: 'system', relay: item.sources, relayJoinsTurn: item.joinsTurn }
    case 'notice': return { ...base, role: 'system', content: item.text }
    case 'compaction': return { ...base, role: 'system', compaction: item.compaction, isCompacting: item.compaction.isRunning, signature: `compaction:${!!item.compaction.isRunning}` }
    case 'inline_html': return { ...base, role: 'assistant', artifact: { kind: 'html' } }
    case 'artifact': return { ...base, role: 'assistant', artifact: { kind: 'html' }, workRef: item }
    case 'document': return { ...base, role: 'assistant', workRef: item }
    case 'automation': return { ...base, role: 'assistant', automationRef: item }
    case 'task': return { ...base, role: 'assistant', taskRef: item }
    case 'image': return { ...base, role: 'assistant', artifact: { kind: 'image', path: item.path } }
    case 'browser_snapshot': return { ...base, role: 'assistant', browserSnapshot: item.snapshot }
    case 'browser_recording': return { ...base, role: 'assistant', browserRecording: item.recording }
    case 'host_question': return { ...base, role: 'system', keepVisible: true }
  }
}
