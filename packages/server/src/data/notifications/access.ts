import type { HubNotification, NotificationResource } from '@solus/contracts/notification-hub'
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
    mayOpen: (notification: HubNotification) => {
      if (notification.facts.kind === 'session.unshared') return Promise.resolve(true)
      const resource = sharedResourceOf(notification.resource)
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

function sharedResourceOf(resource: NotificationResource): ShareResource | null {
  if (resource.kind === 'work') return { kind: 'work', id: resource.workId }
  if (resource.kind === 'session') return { kind: 'session', id: resource.sessionId }
  return null
}
