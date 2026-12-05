import { z } from 'zod'
import { agentProfileEntrySchema, agentProfileKeySchema, agentProfileSchema, AGENT_PROFILE_MAX_ENTRIES, type AgentProfileKey } from './agent-profile'
import { seatProviderSchema } from './seats'
import { FONT_FAMILY_PREFERENCE_MAX_LENGTH, personalSettingsDocumentSchema } from './settings'
import { EDITOR_IDS, TERMINAL_APP_IDS } from './types'
import { ZOOM_FACTOR_MAX, ZOOM_FACTOR_MIN } from './zoom'

export const AGENT_PERSONAL_REQUEST = 'personal.agentRequest'

const profileKeySchema = z.custom<AgentProfileKey>((value) => agentProfileKeySchema.safeParse(value).success, 'Not an agent profile key.')

export const agentProfileWriteSchema = z.object({
  set: agentProfileSchema,
  reset: z.array(profileKeySchema).max(AGENT_PROFILE_MAX_ENTRIES).default([]),
}).strict()
export type AgentProfileWrite = z.output<typeof agentProfileWriteSchema>

const fontOverrideSchema = z.string().trim().min(1).max(FONT_FAMILY_PREFERENCE_MAX_LENGTH).nullable()

const keyComboSchema = z.object({
  code: z.string().min(1).max(40),
  alt: z.boolean().optional(),
  shift: z.boolean().optional(),
  meta: z.boolean().optional(),
  ctrl: z.boolean().optional(),
  mod: z.boolean().optional(),
}).strict()

export const agentDeviceSettingsSchema = z.object({
  voiceModeEnabled: z.boolean().describe('When on, the composer starts to listen when it is empty, focused, and visible.'),
  autoSendVoiceTranscripts: z.boolean(),
  vadSilenceMs: z.number().int().min(1000).max(8000).describe('The silence that ends a voice prompt, in milliseconds.'),
  defaultEditor: z.enum(EDITOR_IDS).nullable(),
  fallbackTerminal: z.enum(TERMINAL_APP_IDS).nullable().describe('The terminal app for Open in terminal, worktree terminals, and editors that run in a terminal.'),
  fontSmoothing: z.boolean(),
  clientAnalyticsEnabled: z.boolean().nullable().describe('When on, this client sends its own analytics. Null: the person did not choose yet, which counts as off.'),
  fontFamilyOverride: fontOverrideSchema.describe('An installed font family for the interface on this device. Null uses the synced preset (personal fontFamily).'),
  codeFontFamilyOverride: fontOverrideSchema.describe('An installed font family for code on this device. Null uses the synced preset (personal codeFontFamily).'),
  documentFontFamilyOverride: fontOverrideSchema.describe('An installed font family for documents on this device. Null uses the synced preset (personal documentFontFamily).'),
  promptFontFamilyOverride: fontOverrideSchema.describe('An installed font family for the prompt on this device. Null uses the synced preset (personal promptFontFamily).'),
  zoomFactor: z.number().min(ZOOM_FACTOR_MIN).max(ZOOM_FACTOR_MAX),
  keybindings: z.record(z.string().min(1).max(100), keyComboSchema.nullable()).refine((bindings) => Object.keys(bindings).length <= 500).describe('Shortcut overrides by binding id. The map replaces the current overrides. Null removes the shortcut of a binding. A binding not named uses its default shortcut.'),
}).strict()
export type AgentDeviceSettings = z.output<typeof agentDeviceSettingsSchema>

export const agentDeviceSettingsPatchSchema = agentDeviceSettingsSchema.extend({ clientAnalyticsEnabled: z.boolean() }).partial()
export type AgentDeviceSettingsPatch = z.output<typeof agentDeviceSettingsPatchSchema>

export const agentPersonalRequestSchema = z.object({
  settings: personalSettingsDocumentSchema.optional(),
  profile: agentProfileWriteSchema.optional(),
  device: agentDeviceSettingsPatchSchema.optional(),
}).strict()
export type AgentPersonalRequest = z.output<typeof agentPersonalRequestSchema>

const [, skillEntrySchema, integrationEntrySchema] = agentProfileEntrySchema.options

export const agentProfileSummarySchema = z.array(z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('file'),
    provider: seatProviderSchema,
    path: z.string(),
    bytes: z.number().int().nonnegative(),
    hash: z.string(),
    executable: z.boolean().optional(),
  }).strict(),
  skillEntrySchema,
  integrationEntrySchema,
])).max(AGENT_PROFILE_MAX_ENTRIES)
export type AgentProfileSummary = z.output<typeof agentProfileSummarySchema>

export const agentPersonalReplySchema = z.discriminatedUnion('ok', [
  z.object({ ok: z.literal(true), settings: personalSettingsDocumentSchema, profile: agentProfileSummarySchema, device: agentDeviceSettingsSchema.nullable() }),
  z.object({ ok: z.literal(false), error: z.string().max(500) }),
])
export type AgentPersonalReply = z.output<typeof agentPersonalReplySchema>
