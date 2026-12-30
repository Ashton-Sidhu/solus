import type { SolusNotification, SubjectEvent } from '../notifications'
import type { SessionExecution } from '../session-execution'
import type { SessionState, SessionView } from '../session-state'
import type { SessionPullRequestLink } from '../session-pull-requests'
import type { ShareSummary } from '../sharing'
import type { SessionIssueLink } from '../task-types'
import type { Work, WorkListingMeta, SessionRecord } from '../types'
import type {
  WorkspaceLinkEnds, WorkspaceNotification, WorkspaceNotificationEvent, WorkspaceSession, WorkspaceSessionExecution, WorkspaceSessionIssue, WorkspaceSessionPullRequest, WorkspaceSessionState,
  WorkspaceSessionView, WorkspaceWork, WorkspaceWorkSummary,
} from './schemas'
import { workspaceLinkEndsSchema } from './schemas'

export const apiTime = (milliseconds: number): string => new Date(milliseconds).toISOString()
const apiTimeOrNull = (milliseconds: number | null): string | null => milliseconds === null ? null : apiTime(milliseconds)
const recordTimeOrNull = (time: string | null): number | null => time === null ? null : Date.parse(time)

export function apiWorkShare({ link, ...share }: ShareSummary): NonNullable<WorkspaceWorkSummary['share']> {
  return { ...share, link: link && { ...link, expiresAt: apiTimeOrNull(link.expiresAt) } }
}

export function workSummary({ share, ...work }: WorkspaceWorkSummary): WorkListingMeta {
  const summary: WorkListingMeta = { ...work, organizationId: work.organizationId ?? 'local', sessionId: work.sessionIds[0] }
  if (share) summary.share = { ...share, link: share.link && { ...share.link, expiresAt: recordTimeOrNull(share.link.expiresAt) } }
  return summary
}

export function workRecord({ content, contentVersion, contentHash, contentAuthor, ...work }: WorkspaceWork): Work {
  return { ...workSummary(work), content, contentVersion, contentHash, contentAuthor }
}

export function apiSessionState({ autoSettleDisabledAt, settledAt, settledBy }: SessionState): WorkspaceSessionState {
  return { settledAt: apiTimeOrNull(settledAt), settledBy, ...(autoSettleDisabledAt !== undefined && { autoSettleDisabledAt: apiTime(autoSettleDisabledAt) }) }
}

export function sessionState({ autoSettleDisabledAt, settledAt, settledBy }: WorkspaceSessionState): SessionState {
  return { settledAt: recordTimeOrNull(settledAt), settledBy, ...(autoSettleDisabledAt !== undefined && { autoSettleDisabledAt: Date.parse(autoSettleDisabledAt) }) }
}

export function apiSessionView({ settledAt, archivedAt, snoozedUntil, viewedAt, ...view }: SessionView): WorkspaceSessionView {
  return {
    ...view, settledAt: apiTimeOrNull(settledAt), archivedAt: apiTimeOrNull(archivedAt), snoozedUntil: apiTimeOrNull(snoozedUntil),
    ...(viewedAt !== undefined && { viewedAt: apiTime(viewedAt) }),
  }
}

export function sessionView({ settledAt, archivedAt, snoozedUntil, viewedAt, ...view }: WorkspaceSessionView): SessionView {
  return {
    ...view, settledAt: recordTimeOrNull(settledAt), archivedAt: recordTimeOrNull(archivedAt), snoozedUntil: recordTimeOrNull(snoozedUntil),
    ...(viewedAt !== undefined && { viewedAt: Date.parse(viewedAt) }),
  }
}

export function apiSessionPullRequest({ linkedAt, watch, ...link }: SessionPullRequestLink): WorkspaceSessionPullRequest {
  return { ...link, linkedAt: apiTime(linkedAt), ...(watch && { watch: { startedAt: apiTime(watch.startedAt) } }) }
}

