// ─── Host config ───
//
// What a host owns about itself and serves to the clients that administer it:
// which Solus tools its agents may use, where it exports telemetry, how long it
// keeps archived automations and unfiled recordings, whether it continues
// sessions after a restart, which projects warm review guides, and whether its
// own analytics emitter runs.
//
// A person's choices are not here. They are personal settings
// (`settings.ts`): a profile on each client, synced to the account when the
// person turns sync on, and sent to a host with the work that needs them
// (plans/018). Device choices stay on the device.

import { z } from 'zod'
import { CONFIGURABLE_SOLUS_TOOL_NAMES, type SolusToolPreferences } from './agent-tools'
import type { OtelSettings } from './types'

export interface HostConfig {
  /** Allow desktop clients to forward this host’s loopback preview ports. */
  previewTunnelEnabled: boolean
  /** The https origin where the person's own ingress serves this host, for outside apps (plans/035 §0.8). Empty: none. */
  publicAddress: string
  /** Update only the native agent packages this host installed through Solus. */
  agentAutoUpdates: boolean
  solusTools: SolusToolPreferences
  /** Restart continuation policy; managed cloud hosts always disable it. */
  continueSessionsAfterHostRestart: boolean
  /** Remove clean, integrated Solus worktrees on this personal host. */
  worktreeCleanupEnabled: boolean
  /**
   * Keyed by project path on this host. The same map on another machine would
   * name directories that do not exist there.
   */
  reviewWarmingByProject: Record<string, boolean>
  archivedAutomationRetentionDays: number
  /** Days the host keeps a recording that is not filed on a task or a pull
   *  request, and not sent to an agent. */
  unfiledRecordingRetentionDays: number
  /** Where this host sends its own telemetry. `headers` carries collector credentials. */
  otel: OtelSettings
  /** This host's analytics emitter. A client's own emitter is a device setting. */
  analyticsEnabled: boolean
}

export const DEFAULT_OTEL_SETTINGS: OtelSettings = {
  enabled: false,
  endpoint: '',
  headers: '',
  exportMetrics: true,
  exportTraces: true,
}

/**
 * The nested key arrives as a partial — the Telemetry panel toggles one switch
 * at a time — so this only checks shape. Normalization happens in
 * `mergeHostConfig`, after the patch is merged onto the current value.
 */
const otelPatchSchema = z.object({
  enabled: z.boolean().optional(),
  endpoint: z.string().optional(),
  headers: z.string().optional(),
  exportMetrics: z.boolean().optional(),
  exportTraces: z.boolean().optional(),
}).strict()

/** Enabling with no endpoint would be a switch that reports "on" while
 *  exporting nowhere, so the endpoint is part of being enabled. The endpoint is
 *  stripped of the trailing slash that would otherwise produce `host//v1/traces`. */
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

/**
 * One row per key: how a patch value validates, and what the key is before
 * anyone sets it. A stored file heals one bad key to
 * its default (`.catch`) rather than losing the whole config; a key where a wrong
 * value is worse than a refused one (`solusTools`, retention) does not heal.
 */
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
  otel: field(otelPatchSchema.catch({}), DEFAULT_OTEL_SETTINGS),
  analyticsEnabled: field(z.boolean().catch(true), true),
} satisfies HostConfigFieldTable

export type HostConfigKey = keyof typeof HOST_CONFIG_FIELDS

export function isHostConfigKey(key: string): key is HostConfigKey {
  return Object.hasOwn(HOST_CONFIG_FIELDS, key)
}

export const HOST_CONFIG_KEYS: readonly HostConfigKey[] = Object.keys(HOST_CONFIG_FIELDS).filter(isHostConfigKey)

type HostConfigColumn<Column extends keyof HostConfigField<unknown, unknown>> = {
  [K in HostConfigKey]: (typeof HOST_CONFIG_FIELDS)[K][Column]
}

