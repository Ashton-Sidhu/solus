import { ApiRequestError, type SolusApi } from '@solus/client-core/sdk/solus-api'
import {
  workspacePageQuerySchema, workspaceSessionGetQuerySchema, workspaceSessionQuerySchema,
  workspaceWorkQuerySchema, workspaceWorkSearchQuerySchema,
} from '@solus/contracts/solus-api/queries'
import { solusApiErrorCodeSchema } from '@solus/contracts/solus-api'
import { SolusApiError } from '../admission/workspace-error'
import type { WorkspaceToolOperations } from '../data/workspace/tool-context'

export function remoteWorkspaceOperations(api: SolusApi): WorkspaceToolOperations {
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
    getWork: (_context, workId) => call(() => api.getWork({ path: { workId } })),
    createWork: (_context, body, idempotencyKey) => call(() => api.createWork({ body, idempotencyKey })),
    updateWork: (_context, workId, body, version) => call(() => api.updateWork({ path: { workId }, body, version })),
    listSessions: (_context, query) => call(() => api.listSessions({ query: workspaceSessionQuerySchema.parse(query) })),
    getSession: (_context, sessionId, query) => call(() => api.getSession({ path: { sessionId }, query: query && workspaceSessionGetQuerySchema.parse(query) })),
    updateSession: (_context, sessionId, body) => call(() => api.updateSession({ path: { sessionId }, body })),
    listSessionLinks: (_context, sessionId, query) => call(() => api.listSessionLinks({ path: { sessionId }, query: workspacePageQuerySchema.parse(query) })),
    createLink: (_context, body) => call(() => api.createLink({ body })),
    deleteLink: (_context, linkId) => call(() => api.deleteLink({ path: { linkId } })),
    admitSessionTurn: (_context, sessionId, query) => call(() => api.admitSessionTurn({ path: { sessionId }, query })),
  }
}

const STATUSES = [400, 401, 403, 404, 409, 412, 413, 428, 429, 500, 501, 503] as const

function fromRequestError(error: ApiRequestError): SolusApiError {
  const status = STATUSES.find((candidate) => candidate === error.status) ?? 503
  const code = solusApiErrorCodeSchema.safeParse(error.code)
  return new SolusApiError(status, code.success ? code.data : status === 404 ? 'not_found' : 'unavailable', error.message)
}
