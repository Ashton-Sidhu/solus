import { placeReplyPullRequests, type ReplySegment } from './reply-pull-requests'
import { turnArtifacts } from './session-artifact-chips'
import type { SessionArtifact } from '@solus/contracts/session-artifacts'
import type { Turn, TurnMessage } from './conversation-turns'

export interface TurnReplyCards {
  replyId: string
  segments: ReplySegment[]
  placed: ReadonlySet<string>
}

export function turnReplyCards(turn: Turn<TurnMessage>, sessionArtifacts: readonly SessionArtifact[], nextStartedAt: number | null): TurnReplyCards | null {
  if (turn.live || !sessionArtifacts.length) return null
  const reply = turn.tail.findLast((item) => item.kind === 'assistant')
  if (reply?.kind !== 'assistant') return null
  const links = turnArtifacts(sessionArtifacts, { startedAt: turn.startedAt, nextStartedAt }, () => [])
    .flatMap((item) => (item.kind === 'pull-request' ? [item.link] : []))
  if (links.length === 0) return null
  const { segments, placed } = placeReplyPullRequests(reply.message.content.slice(reply.start, reply.end), links)
  return placed.size > 0 ? { replyId: reply.message.id, segments, placed } : null
}
