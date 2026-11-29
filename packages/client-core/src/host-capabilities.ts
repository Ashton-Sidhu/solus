import { EDITOR_IDS, type EditorId, type HostCapabilities } from '@solus/contracts/types'
import { z } from 'zod'
import { forwardCompatibleArray } from './forward-compat'

export const HOST_BOOLEAN_CAPABILITY_KEYS = [
  'attachUpload',
  'attachStreamUpload',
  'browserRecording',
  'promptImageRefs',
  'assetUrls',
  'githubMediaUrls',
  'skillsInstall',
  'skillsSearch',
  'skillsManage',
  'voiceModel',
  'hostLoad',
  'voiceStreaming',
  'automations',
  'githubProvider',
  'atlassianProvider',
  'hostUpdates',
  'modelProfiles',
] as const

export type HostBooleanCapability = (typeof HOST_BOOLEAN_CAPABILITY_KEYS)[number]
export type HostSettingsSurface = 'skills' | 'tools' | 'voice'

const editorIdSchema = z.enum(EDITOR_IDS)
// Every field degrades alone: an advertisement from a newer host (an unknown
// editor id, a reshaped value) must never blank the entire capability record —
// that reads as "everything unsupported" across the whole app.
const tolerantBoolean = z.boolean().optional().catch(undefined)
const hostCapabilitiesSchema = z.object({
  version: z.string().optional().catch(undefined),
  name: z.string().optional().catch(undefined),
  sessionDirectoryOpen: tolerantBoolean,
  sessionShell: tolerantBoolean,
  attachUpload: tolerantBoolean,
  attachStreamUpload: tolerantBoolean,
  browserRecording: tolerantBoolean,
  promptImageRefs: tolerantBoolean,
  assetUrls: tolerantBoolean,
  githubMediaUrls: tolerantBoolean,
  skillsInstall: tolerantBoolean,
  skillsSearch: tolerantBoolean,
  skillsManage: tolerantBoolean,
  voiceModel: tolerantBoolean,
  hostLoad: tolerantBoolean,
  voiceStreaming: tolerantBoolean,
  automations: tolerantBoolean,
  githubProvider: tolerantBoolean,
  atlassianProvider: tolerantBoolean,
  hostUpdates: tolerantBoolean,
  modelProfiles: tolerantBoolean,
  editors: forwardCompatibleArray(editorIdSchema).optional().catch(undefined),
  headless: tolerantBoolean,
  desktopHandlers: tolerantBoolean,
  agents: z.object({ claude: z.boolean(), codex: z.boolean() }).optional().catch(undefined),
  dictation: tolerantBoolean,
  platform: z.string().optional().catch(undefined),
  projectCount: z.number().optional().catch(undefined),
  agentAuth: z.object({ claude: z.boolean() }).optional().catch(undefined),
  gitAuth: z.object({ github: z.boolean() }).optional().catch(undefined),
  projectsBaseDirectory: z.string().optional().catch(undefined),
  projectsBaseDirectoryIsSet: tolerantBoolean,
  fileManager: z.enum(['finder', 'file-explorer', 'files']).optional().catch(undefined),
})

/** Keep only protocol fields this client understands. This function is the
 *  I/O boundary: the advertisement may come from a newer host, so no shape
 *  can be assumed before the schema runs. */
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

export function supportsEditor(
  capabilities: HostCapabilities | undefined,
  editorId: EditorId,
): boolean {
  return capabilities?.editors?.includes(editorId) === true
}

export function supportsSettingsSurface(
  capabilities: HostCapabilities | undefined,
  surface: HostSettingsSurface,
): boolean {
  if (surface === 'skills') return hasHostCapability(capabilities, 'skillsSearch')
  if (surface === 'voice') return hasHostCapability(capabilities, 'voiceModel')
  return capabilities?.editors !== undefined
}

export function unsupportedOnHost(feature: string, hostLabel: string): string {
  return `${feature} are not supported on ${hostLabel}.`
}
