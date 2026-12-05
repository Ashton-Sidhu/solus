import type { NativeSolusAPI, OrganizationInsightsResult } from '@solus/contracts/host-api'
import {
  organizationInsightsPageSchema,
  organizationInsightsSummaryPath,
  organizationInsightsSummarySchema,
  organizationInsightsTracePath,
  organizationInsightsTraceSchema,
  organizationInsightsTurnsPath,
} from '@solus/contracts/organization-insights'
import { uplinkErrorBodySchema } from '@solus/contracts/uplink'
import type { z } from 'zod'
import { httpClient, sentOf } from './http-request'
import type { WebTokenSession } from './web-token-session'

export type { OrganizationInsightsResult }

export type OrganizationInsightsRequests = Pick<NativeSolusAPI,
  | 'organizationInsightsSummary'
  | 'organizationInsightsTurns'
  | 'organizationInsightsTrace'>

export function organizationInsightsRequests(send: (path: string) => Promise<Response | null | 'signed-out'>): OrganizationInsightsRequests {
  const read = async <Value>(path: string, schema: z.ZodType<Value>): Promise<OrganizationInsightsResult<Value>> => {
    const response = await send(path)
    if (response === 'signed-out') return { kind: 'signed-out' }
    if (!response) return { kind: 'offline' }
    return organizationInsightsResult(response, schema)
  }
  return {
    organizationInsightsSummary: (organizationId, filter) =>
      read(organizationInsightsSummaryPath(organizationId, filter), organizationInsightsSummarySchema),
    organizationInsightsTurns: (organizationId, request) =>
      read(organizationInsightsTurnsPath(organizationId, request), organizationInsightsPageSchema),
    organizationInsightsTrace: (organizationId, request) =>
      read(organizationInsightsTracePath(organizationId, request), organizationInsightsTraceSchema),
  }
}

export async function organizationInsightsResult<Value>(response: Response, schema: z.ZodType<Value>): Promise<OrganizationInsightsResult<Value>> {
  const body: unknown = await response.json().catch(() => null)
  if (response.status === 401) return { kind: 'signed-out' }
  if (response.status === 403 || response.status === 404) return { kind: 'forbidden' }
  if (!response.ok) {
    const refused = uplinkErrorBodySchema.safeParse(body)
    return refused.success
      ? { kind: 'error', code: refused.data.error, message: refused.data.message ?? null }
      : { kind: 'error', code: `http_${response.status}`, message: null }
  }
  const parsed = schema.safeParse(body)
  return parsed.success ? { kind: 'ok', value: parsed.data } : { kind: 'error', code: 'invalid_response', message: null }
}

export function webOrganizationInsightsRequests(origin: string, session: Pick<WebTokenSession, 'accessToken'>, fetchImpl: typeof fetch = fetch): OrganizationInsightsRequests {
  const cloud = httpClient({ baseUrl: origin, token: (options) => session.accessToken({ kind: 'account' }, options), fetch: fetchImpl })
  return organizationInsightsRequests(async (path) => sentOf(await cloud.request(path, { method: 'GET' })))
}
