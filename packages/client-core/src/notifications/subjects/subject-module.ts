import type { HostApi } from '../../host-api'
import type { NotificationSubjectKind, NotificationSubjectOf, SolusNotification, SubjectEventOf } from '@solus/contracts/notifications'

export type NotificationTarget =
  | NotificationSubjectOf<'session' | 'work' | 'issue' | 'pull-request' | 'machine' | 'service'>
  | { kind: 'automation'; automationId: string }
  | { kind: 'app'; slug: string; route?: string }

export interface ActionConfirmation {
  title: string
  description: string
  confirmLabel: string
}

export interface NotificationAction {
  id: string
  label: string
  primary?: true
  input?: 'text' | 'optional-text'
  confirm?: ActionConfirmation
  run(api: HostApi, text: string): Promise<void>
}

export type LiveCommand = () => Promise<void>

export interface PullRequestLive {
  kind: 'pull-request'
  approve: LiveCommand | null
  merge: { label: string; confirm: ActionConfirmation; run: LiveCommand } | null
  updateBranch: LiveCommand | null
  generateGuide: LiveCommand | null
}

export interface IssueLive {
  kind: 'issue'
  startSession: LiveCommand
}

export interface AutomationLive {
  kind: 'automation'
  isEnabled: boolean
  mayEdit: boolean
  mayRun: boolean
}

export type NotificationLive = PullRequestLive | IssueLive | AutomationLive
export type LiveOf<S extends NotificationSubjectKind> = Extract<NotificationLive, { kind: S }>

export interface SubjectModule<S extends NotificationSubjectKind> {
  target(event: SubjectEventOf<S>): NotificationTarget
  headline(event: SubjectEventOf<S>): string
  actions(notification: SolusNotification, live: LiveOf<S> | null): NotificationAction[]
}
