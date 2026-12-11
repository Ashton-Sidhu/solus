import {
  workspaceInsightQuerySchema, INSIGHT_DEFAULT_WINDOW_MS, INSIGHT_MAX_WINDOW_MS,
  type WorkspaceInsightDetail, type WorkspaceInsightPage, type WorkspaceInsightQuery,
} from '@solus/contracts/solus-api'
import { SolusApiError } from '../../admission/workspace-error'
import { actorFor } from '../../admission/actor'
import type { WorkspaceRequestContext } from '../../admission/workspace-credentials'
import { requireScope } from '../workspace/context'
import { pageOf, readCursor } from '../workspace/page'
import { getApiInsight, getApiInsightSteps, listApiInsights } from './api-turns'

function organization(context: WorkspaceRequestContext): string {
  requireScope(context, 'insights:read')
  if (context.home.kind !== 'organization') throw new SolusApiError(501, 'not_supported', 'Only the Solus API of an organization has insights.')
  if (context.principal.kind !== 'org-member') throw new SolusApiError(403, 'forbidden', 'Organization membership is required for Insights.')
  return context.home.organizationId
}

export async function readInsight(context: WorkspaceRequestContext, insightId: string): Promise<WorkspaceInsightDetail> {
  const organizationId = organization(context)
  const actor = actorFor(context.principal)
  const insight = await getApiInsight(actor, organizationId, insightId)
  if (!insight) throw new SolusApiError(404, 'not_found', 'Resource not found.')
  return { ...insight, ...await getApiInsightSteps(actor, organizationId, insight) }
}

export async function readInsightPage(context: WorkspaceRequestContext, input: WorkspaceInsightQuery, now = Date.now()): Promise<WorkspaceInsightPage> {
  const query = workspaceInsightQuerySchema.parse(input)
  const organizationId = organization(context)
  const after = readCursor(query.cursor)
  const until = query.until ? Date.parse(query.until) : after?.until ?? now
  const since = query.since ? Date.parse(query.since) : until - INSIGHT_DEFAULT_WINDOW_MS
  if (until <= since || until - since > INSIGHT_MAX_WINDOW_MS) {
    throw new SolusApiError(400, 'invalid_request', 'Insights requires a positive time range of at most 31 days.')
  }
  const rows = await listApiInsights(actorFor(context.principal), organizationId, query, since, until, after)
  const page = pageOf(rows, query.limit, row => ({ time: Date.parse(row.startedAt), hostId: row.hostId, id: row.traceId, until }))
  return { ...page, window: { since: new Date(since).toISOString(), until: new Date(until).toISOString() } }
}