export function sessionPullRequest({ linkedAt, watch, ...link }: WorkspaceSessionPullRequest): SessionPullRequestLink {
  return { ...link, linkedAt: Date.parse(linkedAt), ...(watch && { watch: { startedAt: Date.parse(watch.startedAt) } }) }
}

export function apiSessionIssue({ linkedAt, ...link }: SessionIssueLink): WorkspaceSessionIssue {
  return { ...link, linkedAt: apiTime(linkedAt) }
}

export function apiSessionExecution({ current, lastTurn, ...execution }: SessionExecution): WorkspaceSessionExecution {
  return {
    ...execution,
    current: current && {
      ...current, startedAt: apiTime(current.startedAt),
      rateLimitResetsAt: current.rateLimitResetsAt === undefined ? undefined : apiTime(current.rateLimitResetsAt),
    },
    lastTurn: lastTurn && { ...lastTurn, startedAt: apiTime(lastTurn.startedAt), endedAt: apiTime(lastTurn.endedAt) },
  }
}

export function sessionExecution({ current, lastTurn, ...execution }: WorkspaceSessionExecution): SessionExecution {
  return {
    ...execution,
    current: current && {
      ...current, startedAt: Date.parse(current.startedAt),
      rateLimitResetsAt: current.rateLimitResetsAt === undefined ? undefined : Date.parse(current.rateLimitResetsAt),
    },
    lastTurn: lastTurn && { ...lastTurn, startedAt: Date.parse(lastTurn.startedAt), endedAt: Date.parse(lastTurn.endedAt) },
  }
}

export function sessionRecord({ execution, state, view, delegation, grantedAt, pullRequests, issues, createdAt, updatedAt, ...session }: WorkspaceSession): SessionRecord {
  return {
    ...session, sessionId: session.id, organizationId: session.organizationId ?? 'local',
    createdAt: Date.parse(createdAt), lastActivityAt: Date.parse(updatedAt),
    state: state && sessionState(state), view: view && sessionView(view),
    delegation: delegation && { ...delegation, createdAt: Date.parse(delegation.createdAt) },
    pullRequests: pullRequests.map(sessionPullRequest),
    ...(execution && { execution: sessionExecution(execution) }),
    ...(issues && { issues: issues.map(issue => ({ ...issue, linkedAt: Date.parse(issue.linkedAt) })) }),
    ...(grantedAt !== undefined && { grantedAt: Date.parse(grantedAt) }),
  }
}

export function apiNotificationEvent({ createdAt, resolvedAt, ...event }: SubjectEvent): WorkspaceNotificationEvent {
  return { ...event, createdAt: apiTime(createdAt), resolvedAt: apiTimeOrNull(resolvedAt) }
}

export function apiNotification({ organizationId, head, ask, readAt, doneAt, ...notification }: SolusNotification): WorkspaceNotification {
  return {
    ...notification, organizationId: organizationId === 'local' ? null : organizationId,
    head: apiNotificationEvent(head), ask: ask && apiNotificationEvent(ask),
    readAt: apiTimeOrNull(readAt), doneAt: apiTimeOrNull(doneAt),
  }
}

const LINK_ID_FIELDS = ['from', 'to', 'kind', 'id', 'sessionId', 'planId', 'url', 'path', 'hostId']

export function linkIdOf(ends: WorkspaceLinkEnds): string {
  const bytes = new TextEncoder().encode(JSON.stringify(ends, LINK_ID_FIELDS))
  return btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '')
}

export function linkEndsOf(linkId: string): WorkspaceLinkEnds | null {
  try {
    const bytes = Uint8Array.from(atob(linkId.replaceAll('-', '+').replaceAll('_', '/')), character => character.charCodeAt(0))
    const ends = workspaceLinkEndsSchema.safeParse(JSON.parse(new TextDecoder().decode(bytes)))
    return ends.success && linkIdOf(ends.data) === linkId ? ends.data : null
  } catch { return null }
}
