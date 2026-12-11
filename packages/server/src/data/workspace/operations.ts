import type {
  WorkspaceAdmitSession, WorkspaceCreateLink, WorkspaceCreateWork, WorkspaceInsightDetail, WorkspaceInsightPage, WorkspaceInsightQuery, WorkspaceLink,
  WorkspacePageQuery, WorkspaceRequestWorkReview, WorkspaceSession, WorkspaceSessionAdmission, WorkspaceSessionGetQuery, WorkspaceSessionLinkPage,
  WorkspaceSessionPage, WorkspaceSessionQuery, WorkspaceSessionSearchPage, WorkspaceSessionSearchQuery, WorkspaceTranscriptPage, WorkspaceUpdateSession,
  WorkspaceUpdateWork, WorkspaceWork, WorkspaceWorkPage, WorkspaceWorkQuery, WorkspaceWorkReview, WorkspaceWorkSearchPage, WorkspaceWorkSearchQuery,
} from '@solus/contracts/solus-api'
import type { SessionTurnDiff } from '@solus/contracts/session-repositories'
import type { WorkspaceRequestContext } from '../../admission/workspace-credentials'

export interface WorkspaceOperations {
  listWorks(context: WorkspaceRequestContext, query: WorkspaceWorkQuery): Promise<WorkspaceWorkPage>
  searchWorks(context: WorkspaceRequestContext, query: WorkspaceWorkSearchQuery): Promise<WorkspaceWorkSearchPage>
  requestWorkReview(context: WorkspaceRequestContext, workId: string, input: WorkspaceRequestWorkReview, key: string): Promise<WorkspaceWorkReview>
  getWorkVersion(context: WorkspaceRequestContext, workId: string): Promise<string>
  getWork(context: WorkspaceRequestContext, workId: string): Promise<WorkspaceWork>
  createWork(context: WorkspaceRequestContext, input: WorkspaceCreateWork, key: string): Promise<WorkspaceWork>
  updateWork(context: WorkspaceRequestContext, workId: string, input: WorkspaceUpdateWork, version: string): Promise<WorkspaceWork>
  deleteWork(context: WorkspaceRequestContext, workId: string, version: string): Promise<void>
  listSessions(context: WorkspaceRequestContext, query: WorkspaceSessionQuery): Promise<WorkspaceSessionPage>
  searchSessions(context: WorkspaceRequestContext, query: WorkspaceSessionSearchQuery): Promise<WorkspaceSessionSearchPage>
  getSession(context: WorkspaceRequestContext, sessionId: string, query?: WorkspaceSessionGetQuery): Promise<WorkspaceSession>
  updateSession(context: WorkspaceRequestContext, sessionId: string, input: WorkspaceUpdateSession): Promise<WorkspaceSession>
  listSessionMessages(context: WorkspaceRequestContext, sessionId: string, query: WorkspacePageQuery): Promise<WorkspaceTranscriptPage>
  getSessionTurnDiff(context: WorkspaceRequestContext, sessionId: string, turnIndex: number): Promise<SessionTurnDiff>
  listSessionLinks(context: WorkspaceRequestContext, sessionId: string, query: WorkspacePageQuery): Promise<WorkspaceSessionLinkPage>
  createLink(context: WorkspaceRequestContext, input: WorkspaceCreateLink): Promise<WorkspaceLink>
  deleteLink(context: WorkspaceRequestContext, linkId: string): Promise<void>
  admitSession(context: WorkspaceRequestContext, sessionId: string, input: WorkspaceAdmitSession): Promise<WorkspaceSessionAdmission>
  admitSessionTurn(context: WorkspaceRequestContext, sessionId: string): Promise<void>
  listInsights(context: WorkspaceRequestContext, query: WorkspaceInsightQuery): Promise<WorkspaceInsightPage>
  getInsight(context: WorkspaceRequestContext, insightId: string): Promise<WorkspaceInsightDetail>
}
