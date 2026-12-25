import type { HostEvent, HostEventName } from '@solus/contracts/host-events'
import type { Principal } from '../../admission/principal'
import { eventResource, eventVisibleTo } from '../../sharing/event-audience'
import type { ShareManager } from '../../sharing/share-manager'
import type { ClientId } from '../events/client-event-registry'
import type { SessionRooms } from './session-rooms'

/**
 * Who may hear each event of the Solus API, which serves every organization from one process.
 * `session-room`: clients that opened the session. `work`: people with a role on the work.
 * `named`: only the clients its publisher chose, so a broadcast of it reaches nobody.
 * An event without a rule reaches nobody.
 */
const RULES = {
  'session.stateChanged': 'session-room',
  'session.transcriptChanged': 'session-room',
  'session.presenceChanged': 'session-room',
  'works.changed': 'work',
  'workReviews.changed': 'work',
  'work.presenceChanged': 'work',
  'workLive.update': 'work',
  'workLive.awareness': 'work',
  'workLive.state': 'work',
  'share.changed': 'named',
  'issues.invalidated': 'named',
  'pr.changed': 'named',
  'notifications.changed': 'named',
  'personHistory.changed': 'named',
  'host.presenceChanged': 'named',
} as const satisfies Partial<Record<HostEventName, 'session-room' | 'work' | 'named'>>

type Rules = typeof RULES
export type ApiBroadcast = { [K in keyof Rules]: Rules[K] extends 'named' ? never : K }[keyof Rules]

const ruleOf: ReadonlyMap<string, Rules[keyof Rules]> = new Map(Object.entries(RULES))

export function apiEventAudience(deps: {
  principalOf(clientId: ClientId): Principal | null | undefined
  sessionRooms: Pick<SessionRooms, 'admits'>
  shares: ShareManager
}): (clientId: ClientId, event: HostEvent, isNamed: boolean) => boolean | Promise<boolean> {
  return (clientId, event, isNamed) => {
    const principal = deps.principalOf(clientId)
    if (!principal) return false
    switch (ruleOf.get(event.type)) {
      case 'session-room': {
        const resource = eventResource(event)
        return resource?.kind === 'session' && deps.sessionRooms.admits(resource.id, clientId)
      }
      case 'work': return eventVisibleTo(principal, event, deps.shares)
      case 'named': return isNamed && eventVisibleTo(principal, event, deps.shares)
      case undefined: return false
    }
  }
}
