import type { NotificationSubject, SubjectEvent } from '@solus/contracts/notifications'
import type { ShareResource } from '@solus/contracts/sharing'
import { actorFor, ownerKeyOf } from '../../admission/actor'
import type { Principal } from '../../admission/principal'
import type { NotificationReader } from './store'

export function notificationReaderFor(
  principal: Principal,
  mayOpenShared: (resource: ShareResource) => Promise<boolean>,
): NotificationReader | null {
  if (principal.kind === 'guest' || principal.kind === 'runner' || principal.kind === 'system') return null
  const actor = actorFor(principal)
  if (!ownerKeyOf(actor)) return null
  const checked = new Map<string, Promise<boolean>>()
  return {
    actor,
    mayOpen: (event: SubjectEvent) => {
      if (event.facts.kind === 'session.unshared') return Promise.resolve(true)
      const resource = sharedResourceOf(event.subject)
      if (!resource) return Promise.resolve(true)
      const key = `${resource.kind}:${resource.id}`
      let open = checked.get(key)
      if (!open) {
        open = mayOpenShared(resource)
        checked.set(key, open)
      }
      return open
    },
  }
}

function sharedResourceOf(subject: NotificationSubject): ShareResource | null {
  if (subject.kind === 'work') return { kind: 'work', id: subject.workId }
  if (subject.kind === 'session') return { kind: 'session', id: subject.sessionId }
  return null
}
