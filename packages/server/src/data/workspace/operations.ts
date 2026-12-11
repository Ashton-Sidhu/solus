import type {
  WorkspaceLink, WorkspaceLinkDelete,
  WorkspaceCreateWork, WorkspaceRequestWorkReview, WorkspaceWorkReview, WorkspaceUpdateWork, WorkspaceWork, WorkspaceWorkPage, WorkspaceWorkQuery, WorkspaceWorkSearchQuery, WorkspaceWorkSearchResult,
  WorkspaceSession, WorkspaceSessionChanged, WorkspaceSessionPullRequestList, WorkspaceSessionLinkList, WorkspaceUpdateSession, WorkspaceSessionAdmission, WorkspaceSessionAdmissionRequest, WorkspaceSessionPage, WorkspaceSessionQuery, WorkspaceSessionSearchQuery, WorkspaceSessionSearchResult, WorkspacePageQuery, WorkspaceTranscriptPage,
  WorkspaceInsight, WorkspaceInsightPage, WorkspaceInsightQuery, WorkspaceInsightTree,
  WorkspaceActivityList, WorkspaceActivityQuery, WorkspaceMyActivityQuery,
  WorkspaceNotificationAction, WorkspaceNotificationDone, WorkspaceNotificationEvents, WorkspaceNotificationPage, WorkspaceNotificationQuery, WorkspaceNotificationRead,
} from '@solus/contracts/solus-api'
import type { NotificationCount, SolusNotification } from '@solus/contracts/notifications'
import type { SessionTurnDiff } from '@solus/contracts/session-repositories'
import type { WorkspaceRequestContext } from '../../admission/workspace-credentials'

export interface WorkspaceOperations {
  listWorks(context: WorkspaceRequestContext, query: WorkspaceWorkQuery): Promise<WorkspaceWorkPage>
  searchWorks(context: WorkspaceRequestContext, query: WorkspaceWorkSearchQuery): Promise<WorkspaceWorkSearchResult>
  requestWorkReview(context: WorkspaceRequestContext, workId: string, input: WorkspaceRequestWorkReview): Promise<WorkspaceWorkReview>
  getWorkVersion(context: WorkspaceRequestContext, workId: string): Promise<string>
  getWork(context: WorkspaceRequestContext, workId: string): Promise<WorkspaceWork>
  createWork(context: WorkspaceRequestContext, input: WorkspaceCreateWork, key: string): Promise<WorkspaceWork>
  updateWork(context: WorkspaceRequestContext, workId: string, input: WorkspaceUpdateWork, version: string): Promise<WorkspaceWork>
  deleteWork(context: WorkspaceRequestContext, workId: string, version: string): Promise<void>
  listSessions(context: WorkspaceRequestContext, query: WorkspaceSessionQuery): Promise<WorkspaceSessionPage>
  searchSessions(context: WorkspaceRequestContext, query: WorkspaceSessionSearchQuery): Promise<WorkspaceSessionSearchResult>
  admitSession(context: WorkspaceRequestContext, input: WorkspaceSessionAdmissionRequest): Promise<WorkspaceSessionAdmission>
  getSession(context: WorkspaceRequestContext, sessionId: string, includeProviderHistory?: boolean, includePullRequestDismissals?: boolean): Promise<WorkspaceSession>
  moveSession(context: WorkspaceRequestContext, sessionId: string): Promise<WorkspaceSession>
  admitSessionTurn(context: WorkspaceRequestContext, sessionId: string): Promise<void>
  updateSession(context: WorkspaceRequestContext, sessionId: string, input: WorkspaceUpdateSession): Promise<WorkspaceSessionChanged>
  listSessionLinks(context: WorkspaceRequestContext, sessionId: string): Promise<WorkspaceSessionLinkList>
  listSessionPullRequests(context: WorkspaceRequestContext, sessionId: string, includeDismissals?: boolean): Promise<WorkspaceSessionPullRequestList>
  putLink(context: WorkspaceRequestContext, input: WorkspaceLink): Promise<void>
  deleteLink(context: WorkspaceRequestContext, input: WorkspaceLinkDelete): Promise<void>
  listSessionMessages(context: WorkspaceRequestContext, sessionId: string, query: WorkspacePageQuery): Promise<WorkspaceTranscriptPage>
  sessionTurnDiff(context: WorkspaceRequestContext, sessionId: string, turnIndex: number): Promise<SessionTurnDiff>
  listInsights(context: WorkspaceRequestContext, query: WorkspaceInsightQuery): Promise<WorkspaceInsightPage>
  getInsight(context: WorkspaceRequestContext, insightId: string): Promise<WorkspaceInsight>
  getInsightSpans(context: WorkspaceRequestContext, insightId: string): Promise<WorkspaceInsightTree>
  listWorkActivity(context: WorkspaceRequestContext, workId: string, query: WorkspaceActivityQuery): Promise<WorkspaceActivityList>
  listSessionActivity(context: WorkspaceRequestContext, sessionId: string, query: WorkspaceActivityQuery): Promise<WorkspaceActivityList>
  listMyActivity(context: WorkspaceRequestContext, query: WorkspaceMyActivityQuery): Promise<WorkspaceActivityList>
  listMyNotifications(context: WorkspaceRequestContext, query: WorkspaceNotificationQuery): Promise<WorkspaceNotificationPage>
  listMyNotificationEvents(context: WorkspaceRequestContext, notificationId: string): Promise<WorkspaceNotificationEvents>
  countMyNotifications(context: WorkspaceRequestContext): Promise<NotificationCount>
  setMyNotificationRead(context: WorkspaceRequestContext, notificationId: string, input: WorkspaceNotificationRead): Promise<SolusNotification>
  setMyNotificationDone(context: WorkspaceRequestContext, notificationId: string, input: WorkspaceNotificationDone): Promise<SolusNotification>
  runMyNotificationAction(context: WorkspaceRequestContext, notificationId: string, input: WorkspaceNotificationAction): Promise<SolusNotification>
}
