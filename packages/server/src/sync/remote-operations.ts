import { ApiRequestError, type SolusApi } from '@solus/client-core/sdk/solus-api'
import {
  workspaceInsightQuerySchema, workspaceNotificationQuerySchema, workspacePageQuerySchema, workspaceSessionGetQuerySchema, workspaceSessionQuerySchema,
  workspaceSessionSearchQuerySchema, workspaceWorkQuerySchema, workspaceWorkSearchQuerySchema,
} from '@solus/contracts/solus-api/queries'
import { solusApiErrorCodeSchema } from '@solus/contracts/solus-api'
import { SolusApiError } from '../admission/workspace-error'
import type { WorkspaceOperations } from '../data/workspace/operations'

export function remoteWorkspaceOperations(api: SolusApi): WorkspaceOperations {
  const call = async <T>(request: () => Promise<T>): Promise<T> => {
    try {
      return await request()
    } catch (error) {
      if (error instanceof SolusApiError) throw error
      if (error instanceof ApiRequestError) throw fromRequestError(error)
      throw new SolusApiError(503, 'unavailable', `The organization's Solus API is not reachable: ${error instanceof Error ? error.message : String(error)}. Nothing was saved; try again when it is back.`, 5)
    }
  }
  return {
    listWorks: (_context, query) => call(() => api.listWorks({ query: workspaceWorkQuerySchema.parse(query) })),
    searchWorks: (_context, query) => call(() => api.searchWorks({ query: workspaceWorkSearchQuerySchema.parse(query) })),
    requestWorkReview: (_context, workId, body, idempotencyKey) => call(() => api.requestWorkReview({ path: { workId }, body, idempotencyKey })),
    getWorkVersion: async (_context, workId) => (await call(() => api.getWork({ path: { workId } }))).version,
    getWork: (_context, workId) => call(() => api.getWork({ path: { workId } })),
    createWork: (_context, body, idempotencyKey) => call(() => api.createWork({ body, idempotencyKey })),
    updateWork: (_context, workId, body, version) => call(() => api.updateWork({ path: { workId }, body, version })),
    deleteWork: (_context, workId, version) => call(() => api.deleteWork({ path: { workId }, version })),
    listSessions: (_context, query) => call(() => api.listSessions({ query: workspaceSessionQuerySchema.parse(query) })),
    searchSessions: (_context, query) => call(() => api.searchSessions({ query: workspaceSessionSearchQuerySchema.parse(query) })),
    getSession: (_context, sessionId, query) => call(() => api.getSession({ path: { sessionId }, query: query && workspaceSessionGetQuerySchema.parse(query) })),
    changeSessionList: (_context, body) => call(() => api.changeSessionList({ body })),
    completeSessionTree: (_context, sessionId, body) => call(() => api.completeSessionTree({ path: { sessionId }, body })),
    updateSession: (_context, sessionId, body) => call(() => api.updateSession({ path: { sessionId }, body })),
    listSessionMessages: (_context, sessionId, query) => call(() => api.listSessionMessages({ path: { sessionId }, query: workspacePageQuerySchema.parse(query) })),
    getSessionTurnDiff: (_context, sessionId, turnIndex) => call(() => api.getSessionTurnDiff({ path: { sessionId, turnIndex } })),
    listSessionLinks: (_context, sessionId, query) => call(() => api.listSessionLinks({ path: { sessionId }, query: workspacePageQuerySchema.parse(query) })),
    createLink: (_context, body) => call(() => api.createLink({ body })),
    deleteLink: (_context, linkId) => call(() => api.deleteLink({ path: { linkId } })),
    admitSession: (_context, sessionId, body) => call(() => api.admitSession({ path: { sessionId }, body })),
    admitSessionTurn: (_context, sessionId) => call(() => api.admitSessionTurn({ path: { sessionId } })),
    listInsights: (_context, query) => call(() => api.listInsights({ query: workspaceInsightQuerySchema.parse(query) })),
    getInsight: (_context, insightId) => call(() => api.getInsight({ path: { insightId } })),
    listMyNotifications: (_context, query) => call(() => api.listMyNotifications({ query: workspaceNotificationQuerySchema.parse(query) })),
    countMyNotifications: () => call(() => api.countMyNotifications()),
    getMyNotification: (_context, notificationId) => call(() => api.getMyNotification({ path: { notificationId } })),
    updateMyNotification: (_context, notificationId, body) => call(() => api.updateMyNotification({ path: { notificationId }, body })),
    runMyNotificationAction: (_context, notificationId, body) => call(() => api.runMyNotificationAction({ path: { notificationId }, body })),
  }
}

const STATUSES = [400, 401, 403, 404, 409, 412, 413, 428, 429, 500, 501, 503] as const

function fromRequestError(error: ApiRequestError): SolusApiError {
  const status = STATUSES.find((candidate) => candidate === error.status) ?? 503
  const code = solusApiErrorCodeSchema.safeParse(error.code)
  return new SolusApiError(status, code.success ? code.data : status === 404 ? 'not_found' : 'unavailable', error.message)
}
