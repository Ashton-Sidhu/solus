import { isEventOn } from '@solus/contracts/notifications'
import type { HostApi } from '../../host-api'
import type { NotificationAction, SubjectModule } from './subject-module'

export const appSubject: SubjectModule<'app'> = {
  target: ({ subject }) => ({ kind: 'app', slug: subject.slug, route: subject.route }),
  headline: ({ subject }) => subject.name,
  actions({ ask, head }) {
    const event = ask ?? head
    if (!isEventOn('app', event) || event.resolvedAt !== null) return []
    return event.facts.actions.map(({ id, label }, index): NotificationAction => {
      const action: NotificationAction = { id, label, run: (api) => runAction(api, event.id, id) }
      if (index === 0) action.primary = true
      return action
    })
  },
}

async function runAction(api: HostApi, id: string, actionId: string): Promise<void> {
  const result = await api.notificationsRunAction({ id, actionId })
  if (!result.ok) throw new Error('This action is no longer available.')
}
