import { artifactLinkedAt, type SessionArtifact } from '@solus/contracts/session-artifacts'
import { RELAY_STATE_VERBS, type RelaySource } from '@solus/contracts/session-exchange'
import type { AgentLinkStatus, AgentStanding, AgentStateMark } from '../../lib/agent-link'

const RELAY_MARKS = {
  completed: { kind: 'glyph', status: 'finished' },
  failed: { kind: 'glyph', status: 'error' },
  interrupted: { kind: 'glyph', status: 'error' },
  question: { kind: 'glyph', status: 'question' },
  plan: { kind: 'glyph', status: 'plan' },
  permission: { kind: 'glyph', status: 'approval' },
  rate_limited: { kind: 'glyph', status: 'limit' },
} satisfies { [state in RelaySource['state']]: AgentStateMark }

const RELAY_STANDINGS = {
  completed: 'done',
  failed: 'failed',
  interrupted: 'stopped',
  question: 'live',
  plan: 'live',
  permission: 'live',
  rate_limited: 'live',
} satisfies { [state in RelaySource['state']]: AgentStanding }

/** The session as the agent card's row shows it at the top of the parent's
 *  message about it: standing, mark, and what it did ("Reported back"), so the
 *  row reads as the agent cards do (docs/plans/meta-thread.md). */
export function relayLink(state: RelaySource['state']): AgentLinkStatus {
  const verb = RELAY_STATE_VERBS[state]
  return { standing: RELAY_STANDINGS[state], mark: RELAY_MARKS[state], label: verb.charAt(0).toUpperCase() + verb.slice(1) }
}

/** A session's name in the line: its card's title, else the start of its id. */
export function relayTitle(source: RelaySource): string {
  return source.title || source.sessionId.slice(0, 8)
}

/** What a session linked during the turn an update is about: from the message
 *  the update answers until that exchange settled, both on the host's clock.
 *  A source whose card this transcript does not hold has no turn start, so it
 *  shows none. */
export function turnArtifacts(items: readonly SessionArtifact[], source: RelaySource): SessionArtifact[] {
  const { since, until = Infinity } = source
  if (since === undefined) return []
  return items.filter((artifact) => {
    const linkedAt = artifactLinkedAt(artifact)
    return linkedAt >= since && linkedAt <= until
  })
}
