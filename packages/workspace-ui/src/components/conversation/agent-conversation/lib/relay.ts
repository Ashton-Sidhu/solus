import { artifactLinkedAt, type SessionArtifact } from '@solus/contracts/session-artifacts'
import { RELAY_STATE_VERBS, type RelaySource } from '@solus/contracts/session-exchange'
import type { AgentStateMark } from '../../lib/agent-link'

const RELAY_MARKS = {
  completed: { kind: 'glyph', status: 'finished' },
  failed: { kind: 'glyph', status: 'error' },
  interrupted: { kind: 'glyph', status: 'error' },
  question: { kind: 'glyph', status: 'question' },
  plan: { kind: 'glyph', status: 'plan' },
  permission: { kind: 'glyph', status: 'approval' },
  rate_limited: { kind: 'glyph', status: 'limit' },
} satisfies { [state in RelaySource['state']]: AgentStateMark }

/** The mark and the verb of one session in the head of the parent's message
 *  about it: what it did, or what it waits on (docs/plans/meta-thread.md). */
export function relayMark(state: RelaySource['state']) {
  return { mark: RELAY_MARKS[state], verb: RELAY_STATE_VERBS[state] }
}

const NEEDS_PERSON: ReadonlySet<RelaySource['state']> = new Set(['question', 'plan', 'permission', 'rate_limited'])

/** The tone of the rail beside the parent's message: the accent when a session
 *  needs the person, red when one failed or was stopped, else a plain report. */
export function relayTone(sources: readonly RelaySource[]): 'needs-you' | 'failed' | 'report' {
  if (sources.some((source) => NEEDS_PERSON.has(source.state))) return 'needs-you'
  if (sources.some((source) => source.state === 'failed' || source.state === 'interrupted')) return 'failed'
  return 'report'
}

/** Whether a session's update waits on the person, so its card's question can show. */
export function relayNeedsPerson(source: RelaySource): boolean {
  return NEEDS_PERSON.has(source.state)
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
