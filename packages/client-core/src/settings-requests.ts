import type { PolicyKind } from '@solus/contracts/policy'
import type { PolicyWriteRequest } from '@solus/contracts/policy-api'
import { accountSettingsPatchRequestSchema, accountSettingsResponseSchema, type AccountSettingsResponse } from '@solus/contracts/settings'
import type { AccountSettingsResult, NativeSolusAPI, PolicyApiResult, SettingsRequestFailure } from '@solus/contracts/host-api'
import { accountFailure, type ApiResult, type SolusCloudApi } from './sdk/cloud-api'
import type { AccountSettings } from './sdk/generated/cloud-api/types'

export type { AccountSettingsResult, PolicyApiResult, SettingsRequestFailure }

export type PolicyCloudRequests = Pick<NativeSolusAPI,
  | 'organizationPolicyGet'
  | 'organizationPolicyPut'
  | 'hostPoliciesGet'
  | 'organizationHostsGet'
  | 'hostPolicyCreate'
  | 'hostPolicyPut'
  | 'hostPolicyDelete'
  | 'hostPolicyAssign'
  | 'hostPolicyUnassign'
  | 'organizationGet'
  | 'organizationPatch'>

export type SettingsCloudRequests = Pick<NativeSolusAPI,
  | 'accountSettingsGet'
  | 'accountSettingsPatch'
  | 'accountSettingsDelete'> & PolicyCloudRequests

export function settingsCloudRequests(cloud: SolusCloudApi, takeStartupSettings?: () => Promise<AccountSettingsResponse | null>): SettingsCloudRequests {
  return {
    accountSettingsGet: async () => {
      try {
        const startup = await takeStartupSettings?.()
        if (startup) return { kind: 'ok', settings: startup }
      } catch {
        return { kind: 'error', code: 'invalid_response', message: null }
      }
      return settingsResult(await cloud.getAccountSettings())
    },
    accountSettingsPatch: async (version, body) => {
      await takeStartupSettings?.().catch(() => null)
      const change = accountSettingsPatchRequestSchema.safeParse(body)
      if (!change.success) return { kind: 'error', code: 'invalid_request', message: null }
      return settingsResult(await cloud.updateAccountSettings({ version, body: change.data }))
    },
    accountSettingsDelete: async () => {
      await takeStartupSettings?.().catch(() => null)
      return settingsResult(await cloud.clearAccountSettings())
    },
    organizationPolicyGet: async (organizationId) => policyResult(await cloud.getOrganizationPolicy({ path: { organizationId } })),
    organizationPolicyPut: async (organizationId, version, body) => {
      const checked = await checkedPolicy('organization', body)
      return checked.ok ? policyResult(await cloud.updateOrganizationPolicy({ path: { organizationId }, version, body: { document: checked.document } })) : invalidPolicy(checked.issues)
    },
    hostPoliciesGet: async (organizationId) => policyResult(await cloud.listHostPolicies({ path: { organizationId } })),
    organizationHostsGet: async (organizationId) => policyResult(await cloud.listOrganizationHosts({ path: { organizationId } })),
    hostPolicyCreate: async (organizationId, body) => {
      const checked = await checkedPolicy('host', body)
      return checked.ok ? policyResult(await cloud.createHostPolicy({ path: { organizationId }, body: { name: body.name, document: checked.document } })) : invalidPolicy(checked.issues)
    },
    hostPolicyPut: async (organizationId, policyId, version, body) => {
      const checked = await checkedPolicy('host', body)
      return checked.ok ? policyResult(await cloud.updateHostPolicy({ path: { organizationId, policyId }, version, body: { document: checked.document } })) : invalidPolicy(checked.issues)
    },
    hostPolicyDelete: async (organizationId, policyId) => policyResult(await cloud.deleteHostPolicy({ path: { organizationId, policyId } })),
    hostPolicyAssign: async (organizationId, hostId, body) => policyResult(await cloud.assignHostPolicy({ path: { organizationId, hostId }, body })),
    hostPolicyUnassign: async (organizationId, hostId) => policyResult(await cloud.unassignHostPolicy({ path: { organizationId, hostId } })),
    organizationGet: async (organizationId) => policyResult(await cloud.getOrganization({ path: { organizationId } })),
    organizationPatch: async (organizationId, version, body) => policyResult(await cloud.updateOrganization({ path: { organizationId }, version, body })),
  }
}

async function checkedPolicy(kind: PolicyKind, { document }: PolicyWriteRequest) {
  const { policyDocumentSchema, policyValidation } = await import('@solus/contracts/policy')
  return policyValidation(policyDocumentSchema(kind).safeParse(document))
}

const invalidPolicy = (issues: string[]) => ({ kind: 'rejected', reason: 'policy_invalid', issues } as const)

function settingsResult(result: ApiResult<AccountSettings>): AccountSettingsResult {
  if (result.kind === 'ok') return { kind: 'ok', settings: accountSettingsResponseSchema.parse(result.value) }
  return result.kind === 'problem' && result.status === 412 ? { kind: 'conflict' } : accountFailure(result)
}

function policyResult<Value>(result: ApiResult<Value>): PolicyApiResult<Value> {
  if (result.kind === 'ok') return result
  if (result.kind !== 'problem') return accountFailure(result)
  if (result.status === 403 || result.status === 404) return { kind: 'forbidden' }
  if (result.status === 412) return { kind: 'conflict' }
  if (result.code === 'policy_invalid' || result.code === 'host_owned_by_other_organization') {
    const issues = result.errors.map(({ detail }) => detail)
    return { kind: 'rejected', reason: result.code, issues: issues.length || !result.detail ? issues : [result.detail] }
  }
  return accountFailure(result)
}
