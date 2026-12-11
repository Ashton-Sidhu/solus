import {
  isEventOn,
  notificationRunActionSchema,
  subjectKey,
  type AppNotificationAction,
  type NotificationRunAction,
  type NotificationRunActionResult,
} from '@solus/contracts/notifications'
import type { Actor } from '../../admission/actor'
import { getDatabase, type Db } from '../../db/database'
import { readNotification, readNotificationEvent, resolve, type NotificationReader } from './store'

export interface AppActionRun extends Pick<AppNotificationAction, 'operation' | 'input'> {
  appId: string
  isPublished: boolean
}

export type AppActionRunner = (actor: Actor, run: AppActionRun) => Promise<void>

export async function runNotificationAction(
  reader: NotificationReader,
  input: NotificationRunAction,
  runAppAction?: AppActionRunner,
  db: Db = getDatabase(),
): Promise<NotificationRunActionResult> {
  const request = notificationRunActionSchema.parse(input)
  const found = await readNotificationEvent(reader, request.id, db)
  if (!found) return { ok: false, reason: 'not_found' }
  const { organizationId, event } = found
  if (!runAppAction || !isEventOn('app', event) || event.resolvedAt !== null) return { ok: false, reason: 'unavailable' }
  const action = event.facts.actions.find(({ id }) => id === request.actionId)
  if (!action) return { ok: false, reason: 'unavailable' }
  await runAppAction(reader.actor, { appId: event.subject.appId, isPublished: event.facts.isPublished, operation: action.operation, input: action.input })
  if (action.resolves) await resolve(db, organizationId, subjectKey(event.subject), { until: event.createdAt })
  const notification = await readNotification(reader, request.id, db)
  return notification ? { ok: true, notification } : { ok: false, reason: 'not_found' }
}
