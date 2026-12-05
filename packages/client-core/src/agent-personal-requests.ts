import {
  AGENT_PERSONAL_REQUEST,
  agentPersonalRequestSchema,
  type AgentDeviceSettings,
  type AgentDeviceSettingsPatch,
  type AgentPersonalReply,
  type AgentProfileSummary,
  type AgentProfileWrite,
} from '@solus/contracts/agent-personal-request'
import type { AgentProfile } from '@solus/contracts/agent-profile'
import type { PersonalSettings, PersonalSettingsDocument } from '@solus/contracts/settings'
import type { WsTransport } from './ws-transport'

export interface AgentPersonalTarget {
  settings(): PersonalSettings
  applySettings(patch: PersonalSettingsDocument): boolean
  profile(): AgentProfile
  applyProfile(change: AgentProfileWrite): boolean
  device?: {
    current(): AgentDeviceSettings
    apply(patch: AgentDeviceSettingsPatch): boolean
  }
}

const UNREADABLE: AgentPersonalReply = {
  ok: false,
  error: 'The client could not read the request. Update Solus on that device.',
}

export function answerAgentPersonalRequests(transport: Pick<WsTransport, 'onServerRequest'>, target: AgentPersonalTarget): () => void {
  return transport.onServerRequest(
    AGENT_PERSONAL_REQUEST,
    agentPersonalRequestSchema,
    async (request): Promise<AgentPersonalReply> => {
      if (request.device && !target.device) return { ok: false, error: 'This client keeps no device settings an agent can change.' }
      if (request.device && !target.device?.apply(request.device)) return { ok: false, error: 'The client refused a device setting.' }
      if (request.settings && !target.applySettings(request.settings)) {
        return { ok: false, error: 'The client refused a value in the settings.' }
      }
      if (request.profile && !target.applyProfile(request.profile)) {
        return { ok: false, error: 'The client refused an entry in the agent profile.' }
      }
      return { ok: true, settings: target.settings(), profile: summarizeAgentProfile(target.profile()), device: target.device?.current() ?? null }
    },
    UNREADABLE,
  )
}

export function summarizeAgentProfile(profile: AgentProfile): AgentProfileSummary {
  return Object.values(profile).map((entry) => {
    if (entry.kind !== 'file') return entry
    const { contentBase64, ...file } = entry
    const padding = contentBase64.endsWith('==') ? 2 : contentBase64.endsWith('=') ? 1 : 0
    return { ...file, bytes: (contentBase64.length / 4) * 3 - padding }
  })
}
