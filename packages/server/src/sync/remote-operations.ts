import { WorkspaceRequestError, type SolusApiClient } from '@solus/contracts/solus-api/client'
import { workspaceErrorCodeSchema } from '@solus/contracts/solus-api'
import { SolusApiError } from '../admission/workspace-error'
import type { WorkspaceOperations } from '../data/workspace/operations'

export function remoteWorkspaceOperations(client: SolusApiClient): WorkspaceOperations {
  const call = async <T>(request: () => Promise<T>): Promise<T> => {
    try {
      return await request()
    } catch (error) {
      if (error instanceof SolusApiError) throw error
      if (error instanceof WorkspaceRequestError) throw fromRequestError(error)
      throw new SolusApiError(503, 'CAPABILITY_UNAVAILABLE', `The organization's Solus API is not reachable: ${error instanceof Error ? error.message : String(error)}. Nothing was saved; try again when it is back.`, 5)
    }
  }
  return {
    listWorks: (_context, query) => call(() => client.request('listWorks', { query })),
    requestWorkReview: (_context, workId, input) => call(() => client.request('requestWorkReview', { id: workId, body: input })),
    searchWorks: (_context, query) => call(() => client.request('searchWorks', { query })),
    getWorkVersion: async (_context, workId) => (await call(() => client.request('getWork', { id: workId }))).version,
    getWork: (_context, workId) => call(() => client.request('getWork', { id: workId })),
    createWork: (_context, input, key) => call(() => client.request('createWork', { body: input, key })),
    updateWork: (_context, workId, input, version) => call(() => client.request('updateWork', { id: workId, body: input, version })),
    deleteWork: (_context, workId, version) => call(() => client.request('deleteWork', { id: workId, version })),
    listSessions: (_context, query) => call(() => client.request('listSessions', { query })),
    searchSessions: (_context, query) => call(() => client.request('searchSessions', { query })),
    admitSession: (_context, input) => call(() => client.request('admitSession', { body: input })),
    getSession: (_context, sessionId, includeProviderHistory, includeDismissals) => call(() => client.request('getSession', {
      id: sessionId, query: includeProviderHistory || includeDismissals ? {
        includeProviderHistory: includeProviderHistory ? 'true' : undefined,
        includePullRequestDismissals: includeDismissals ? 'true' : undefined,
      } : undefined,
    })),
    admitSessionTurn: async (_context, sessionId) => { await call(() => client.request('admitSessionTurn', { id: sessionId, body: {} })) },
    moveSession: (_context, sessionId) => call(() => client.request('moveSession', { id: sessionId, body: {} })),
    updateSession: (_context, sessionId, input) => call(() => client.request('updateSession', { id: sessionId, body: input })),
    listSessionLinks: (_context, sessionId) => call(() => client.request('listSessionLinks', { id: sessionId })),
    listSessionPullRequests: (_context, sessionId, includeDismissals) => call(() => client.request('listSessionPullRequests', {
      id: sessionId, query: includeDismissals ? { includePullRequestDismissals: 'true' } : undefined,
    })),
    putLink: (_context, input) => call(() => client.request('putLink', { body: input })),
    deleteLink: (_context, input) => call(() => client.request('deleteLink', { body: input })),
    listSessionMessages: (_context, sessionId, query) => call(() => client.request('listSessionMessages', { id: sessionId, query })),
    sessionTurnDiff: (_context, sessionId, turnIndex) => call(() => client.request('sessionTurnDiff', { id: sessionId, params: { turnIndex: String(turnIndex) } })),
    listInsights: (_context, query) => call(() => client.request('listInsights', { query })),
    getInsight: (_context, insightId) => call(() => client.request('getInsight', { id: insightId })),
    getInsightSpans: (_context, insightId) => call(() => client.request('getInsightSpans', { id: insightId })),
    listWorkActivity: (_context, workId, query) => call(() => client.request('listWorkActivity', { id: workId, query })),
    listSessionActivity: (_context, sessionId, query) => call(() => client.request('listSessionActivity', { id: sessionId, query })),
    listMyActivity: (_context, query) => call(() => client.request('listMyActivity', { query })),
    listMyNotifications: (_context, query) => call(() => client.request('listMyNotifications', { query })),
    listMyNotificationEvents: (_context, notificationId) => call(() => client.request('listMyNotificationEvents', { id: notificationId })),
    countMyNotifications: () => call(() => client.request('countMyNotifications', {})),
    setMyNotificationRead: (_context, notificationId, input) => call(() => client.request('setMyNotificationRead', { id: notificationId, body: input })),
    setMyNotificationDone: (_context, notificationId, input) => call(() => client.request('setMyNotificationDone', { id: notificationId, body: input })),
    runMyNotificationAction: (_context, notificationId, input) => call(() => client.request('runMyNotificationAction', { id: notificationId, body: input })),
  }
}

const STATUSES = [400, 401, 403, 404, 409, 412, 413, 429, 500, 503] as const

function fromRequestError(error: WorkspaceRequestError): SolusApiError {
  const status = STATUSES.find((candidate) => candidate === error.status) ?? 503
  const code = workspaceErrorCodeSchema.safeParse(error.code)
  return new SolusApiError(status, code.success ? code.data : status === 404 ? 'NOT_FOUND' : 'CAPABILITY_UNAVAILABLE', error.message)
}
