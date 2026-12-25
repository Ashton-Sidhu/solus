






import { z } from 'zod'
import { CONFIGURABLE_SOLUS_TOOL_NAMES, type SolusToolPreferences } from './agent-tools'
import { DEFAULT_GITHUB_ACCOUNT_CHOICE, type GithubAccountChoice } from './github-auth'
import type { OtelSettings } from './types'

export interface HostConfig {
  previewTunnelEnabled: boolean
  publicAddress: string
  agentAutoUpdates: boolean
  solusTools: SolusToolPreferences
  continueSessionsAfterHostRestart: boolean
  worktreeCleanupEnabled: boolean
  reviewWarmingByProject: Record<string, boolean>
  archivedAutomationRetentionDays: number
  unfiledRecordingRetentionDays: number
  sessionRepositoryRetentionDays: number
  otel: OtelSettings
  analyticsEnabled: boolean
  githubAccounts: GithubAccountChoice
}

export const DEFAULT_OTEL_SETTINGS: OtelSettings = {
  enabled: false,
  endpoint: '',
  headers: '',
  exportMetrics: true,
  exportTraces: true,
}

const githubLoginSchema = z.string().trim().min(1).max(39)

const githubAccountRulesSchema = (key: z.ZodString) => z.record(key.trim().toLowerCase().min(1), githubLoginSchema)

const githubAccountsPatchSchema = z.object({
  account: githubLoginSchema.optional(),
  owners: githubAccountRulesSchema(z.string().regex(/^\s*[^/\s]+\s*$/)),
  repositories: githubAccountRulesSchema(z.string().regex(/^\s*[^/\s]+\/[^/\s]+\s*$/)),
}).strict()

const otelPatchSchema = z.object({
  enabled: z.boolean().optional(),
  endpoint: z.string().optional(),
  headers: z.string().optional(),
  exportMetrics: z.boolean().optional(),
  exportTraces: z.boolean().optional(),
}).strict()

export function normalizeOtelSettings(otel: Partial<OtelSettings> | undefined): OtelSettings {
  if (!otel) return { ...DEFAULT_OTEL_SETTINGS }
  const endpoint = (otel.endpoint ?? '').trim().replace(/\/+$/, '')
  return {
    enabled: otel.enabled === true && endpoint.length > 0,
    endpoint,
    headers: (otel.headers ?? '').trim(),
    exportMetrics: otel.exportMetrics !== false,
    exportTraces: otel.exportTraces !== false,
  }
}

interface HostConfigField<Value, Patch> {
  patch: z.ZodType<Patch, unknown>
  default: Value
}

type HostConfigFieldTable = { [K in keyof HostConfig]: HostConfigField<HostConfig[K], unknown> }

function field<const Value, Patch>(
  patch: z.ZodType<Patch, unknown>,
  defaultValue: Value,
): HostConfigField<Value, Patch> {
  return { patch, default: defaultValue }
}

export const HOST_CONFIG_FIELDS = {
  previewTunnelEnabled: field(z.boolean().describe("Allow connected desktop clients to forward this host’s loopback preview ports."), true),
  publicAddress: field(z.union([z.literal(''), z.url({ protocol: /^https$/ }).transform((url) => new URL(url).origin)]).describe('The https origin where your own ingress (a reverse proxy, or a tunnel of your own) serves this host, so outside apps can reach /mcp, and webhooks get a URL there, without a Solus account. Empty for none.'), ''),
  agentAutoUpdates: field(z.boolean().describe('Automatically download, verify, and select new native agent releases installed through Solus on this host. Active agent processes keep their current version. Other installations remain under their existing package manager.'), true),
  solusTools: field(z.partialRecord(z.enum(CONFIGURABLE_SOLUS_TOOL_NAMES), z.boolean()).describe('Solus agent tools on or off on this host, by tool name. A tool that is off is removed from the tool list of every agent and refused if called. A tool not named is on.'), {}),
  continueSessionsAfterHostRestart: field(z.boolean().catch(true), true),
  worktreeCleanupEnabled: field(z.boolean().describe('Automatically remove clean, integrated Solus worktrees on this personal host. Off by default.'), false),
  reviewWarmingByProject: field(z.record(z.string(), z.boolean()).catch({}).describe('By project path on this host: when true, the host writes review guides before they are asked for, for open pull requests that are not drafts, when their head has not changed for a minute.'), {}),
  archivedAutomationRetentionDays: field(z.number().int().min(1).max(3650), 30),
  unfiledRecordingRetentionDays: field(z.number().int().min(1).max(3650).describe('Browser recordings that are not filed on an issue or a pull request, or sent to an agent, are deleted after this number of days.'), 30),
  sessionRepositoryRetentionDays: field(z.number().int().min(1).max(3650).describe('The local copy of a session is deleted after this number of days without activity, if the host can make it again from the transcript of the agent. Sessions with a copy in Solus Cloud keep theirs.'), 180),
  otel: field(otelPatchSchema.catch({}), DEFAULT_OTEL_SETTINGS),
  analyticsEnabled: field(z.boolean().catch(true), true),
  githubAccounts: field(githubAccountsPatchSchema.describe('The gh login on this host that reads and writes GitHub for each repository on github.com: `repositories` by owner/name first, then `owners`, then `account`. A login that gh does not hold gives way to the next. With none, gh uses its active login.'), DEFAULT_GITHUB_ACCOUNT_CHOICE),
} satisfies HostConfigFieldTable