/** One column of the table, read out as an object keyed like the table. */
function column<Column extends keyof HostConfigField<unknown, unknown>>(name: Column): HostConfigColumn<Column> {
  // SAFETY: every `HostConfigKey` contributes one entry, so the result has exactly the table's keys.
  return Object.fromEntries(HOST_CONFIG_KEYS.map((key) => [key, HOST_CONFIG_FIELDS[key][name]])) as HostConfigColumn<Column>
}

/** Unknown keys are refused: a person's or a device's key has no place on a host. */
export const hostConfigPatchSchema = z.object(column('patch')).partial().strict()

export type HostConfigPatch = z.infer<typeof hostConfigPatchSchema>

export const DEFAULT_HOST_CONFIG: HostConfig = column('default')

/**
 * Never sent to an agent in any form. `otel.headers` carries the credentials
 * for the operator's collector, so the whole key is withheld.
 */
export const HOST_CONFIG_AGENT_HIDDEN_KEYS: readonly HostConfigKey[] = ['otel']

/** Host access controls (how the machine is reached) and collector credentials are writable only through host administration. */
export const agentHostConfigPatchSchema = hostConfigPatchSchema.omit({ otel: true, previewTunnelEnabled: true, publicAddress: true, worktreeCleanupEnabled: true })

/**
 * The host config keys that do not name this machine: a signed-out person's Sync
 * settings copies them to a new host and spreads each change of them to their
 * other synced hosts (docs/plans/settings-sync-hosts.md). Every other key is bound
 * to one machine (`MACHINE_HOST_CONFIG_KEYS`) and stays on its host.
 */
export const SHARED_HOST_CONFIG_KEYS = [
  'solusTools',
  'continueSessionsAfterHostRestart',
  'archivedAutomationRetentionDays',
  'unfiledRecordingRetentionDays',
  'otel',
  'analyticsEnabled',
] as const satisfies readonly HostConfigKey[]

/** Network access to this machine's ports, the agent binaries installed on it, and paths on its disk. */
export const MACHINE_HOST_CONFIG_KEYS = ['previewTunnelEnabled', 'publicAddress', 'agentAutoUpdates', 'reviewWarmingByProject', 'worktreeCleanupEnabled'] as const satisfies readonly HostConfigKey[]

export type SharedHostConfigKey = (typeof SHARED_HOST_CONFIG_KEYS)[number]

/** The shared keys of a config or a patch, as a patch; the machine-bound keys are left out. */
export function sharedHostConfigOf(config: HostConfigPatch | HostConfig): HostConfigPatch {
  const shared: HostConfigPatch = {}
  for (const key of SHARED_HOST_CONFIG_KEYS) {
    if (config[key] !== undefined) Object.assign(shared, { [key]: structuredClone(config[key]) })
  }
  return shared
}

/**
 * The caller's own TypeSafe key (docs/plans/access-model.md §2.6). Contains no
 * credential value.
 */
export interface TypeSafeKeyStatus {
  /** `host`: this host keeps it (the host's user on their own machine).
   *  `account`: it belongs in the caller's Solus account. `none`: a guest. */
  location: 'host' | 'account' | 'none'
  /** `environment` is the `TYPESAFE_API_KEY` the host's user launched it with. */
  source: 'saved' | 'environment' | null
}

export interface HostConfigSnapshot {
  config: HostConfig
  worktreeCleanupUnavailable?: true
}

/** Applies a validated patch. Only keys the patch actually carries change. */
export function mergeHostConfig(base: HostConfig, patch: HostConfigPatch): HostConfig {
  const next = { ...base }
  for (const [key, value] of Object.entries(patch)) {
    if (value !== undefined) Object.assign(next, { [key]: value })
  }
  // The nested keys merge onto the current value rather than replacing it: a
  // panel that toggles one switch sends one field.
  if (patch.otel) next.otel = normalizeOtelSettings({ ...base.otel, ...patch.otel })
  if (patch.solusTools) next.solusTools = { ...base.solusTools, ...patch.solusTools }
  return next
}
