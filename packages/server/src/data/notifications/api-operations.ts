import type { NotificationRunActionResult, SolusNotification } from '@solus/contracts/notifications'
import type { ShareResource } from '@solus/contracts/sharing'
import {
  workspaceNotificationQuerySchema, workspaceRunNotificationActionSchema, workspaceUpdateNotificationSchema,
  type SolusApiScope, type WorkspaceNotification, type WorkspaceNotificationCount, type WorkspaceNotificationDetail, type WorkspaceNotificationPage,
  type WorkspaceNotificationQuery, type WorkspaceRunNotificationAction, type WorkspaceUpdateNotification,
} from '@solus/contracts/solus-api'
import { apiNotification, apiNotificationEvent } from '@solus/contracts/solus-api/records'
import type { WorkspaceRequestContext } from '../../admission/workspace-credentials'
import { SolusApiError } from '../../admission/workspace-error'
import type { ShareManager } from '../../sharing/share-manager'
import { requireResource } from '../workspace/context'
import { notificationReaderFor } from './access'
import { runNotificationAction, type AppActionRunner } from './run-action'
import { recordSharedSessions } from './shared-sessions'
import {
  countNotifications, listNotificationEvents, listNotifications, NotificationCursorError, readNotification, setNotificationDone, setNotificationRead,
  type NotificationReader,
} from './store'

const READ_SCOPE = { session: 'sessions:read', work: 'works:read' } as const satisfies Record<ShareResource['kind'], SolusApiScope>

export class NotificationApiOperations {
  constructor(private readonly shares: ShareManager, private readonly runAppAction?: AppActionRunner) {}

  async list(context: WorkspaceRequestContext, input: WorkspaceNotificationQuery): Promise<WorkspaceNotificationPage> {
    const { view, kind, cursor, limit } = workspaceNotificationQuerySchema.parse(input)
    const reader = this.readerFor(context)
    await recordSharedSessions(reader)
    try {
      const page = await listNotifications(reader, { view, kinds: kind && [kind], cursor, limit })
      return { items: page.items.map(apiNotification), nextCursor: page.cursor }
    } catch (error) {
      if (error instanceof NotificationCursorError) throw new SolusApiError(400, 'invalid_cursor', error.message)
      throw error
    }
  }

  async count(context: WorkspaceRequestContext): Promise<WorkspaceNotificationCount> {
    const reader = this.readerFor(context)
    await recordSharedSessions(reader)
    return countNotifications(reader)
  }

  async get(context: WorkspaceRequestContext, id: string): Promise<WorkspaceNotificationDetail> {
    const found = await listNotificationEvents(this.readerFor(context), { id })
    if (!found) throw notFound()
    return { ...apiNotification(found.notification), events: found.events.map(apiNotificationEvent) }
  }

  async update(context: WorkspaceRequestContext, id: string, input: WorkspaceUpdateNotification): Promise<WorkspaceNotification> {
    const { read, done } = workspaceUpdateNotificationSchema.parse(input)
    const reader = this.readerFor(context)
    if (read !== undefined) updated(await setNotificationRead(reader, { id, read }))
    if (done !== undefined) updated(await setNotificationDone(reader, { id, done }))
    const notification = await readNotification(reader, id)
    if (!notification) throw notFound()
    return apiNotification(notification)
  }

  async runAction(context: WorkspaceRequestContext, id: string, input: WorkspaceRunNotificationAction): Promise<WorkspaceNotification> {
    const { actionId } = workspaceRunNotificationActionSchema.parse(input)
    return apiNotification(updated(await runNotificationAction(this.readerFor(context), { id, actionId }, this.runAppAction)))
  }

  private readerFor(context: WorkspaceRequestContext): NotificationReader {
    const reader = notificationReaderFor(context.principal, (resource) => this.mayOpen(context, resource))
    if (!reader) throw new SolusApiError(403, 'forbidden', 'Only a person has notifications.')
    return reader
  }

  private async mayOpen(context: WorkspaceRequestContext, resource: ShareResource): Promise<boolean> {
    if (!context.scopes.includes(READ_SCOPE[resource.kind])) return false
    try {
      await requireResource(this.shares, context, resource, 'read')
      return true
    } catch (error) {
      if (error instanceof SolusApiError && error.status === 404) return false
      throw error
    }
  }
}

function updated(result: NotificationRunActionResult): SolusNotification {
  if (result.ok) return result.notification
  if (result.reason === 'unavailable') throw new SolusApiError(409, 'conflict', 'This action is no longer available.')
  throw notFound()
}

function notFound(): SolusApiError {
  return new SolusApiError(404, 'not_found', 'Notification not found.')
}
