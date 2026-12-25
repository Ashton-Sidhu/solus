import { isEventOn, type NotificationSubjectKind, type SolusNotification, type SubjectEvent } from '@solus/contracts/notifications'
import { appSubject } from './app'
import { automationSubject } from './automation'
import { issueSubject } from './issue'
import { machineSubject } from './machine'
import { pullRequestSubject } from './pull-request'
import { serviceSubject } from './service'
import { sessionSubject } from './session'
import type { LiveOf, NotificationAction, NotificationLive, NotificationTarget, SubjectModule } from './subject-module'
import { workSubject } from './work'

type SubjectModules = { [S in NotificationSubjectKind]: SubjectModule<S> }

const SUBJECTS: SubjectModules = {
  session: sessionSubject,
  work: workSubject,
  issue: issueSubject,
  'pull-request': pullRequestSubject,
  automation: automationSubject,
  app: appSubject,
  machine: machineSubject,
  service: serviceSubject,
}

function targetOn<S extends NotificationSubjectKind>(kind: S, event: SubjectEvent): NotificationTarget | null {
  return isEventOn(kind, event) ? SUBJECTS[kind].target(event) : null
}

function headlineOn<S extends NotificationSubjectKind>(kind: S, event: SubjectEvent): string {
  return isEventOn(kind, event) ? SUBJECTS[kind].headline(event) : 'Updated'
}

function isLiveOf<S extends NotificationSubjectKind>(kind: S, live: NotificationLive | null): live is LiveOf<S> {
  return live?.kind === kind
}

function actionsOn<S extends NotificationSubjectKind>(kind: S, notification: SolusNotification, live: NotificationLive | null): NotificationAction[] {
  return SUBJECTS[kind].actions(notification, isLiveOf(kind, live) ? live : null)
}

export function notificationTarget(event: SubjectEvent): NotificationTarget | null {
  return targetOn(event.subject.kind, event)
}

export function notificationHeadline(event: SubjectEvent): string {
  return headlineOn(event.subject.kind, event)
}

export function notificationActions(notification: SolusNotification, live: NotificationLive | null): NotificationAction[] {
  return actionsOn(notification.head.subject.kind, notification, live)
}
