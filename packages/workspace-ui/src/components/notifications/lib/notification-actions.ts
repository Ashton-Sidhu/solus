import type { HubNotification } from '@solus/contracts/notification-hub'
import type { AutomationRun } from '@solus/contracts/types'
import type { ResourceRoute } from '../../../contexts/app/resource-routes'

export interface NotificationDestination {
  label: string
  route: ResourceRoute
}

export function notificationDestination(notification: HubNotification, serverId: string): NotificationDestination {
  const resource = notification.resource
  switch (resource.kind) {
    case 'work':
      return { label: 'Open work', route: { kind: 'work', workId: resource.workId, title: notification.summary.title, serverId } }
    case 'issue':
      return { label: 'Open issue', route: { kind: 'task', taskId: resource.issueId, serverId } }
    case 'session':
      return { label: 'Open conversation', route: { kind: 'session', sessionId: resource.sessionId, serverId } }
    case 'pr':
    case 'review_job': {
      const { host, owner, repo, number, url } = resource.pr
      const label = resource.kind === 'pr' ? 'Open pull request' : resource.job === 'lens' ? 'Open lens' : 'Open guide'
      return { label, route: { kind: 'pull-request', target: { number, url: url ?? null, expectedRepo: { host, owner, repo } }, serverId } }
    }
    case 'automation':
      if (resource.sessionId) return { label: 'Open conversation', route: { kind: 'session', sessionId: resource.sessionId, serverId } }
      return { label: 'Open automation', route: { kind: 'automation', automationId: resource.automationId, serverId } }
    case 'app':
      return { label: 'Open app', route: { kind: 'app', slug: resource.slug, serverId } }
  }
}

export async function resolveNotificationDestination(
  notification: HubNotification,
  serverId: string,
  readRun: (automationId: string, runId: string) => Promise<AutomationRun | null>,
): Promise<NotificationDestination> {
  const resource = notification.resource
  if (resource.kind !== 'automation' || resource.sessionId) return notificationDestination(notification, serverId)
  const sessionId = await Promise.resolve().then(() => readRun(resource.automationId, resource.runId)).then((run) => run?.sessionId ?? undefined, () => undefined)
  return notificationDestination({ ...notification, resource: { ...resource, sessionId } }, serverId)
}
