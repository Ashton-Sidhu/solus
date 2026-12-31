import type { HostCapabilities } from '@solus/contracts/types'
import { z } from 'zod'

export const HOST_BOOLEAN_CAPABILITY_KEYS = [
  'sessionWorkspace',
  'attachUpload',
  'attachStreamUpload',
  'pastedSecretFiles',
  'vaultSecretFiles',
  'browserRecording',
  'assetUrls',
  'projectFilesArchive',
  'githubMediaUrls',
  'shareSessionLinks',
  'skillsInstall',
  'skillsSearch',
  'skillsFromSource',
  'skillsPreview',
  'skillsManage',
  'voiceModel',
  'hostLoad',
  'voiceStreaming',
  'automations',
  'automationTargets',
  'codeIntel',
  'githubProvider',
  'atlassianProvider',
  'hostUpdates',
  'modelProfiles',
  'gitCancelAction',
] as const

export type HostBooleanCapability = (typeof HOST_BOOLEAN_CAPABILITY_KEYS)[number]
export type HostSettingsSurface = 'skills' | 'tools' | 'voice'


const tolerantBoolean = z.boolean().optional().catch(undefined)
const hostCapabilitiesSchema = z.object({
  version: z.string().optional().catch(undefined),
  environmentName: z.string().nullable().optional().catch(undefined),
  name: z.string().optional().catch(undefined),
  sessionDirectoryOpen: tolerantBoolean,
  sessionShell: tolerantBoolean,
  sessionListSettledAfter: tolerantBoolean,
  stopSessionTurn: tolerantBoolean,
  gitBranchPage: tolerantBoolean,
  gitCancelAction: tolerantBoolean,
  linkedSessions: tolerantBoolean,
  sessionWorkspace: tolerantBoolean,
  attachUpload: tolerantBoolean,
  attachStreamUpload: tolerantBoolean,
  pastedSecretFiles: tolerantBoolean,
  vaultSecretFiles: tolerantBoolean,
  directFileUploadBytes: z.number().int().positive().optional().catch(undefined),
  browserRecording: tolerantBoolean,
  assetUrls: tolerantBoolean,
  projectFilesArchive: tolerantBoolean,
  githubMediaUrls: tolerantBoolean,
  shareSessionLinks: tolerantBoolean,
  skillsInstall: tolerantBoolean,
  skillsSearch: tolerantBoolean,
  skillsFromSource: tolerantBoolean,
  skillsPreview: tolerantBoolean,
  skillsManage: tolerantBoolean,
  voiceModel: tolerantBoolean,
  hostLoad: tolerantBoolean,
  voiceStreaming: tolerantBoolean,
  automations: tolerantBoolean,
  automationTargets: tolerantBoolean,
  codeIntel: tolerantBoolean,
  githubProvider: tolerantBoolean,
  atlassianProvider: tolerantBoolean,
  hostUpdates: tolerantBoolean,
  modelProfiles: tolerantBoolean,
  headless: tolerantBoolean,
  desktopHandlers: tolerantBoolean,
  agents: z.object({ claude: z.boolean(), codex: z.boolean(), agy: z.boolean() }).optional().catch(undefined),
  dictation: tolerantBoolean,
  platform: z.string().optional().catch(undefined),
  projectCount: z.number().optional().catch(undefined),
  agentAuth: z.object({ claude: z.boolean() }).optional().catch(undefined),
  gitAuth: z.object({ github: z.boolean() }).optional().catch(undefined),
  projectsBaseDirectory: z.string().optional().catch(undefined),
  projectsBaseDirectoryIsSet: tolerantBoolean,
  memberFolders: z.array(z.object({ label: z.string(), path: z.string() })).optional().catch(undefined),
  fileManager: z.enum(['finder', 'file-explorer', 'files']).optional().catch(undefined),
})

// oxlint-disable-next-line anti-slop/no-unknown-parameters
export function normalizeHostCapabilities(value: unknown): HostCapabilities {
  const parsed = hostCapabilitiesSchema.safeParse(value)
  return parsed.success ? parsed.data : {}
}

export function hasHostCapability(
  capabilities: HostCapabilities | undefined,
  key: HostBooleanCapability,
): boolean {
  return capabilities?.[key] === true
}

export function supportsSettingsSurface(
  capabilities: HostCapabilities | undefined,
  surface: HostSettingsSurface,
): boolean {
  if (surface === 'skills') return hasHostCapability(capabilities, 'skillsSearch')
  if (surface === 'voice') return hasHostCapability(capabilities, 'voiceModel')
  return hasHostCapability(capabilities, 'codeIntel')
}

export function unsupportedOnHost(feature: string, hostLabel: string): string {
  return `${feature} are not supported on ${hostLabel}.`
}
