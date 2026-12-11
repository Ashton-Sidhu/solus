import type { NativeSolusAPI, OrganizationInsightsResult } from '@solus/contracts/host-api'
import { accountFailure, type ApiResult, type SolusCloudApi } from './sdk/cloud-api'

export type { OrganizationInsightsResult }

export type OrganizationInsightsRequests = Pick<NativeSolusAPI,
  | 'organizationInsightsSummary'
  | 'organizationInsightsTurns'
  | 'organizationInsightsTurn'>

export function organizationInsightsRequests(cloud: SolusCloudApi): OrganizationInsightsRequests {
  return {
    organizationInsightsSummary: async (organizationId, query) => insightsResult(await cloud.getInsightsSummary({ path: { organizationId }, query })),
    organizationInsightsTurns: async (organizationId, query) => insightsResult(await cloud.listInsightTurns({ path: { organizationId }, query })),
    organizationInsightsTurn: async (organizationId, turnId) => insightsResult(await cloud.getInsightTurn({ path: { organizationId, turnId } })),
  }
}

function insightsResult<Value>(result: ApiResult<Value>): OrganizationInsightsResult<Value> {
  if (result.kind === 'ok') return result
  return result.kind === 'problem' && (result.status === 403 || result.status === 404) ? { kind: 'forbidden' } : accountFailure(result)
}