export type HostConfigKey = keyof typeof HOST_CONFIG_FIELDS

export function isHostConfigKey(key: string): key is HostConfigKey {
  return Object.hasOwn(HOST_CONFIG_FIELDS, key)
}

export const HOST_CONFIG_KEYS: readonly HostConfigKey[] = Object.keys(HOST_CONFIG_FIELDS).filter(isHostConfigKey)

type HostConfigColumn<Column extends keyof HostConfigField<unknown, unknown>> = {
  [K in HostConfigKey]: (typeof HOST_CONFIG_FIELDS)[K][Column]
}

function column<Column extends keyof HostConfigField<unknown, unknown>>(name: Column): HostConfigColumn<Column> {
  return Object.fromEntries(HOST_CONFIG_KEYS.map((key) => [key, HOST_CONFIG_FIELDS[key][name]])) as HostConfigColumn<Column>
}

export const hostConfigPatchSchema = z.object(column('patch')).partial().strict()

export type HostConfigPatch = z.infer<typeof hostConfigPatchSchema>

export const DEFAULT_HOST_CONFIG: HostConfig = column('default')

export const HOST_CONFIG_AGENT_HIDDEN_KEYS: readonly HostConfigKey[] = ['otel', 'githubAccounts']

export const agentHostConfigPatchSchema = hostConfigPatchSchema.omit({ otel: true, githubAccounts: true, previewTunnelEnabled: true, publicAddress: true, worktreeCleanupEnabled: true })

export const SHARED_HOST_CONFIG_KEYS = [
  'solusTools',
  'continueSessionsAfterHostRestart',
  'archivedAutomationRetentionDays',
  'unfiledRecordingRetentionDays',
  'sessionRepositoryRetentionDays',
  'otel',
  'analyticsEnabled',
] as const satisfies readonly HostConfigKey[]

export const MACHINE_HOST_CONFIG_KEYS = ['previewTunnelEnabled', 'publicAddress', 'agentAutoUpdates', 'reviewWarmingByProject', 'worktreeCleanupEnabled', 'githubAccounts'] as const satisfies readonly HostConfigKey[]

export type SharedHostConfigKey = (typeof SHARED_HOST_CONFIG_KEYS)[number]

export function sharedHostConfigOf(config: HostConfigPatch | HostConfig): HostConfigPatch {
  const shared: HostConfigPatch = {}
  for (const key of SHARED_HOST_CONFIG_KEYS) {
    if (config[key] !== undefined) Object.assign(shared, { [key]: structuredClone(config[key]) })
  }
  return shared
}

export interface HostConfigSnapshot {
  config: HostConfig
  worktreeCleanupUnavailable?: true
}

export function mergeHostConfig(base: HostConfig, patch: HostConfigPatch): HostConfig {
  const next = { ...base }
  for (const [key, value] of Object.entries(patch)) {
    if (value !== undefined) Object.assign(next, { [key]: value })
  }
  if (patch.otel) next.otel = normalizeOtelSettings({ ...base.otel, ...patch.otel })
  if (patch.solusTools) next.solusTools = { ...base.solusTools, ...patch.solusTools }
  return next
}
