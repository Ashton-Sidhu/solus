import type { NotificationCount, NotificationRunActionResult, SolusNotification } from '@solus/contracts/notifications'
import type { ShareResource } from '@solus/contracts/sharing'
import {
  workspaceNotificationActionSchema, workspaceNotificationDoneSchema, workspaceNotificationQuerySchema, workspaceNotificationReadSchema,
  type SolusApiScope, type WorkspaceNotificationAction, type WorkspaceNotificationDone, type WorkspaceNotificationEvents, type WorkspaceNotificationPage,
  type WorkspaceNotificationQuery, type WorkspaceNotificationRead,
} from '@solus/contracts/solus-api'
import type { WorkspaceRequestContext } from '../../admission/workspace-credentials'
import { SolusApiError } from '../../admission/workspace-error'
import type { ShareManager } from '../../sharing/share-manager'
import { requireResource } from '../workspace/context'
import { notificationReaderFor } from './access'
import { runNotificationAction, type AppActionRunner } from './run-action'
import { recordSharedSessions } from './shared-sessions'
import {
  countNotifications, listNotificationEvents, listNotifications, NotificationCursorError, setNotificationDone, setNotificationRead,
  type NotificationReader,
} from './store'

const READ_SCOPE = { session: 'sessions:read', work: 'works:read' } as const satisfies Record<ShareResource['kind'], SolusApiScope>

export class NotificationApiOperations {
  constructor(private readonly shares: ShareManager, private readonly runAppAction?: AppActionRunner) {}

  async list(context: WorkspaceRequestContext, input: WorkspaceNotificationQuery): Promise<WorkspaceNotificationPage> {
    const query = workspaceNotificationQuerySchema.parse(input)
    const page = await this.read(context, async (reader) => {
      await recordSharedSessions(reader)
      return listNotifications(reader, { view: query.view, kinds: query.kind && [query.kind], cursor: query.cursor, limit: query.limit })
    })
    return { items: page.items, nextCursor: page.cursor }
  }

  async events(context: WorkspaceRequestContext, id: string): Promise<WorkspaceNotificationEvents> {
    const answer = await this.read(context, (reader) => listNotificationEvents(reader, { id }))
    if (!answer) throw notFound()
    return answer
  }

  count(context: WorkspaceRequestContext): Promise<NotificationCount> {
    return this.read(context, async (reader) => {
      await recordSharedSessions(reader)
      return countNotifications(reader)
    })
  }

  async setRead(context: WorkspaceRequestContext, id: string, input: WorkspaceNotificationRead): Promise<SolusNotification> {
    const { read } = workspaceNotificationReadSchema.parse(input)
    return answer(await this.read(context, (reader) => setNotificationRead(reader, { id, read })))
  }

  async setDone(context: WorkspaceRequestContext, id: string, input: WorkspaceNotificationDone): Promise<SolusNotification> {
    const { done } = workspaceNotificationDoneSchema.parse(input)
    return answer(await this.read(context, (reader) => setNotificationDone(reader, { id, done })))
  }

  async runAction(context: WorkspaceRequestContext, id: string, input: WorkspaceNotificationAction): Promise<SolusNotification> {
    const { actionId } = workspaceNotificationActionSchema.parse(input)
    return answer(await this.read(context, (reader) => runNotificationAction(reader, { id, actionId }, this.runAppAction)))
  }

  private async read<T>(context: WorkspaceRequestContext, run: (reader: NotificationReader) => Promise<T>): Promise<T> {
    const reader = notificationReaderFor(context.principal, (resource) => this.mayOpen(context, resource))
    if (!reader) throw new SolusApiError(403, 'FORBIDDEN', 'Only a person has notifications.')
    try {
      return await run(reader)
    } catch (error) {
      if (error instanceof NotificationCursorError) throw new SolusApiError(400, 'INVALID_CURSOR', error.message)
      throw error
    }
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

function answer(result: NotificationRunActionResult): SolusNotification {
  if (result.ok) return result.notification
  if (result.reason === 'unavailable') throw new SolusApiError(409, 'CONFLICT', 'This action is no longer available.')
  throw notFound()
}

function notFound(): SolusApiError {
  return new SolusApiError(404, 'NOT_FOUND', 'Notification not found.')
}
