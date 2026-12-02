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

/**
 * An organization's Insights (`@solus/contracts/organization-insights`), on behalf of
 * the signed-in account: three reads, each decoded here so a status means the same
 * thing on every client. Every client owns its credential differently, so each has
 * an adapter over `send`, as the settings calls do (`settings-requests.ts`).
 */
export type OrganizationInsightsRequests = Pick<NativeSolusAPI,
  | 'organizationInsightsSummary'
  | 'organizationInsightsTurns'
  | 'organizationInsightsTrace'>

/** `send` takes a path with its query; it returns null when the website did not answer and 'signed-out' when there is no session to send with. */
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

/** One answer: 401 is signed out; 403 and 404 forbidden (not a member, or a turn the caller may not see). */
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

/** The web client served at the account origin: an account-plane access token from the page's sign-in for each call. */
export function webOrganizationInsightsRequests(origin: string, session: Pick<WebTokenSession, 'accessToken'>, fetchImpl: typeof fetch = fetch): OrganizationInsightsRequests {
  const cloud = httpClient({ baseUrl: origin, token: (options) => session.accessToken({ kind: 'account' }, options), fetch: fetchImpl })
  return organizationInsightsRequests(async (path) => sentOf(await cloud.request(path, { method: 'GET' })))
}
