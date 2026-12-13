import type { BackgroundCommandWake } from '@solus/client-core/background-command-wake'
import type { BrowserRecordingRef, BrowserSnapshotRef } from '@solus/contracts/browser-types'
import type { ReviewGuideTarget } from '@solus/contracts/review'
import type { ReviewState } from './direct-review'
import type { Activity, WorktreeOfferResolution } from '@solus/contracts/activity'
import type { McpAppReference } from '@solus/contracts/mcp-apps'
import type { User } from '@solus/contracts/user'
import type { AutomationTrigger, ContextCompaction, PermissionOption, PromptDelivery, PromptSender, PromptVia, QuestionAnswer, StatusCardState, WorkType } from '@solus/contracts/types'
import type { WireSessionLoadMessage } from '@solus/contracts/session-history'
import type { RelaySource, UpdateLine } from '@solus/contracts/session-exchange'
import type { AgentItem } from './agent-cards'
import type { MessageAttachment } from './message-attachments'
import type { ArtifactRender } from './artifacts'
import type { AgentSwitch } from './provider-handoff'
import type { PendingQuestion } from './pending-requests'
import type { ToolItem } from './tool-item'

export const savedTurnItems = new WeakMap<TranscriptItem, NonNullable<WireSessionLoadMessage['turnItem']>>()

export type Delivery = 'sending' | 'queued' | 'sent' | 'failed'

export type TranscriptItem = TranscriptContent & { timestamp?: number }

type TranscriptContent =
  | { kind: 'review'; id: string; target: ReviewGuideTarget; state: ReviewState }
  | { kind: 'thought'; id: string; text: string }
  | { kind: 'answer'; id: string; answer: QuestionAnswer }
  | { kind: 'relay'; id: string; sources: RelaySource[] }
  | { kind: 'update'; id: string; line: UpdateLine }
  | { kind: 'inline_html'; id: string; html: string; title: string }
  | { kind: 'document'; id: string; workId: string; workType: WorkType; title: string; contentVersion?: number; content?: string }
  | { kind: 'automation'; id: string; automationId?: string; name: string; trigger?: AutomationTrigger; enabled?: boolean }
  | { kind: 'task'; id: string; issueId: string; title: string; url: string | null }
  | { kind: 'activity'; id: string; activity: Activity }
  | { kind: 'user'; id: string; text: string; promptDelivery?: PromptDelivery; sender?: PromptSender; author?: User; suggestedBy?: User; via?: PromptVia; timestamp?: number; sourceSessionId?: string; delivery: Delivery; waitsForTurn?: boolean; error: string | null; attachments: readonly MessageAttachment[]; backgroundCommand?: BackgroundCommandWake }
  | { kind: 'assistant'; id: string; text: string; replyHtmlLayout?: import('@solus/contracts/session-history').ReplyHtmlLayout[]; replyImageSizes?: import('@solus/contracts/session-history').ReplyImageSize[]; streaming?: boolean; timestamp?: number; sourceSessionId?: string; forkPointId?: string }
  | { kind: 'browser_recording'; id: string; recording: BrowserRecordingRef }
  | { kind: 'browser_snapshot'; id: string; snapshot: BrowserSnapshotRef }
  | { kind: 'image'; id: string; path: string }
  | ToolItem
  | { kind: 'host_question'; id: string; question: PendingQuestion }
  | AgentItem
  | { kind: 'notice'; id: string; text: string; tone: 'error' | 'info' }
  | ({ kind: 'artifact'; id: string } & ArtifactRender)
  | { kind: 'compaction'; id: string; compaction: ContextCompaction }
  | {
      kind: 'plan'
      id: string
      planId: string
      planToolUseId: string
      content: string
      filePath: string | null
      questionId: string | null
      options: PermissionOption[]
      decision: 'pending' | 'accepted' | 'rejected' | 'earlier'
    }
  | {
      kind: 'worktree_offer'
      id: string
      activity: Extract<Activity, { kind: 'worktree_offered' }>
      offerId: string
      path: string
      branch: string | null
      resolution: WorktreeOfferResolution | null
    }
  | { kind: 'handoff'; id: string; activity: AgentSwitch }
  | { kind: 'fork'; id: string; activity: Extract<Activity, { kind: 'forked' }> }
  | { kind: 'setup'; id: string; card: StatusCardState }
  | { kind: 'mcp_app'; activity: Extract<Activity, { kind: 'mcp_app' }>; id: string; activityId: string; sessionId: string; app: McpAppReference }

export function activityItem(activity: Activity): TranscriptItem | null {
  const id = `activity:${activity.id}`
  switch (activity.kind) {
    case 'mcp_app': return { kind: 'mcp_app', id, activity, activityId: activity.id, sessionId: activity.subject.id, app: activity.app }
    case 'browser_captured': return { kind: 'browser_snapshot', id, snapshot: activity.snapshot, timestamp: activity.at }
    case 'browser_recorded': return { kind: 'browser_recording', id, recording: activity.recording, timestamp: activity.at }
    case 'worktree_offered': return { kind: 'worktree_offer', id, activity, offerId: activity.id, path: activity.path, branch: activity.branch ?? null, resolution: activity.resolution ?? null }
    case 'forked': return { kind: 'fork', id, activity }
    case 'agent_switched': return { kind: 'handoff', id, activity }
    case 'seat_needed':
    case 'prompt_sent':
    case 'worktree_offer_decided': return null
    default: return { kind: 'activity', id, activity }
  }
}

export interface PendingItems {
  optimisticQueued: readonly Extract<TranscriptItem, { kind: 'user' }>[]
  pendingPlan: Extract<TranscriptItem, { kind: 'plan' }> | null
  activeSetupCard: StatusCardState | null
}

export function pendingItems(items: ReadonlyMap<string, TranscriptItem>, order: readonly string[]): PendingItems {
  const optimisticQueued: Extract<TranscriptItem, { kind: 'user' }>[] = []
  let pendingPlan: PendingItems['pendingPlan'] = null
  let activeSetupCard: StatusCardState | null = null
  for (const id of order) {
    const item = items.get(id)
    if (item?.kind === 'user' && item.waitsForTurn && (item.delivery === 'sending' || item.delivery === 'queued')) optimisticQueued.push(item)
    if (item?.kind === 'plan' && item.decision === 'pending') pendingPlan = item
    if (item?.kind === 'setup' && item.card.status === 'active') activeSetupCard = item.card
  }
  return { optimisticQueued, pendingPlan, activeSetupCard }
}
