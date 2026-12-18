import type { NotificationFactsOf } from '@solus/contracts/notifications'

export interface SessionAttentionEvent {
  sessionId: string
  eventId: string
  finishedAt?: number
  facts: NotificationFactsOf<'session.approval_requested' | 'session.question_asked' | 'session.plan_ready' | 'session.failed' | 'session.finished'>
  requestId?: string
  text?: string
}

export type SessionAttentionChange =
  | { type: 'set'; sessionId: string; event: SessionAttentionEvent; silent: boolean }
  | { type: 'cleared' | 'viewed'; sessionId: string }
