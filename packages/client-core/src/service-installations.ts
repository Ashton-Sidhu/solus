import type { NativeSolusAPI, ServiceInstallationResult } from '@solus/contracts/host-api'
import type { ServiceRun } from '@solus/contracts/service-runs'
import type { PermissionMode } from '@solus/contracts/types'
import { serviceInstallationLimitsSchema, type ServiceInstallation, type UpdateServiceInstallationRequest } from '@solus/contracts/services'
import { accountFailure, type ApiResult, type SolusCloudApi } from './sdk/cloud-api'

export type ServiceInstallationRequests = Pick<NativeSolusAPI,
  | 'serviceInstallationsGet'
  | 'serviceInstallationPatch'
  | 'serviceInstallationRevoke'
  | 'serviceInstallationRunsGet'>

export const LAST_RUNS_SHOWN = 5

export function serviceInstallationRequests(cloud: SolusCloudApi): ServiceInstallationRequests {
  return {
    serviceInstallationsGet: async (organizationId) => {
      const result = serviceResult(await cloud.listServiceInstallations({ path: { organizationId } }))
      return result.kind === 'ok' ? { kind: 'ok', value: result.value.items } : result
    },
    serviceInstallationPatch: async (organizationId, installationId, body) =>
      serviceResult(await cloud.updateServiceInstallation({ path: { organizationId, installationId }, body })),
    serviceInstallationRevoke: async (organizationId, installationId) =>
      serviceResult(await cloud.revokeServiceInstallation({ path: { organizationId, installationId } })),
    serviceInstallationRunsGet: async (installationId) => {
      const result = serviceResult(await cloud.listRuns({ query: { installationId, limit: LAST_RUNS_SHOWN } }))
      return result.kind === 'ok' ? { kind: 'ok', value: result.value.items } : result
    },
  }
}

function serviceResult<Value>(result: ApiResult<Value>): ServiceInstallationResult<Value> {
  if (result.kind === 'ok') return result
  if (result.kind === 'problem' && result.status === 403) return { kind: 'forbidden' }
  if (result.kind === 'problem' && result.status === 404) return { kind: 'not-found' }
  return accountFailure(result)
}

export type ServiceInstallationRefusal = Exclude<ServiceInstallationResult<never>, { kind: 'ok' }>

export function serviceInstallationMessage(refusal: ServiceInstallationRefusal): string {
  switch (refusal.kind) {
    case 'forbidden': return 'Only the person who installed this service can change it.'
    case 'not-found': return 'This installation was revoked already.'
    case 'signed-out': return 'Sign in to Solus again to change this.'
    case 'offline': return 'Solus could not reach your account. Nothing was changed.'
    case 'error': return refusal.message ?? `Solus Cloud did not accept the change (${refusal.code}).`
  }
}

export type LastRunsView =
  | { readonly status: 'loading' }
  | { readonly status: 'failed'; readonly message: string }
  | { readonly status: 'ready'; readonly runs: readonly ServiceRun[] }

export function lastRunsView(result: ServiceInstallationResult<ServiceRun[]>): LastRunsView {
  return result.kind === 'ok' ? { status: 'ready', runs: result.value } : { status: 'failed', message: lastRunsFailure(result) }
}

function lastRunsFailure(refusal: ServiceInstallationRefusal): string {
  switch (refusal.kind) {
    case 'forbidden':
    case 'not-found': return 'You cannot see the runs of this installation any more.'
    case 'signed-out': return 'Sign in to Solus again to see the runs.'
    case 'offline': return 'Solus could not reach your account.'
    case 'error': return refusal.message ?? `Solus Cloud could not give the runs (${refusal.code}).`
  }
}

export const SERVICE_CHANGE_BUSY = 'Solus saves a different change now. Try again in a moment.'

export interface ServiceLimitsDraft {
  maxOpenRuns: string
  maxRunsPerDay: string
  maxMinutes: string
  maxPermissionMode: PermissionMode
  canReadTrace: boolean
}

export function serviceLimitsDraft({ limits, maxPermissionMode, canReadTrace }: ServiceInstallation): ServiceLimitsDraft {
  return {
    maxOpenRuns: String(limits.maxOpenRuns),
    maxRunsPerDay: String(limits.maxRunsPerDay),
    maxMinutes: String(Math.round(limits.maxDurationSeconds / 60)),
    maxPermissionMode,
    canReadTrace,
  }
}

export const SERVICE_LIMITS_RULE = 'Set 1 to 100 runs at one time, 1 to 5000 runs for each day, and 1 to 1440 minutes for each run.'

export function serviceLimitsChange(draft: ServiceLimitsDraft): UpdateServiceInstallationRequest | null {
  const limits = serviceInstallationLimitsSchema.safeParse({
    maxOpenRuns: Number(draft.maxOpenRuns),
    maxRunsPerDay: Number(draft.maxRunsPerDay),
    maxDurationSeconds: Number(draft.maxMinutes) * 60,
  })
  return limits.success
    ? { limits: limits.data, maxPermissionMode: draft.maxPermissionMode, canReadTrace: draft.canReadTrace }
    : null
}

export function serviceInstallUrl(consoleUrl: string, serviceId: string): string {
  return new URL(`/services/${encodeURIComponent(serviceId)}/install`, consoleUrl).toString()
}

export function servicesConsoleUrl(consoleUrl: string, organizationId: string): string {
  return new URL(`/organizations/${encodeURIComponent(organizationId)}/services`, consoleUrl).toString()
}
