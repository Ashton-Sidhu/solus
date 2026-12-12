
import {
  NOTIFICATION_KINDS,
  notificationKindSchema,
  type NotificationAlert,
  type NotificationChannel,
  type NotificationGroup,
  type NotificationKind,
  type SolusNotification,
  type SubjectEvent,
} from '@solus/contracts/notifications'
import { attributionLabel } from '@solus/contracts/user'
import type { HubCount, HubSourceState, NewNotification } from './hub-client'
import { notificationHeadline } from './subjects'

export interface NotificationSettingCopy {
  label: string
  description: string
}

export const NOTIFICATION_GROUP_COPY = {
  questions: { label: 'Questions', description: 'An agent waits for your approval, your answer, or your decision on a plan. Alert only: these are not in the Inbox.' },
  completions: { label: 'Session completions', description: 'A session finishes successfully. This alert stays out of the Inbox.' },
  failures: { label: 'Session failures', description: 'A session fails. This alert stays out of the Inbox.' },
  reviews: { label: 'Reviews', description: 'Someone asks for your review, reviews your pull request, or decides on a work that you sent for review.' },
  assigned: { label: 'Assigned to you', description: 'An issue or a pull request gets you as its assignee.' },
  pull_requests: { label: 'Your pull requests', description: 'Checks fail, the branch conflicts, someone comments, or the pull request is ready to merge, merged, or closed.' },
  mentions: { label: 'Mentions', description: 'Someone names you in a comment.' },
  results: { label: 'Results', description: 'A review guide, a review lens, or an automation finishes or fails.' },
  shares: { label: 'Shared with you', description: 'Someone shares a session with you, or removes your access.' },
  apps: { label: 'Apps', description: 'An app sends you a signal.' },
} satisfies Record<NotificationGroup, NotificationSettingCopy>

export const NOTIFICATION_CHANNEL_COPY = {
  toast: { label: 'Toast', description: 'A message in Solus.' },
  sound: { label: 'Sound', description: 'The notification sound, when Solus is not in front.' },
  system: { label: 'System alert', description: 'An alert from your device, when Solus is not in front.' },
} satisfies Record<NotificationChannel, NotificationSettingCopy>

export const NOTIFICATION_ALERT_COPY = {
  loud: { label: 'Loud', description: 'Toast, sound, and system alert.' },
  quiet: { label: 'Quiet', description: 'Toast only.' },
  none: { label: 'Off', description: 'No alert. The notification is in the Inbox.' },
} satisfies Record<NotificationAlert, NotificationSettingCopy>

export function kindsForGroups(groups: readonly NotificationGroup[]): NotificationKind[] {
  return notificationKindSchema.options.filter((kind) => groups.includes(NOTIFICATION_KINDS[kind].group))
}

export function needsYouLabel({ needsYou, isComplete }: HubCount): string | null {
  if (needsYou === 0) return null
  if (needsYou > 99) return '99+'
  return isComplete ? String(needsYou) : `${needsYou}+`
}

export function sourceStatusNote(state: HubSourceState): string | null {
  switch (state.status) {
    case 'ready': return null
    case 'loading': return 'Loading…'
    case 'offline': {
      const note = Object.keys(state.pages).length === 0 ? 'Unreachable' : 'Unreachable — showing what was loaded'
      const reason = state.error?.trim().replace(/\.+$/, '')
      return reason ? `${note}. ${reason}.` : note
    }
    case 'unsupported': return 'This host has no notifications yet. Update Solus on it.'
  }
}

export function notificationAge(createdAt: number, now: number): string {
  const seconds = Math.max(0, Math.round((now - createdAt) / 1000))
  if (seconds < 60) return 'now'
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m`
  if (seconds < 86_400) return `${Math.floor(seconds / 3600)}h`
  if (seconds < 7 * 86_400) return `${Math.floor(seconds / 86_400)}d`
  return new Date(createdAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}

export function shownEvent({ ask, head }: SolusNotification): SubjectEvent {
  return ask ?? head
}

export function notificationActor({ by, subject }: SubjectEvent): string | null {
  return subject.kind === 'app' ? null : attributionLabel(by)
}

export function matchesNotificationQuery(notification: SolusNotification, query: string): boolean {
  const needle = query.trim().toLowerCase()
  if (!needle) return true
  const event = shownEvent(notification)
  return [notification.title, event.text ?? '', notificationHeadline(event)].some((text) => text.toLowerCase().includes(needle))
}

export interface AlertText {
  title: string
  body: string
}

export function alertText({ notification, event }: NewNotification, sourceLabel: string | null): AlertText {
  const subject = event.text ? `${notification.title}: ${event.text}` : notification.title
  return { title: notificationHeadline(event), body: sourceLabel ? `${subject} · ${sourceLabel}` : subject }
}
