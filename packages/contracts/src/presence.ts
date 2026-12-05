
import { z } from 'zod'
import type { AgentId, SessionStatus } from './types'
import type { User } from './user'

export const PRESENCE_COLOR_COUNT = 8

export type PresenceAccess = 'owner' | 'member' | 'guest'

export interface PresenceParticipant {
  user: User
  clientId: string
  deviceLabel: string
  access: PresenceAccess
  joinedAt: number
}

export const presenceFocusSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('session'), sessionId: z.string().min(1) }),
  z.object({ kind: z.literal('work'), workId: z.string().min(1) }),
  z.object({ kind: z.literal('none') }),
])
export type PresenceFocus = z.infer<typeof presenceFocusSchema>

export const PRESENCE_NO_FOCUS: PresenceFocus = { kind: 'none' }

export type SessionActivityState = 'idle' | 'running' | 'waiting'

export interface SessionActivity {
  sessionId: string
  title: string | null
  issueId: string | null
  state: SessionActivityState
  activeTurn: SessionActiveTurn | null
}

export interface HostParticipant extends PresenceParticipant {
  focus: PresenceFocus
  isComposing: boolean
  isEditing: boolean
  activity?: SessionActivity
}

export interface HostPresenceSnapshot {
  participants: HostParticipant[]
}

export interface WorkPresenceSnapshot {
  workId: string
  participants: HostParticipant[]
}

export interface PresenceSnapshotResult {
  clientId: string
  host: HostPresenceSnapshot
}

export interface SessionParticipant extends PresenceParticipant {
  isComposing: boolean
}

export interface SessionActiveTurn {
  author: User
  provider: AgentId
}

export interface SessionPresenceSnapshot {
  sessionId: string
  participants: SessionParticipant[]
  activeTurn: SessionActiveTurn | null
}

export function sessionActivityStateOf(status: SessionStatus | undefined): SessionActivityState {
  if (status === 'running' || status === 'connecting') return 'running'
  if (status === 'awaiting_input' || status === 'awaiting_plan') return 'waiting'
  return 'idle'
}

export const presenceSetFocusRequestSchema = z.object({ focus: presenceFocusSchema })
export type PresenceSetFocusRequest = z.infer<typeof presenceSetFocusRequestSchema>

export const presenceSetComposingRequestSchema = z.object({
  sessionId: z.string().min(1),
  isComposing: z.boolean(),
})
export type PresenceSetComposingRequest = z.infer<typeof presenceSetComposingRequestSchema>

export const presenceSetEditingRequestSchema = z.object({
  workId: z.string().min(1),
  isEditing: z.boolean(),
})
export type PresenceSetEditingRequest = z.infer<typeof presenceSetEditingRequestSchema>
