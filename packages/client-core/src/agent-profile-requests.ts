import { accountAgentProfileResponseSchema } from '@solus/contracts/agent-profile'
import type { AccountAgentProfileResult, AccountVaultResult, NativeSolusAPI } from '@solus/contracts/host-api'
import { accountFailure, type ApiResult, type SolusCloudApi } from './sdk/cloud-api'
import type { AgentProfile } from './sdk/generated/cloud-api/types'


export type AgentProfileCloudRequests = Pick<NativeSolusAPI,
  | 'accountAgentProfileGet'
  | 'accountAgentProfilePatch'
  | 'accountAgentProfileDelete'
  | 'accountVault'
  | 'accountVaultConnect'
  | 'accountVaultSaveKey'
  | 'accountVaultDisconnect'>

export function agentProfileCloudRequests(cloud: SolusCloudApi): AgentProfileCloudRequests {
  const vault = async (): Promise<AccountVaultResult> => {
    const result = await cloud.listVaultCredentials()
    return result.kind === 'ok' ? { kind: 'ok', connections: result.value.items } : accountFailure(result)
  }
  return {
    accountAgentProfileGet: async () => profileResult(await cloud.getAgentProfile()),
    accountAgentProfilePatch: async (version, body) => profileResult(await cloud.updateAgentProfile({ version, body })),
    accountAgentProfileDelete: async () => profileResult(await cloud.clearAgentProfile()),
    accountVault: vault,
    accountVaultConnect: async (body) => {
      const result = await cloud.startVaultSignIn({ body })
      if (result.kind === 'ok') return { kind: 'ok', start: result.value }
      if (result.kind === 'problem' && (result.status === 404 || result.status === 400 || result.status === 502)) {
        return { kind: 'refused', message: result.detail ?? 'Solus Cloud cannot sign in to this server. It must be a public HTTPS address.' }
      }
      return accountFailure(result)
    },
    accountVaultSaveKey: async (body) => {
      const result = await cloud.saveVaultApiKey({ body })
      return result.kind === 'ok' ? vault() : accountFailure(result)
    },
    accountVaultDisconnect: async (credentialKey) => {
      const result = await cloud.deleteVaultCredential({ path: { credentialKey } })
      return result.kind === 'ok' ? vault() : accountFailure(result)
    },
  }
}

function profileResult(result: ApiResult<AgentProfile>): AccountAgentProfileResult {
  if (result.kind === 'ok') return { kind: 'ok', profile: accountAgentProfileResponseSchema.parse(result.value) }
  return result.kind === 'problem' && result.status === 412 ? { kind: 'conflict' } : accountFailure(result)
}
