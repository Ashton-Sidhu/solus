import { z } from 'zod'
import { SOLUS_TOOL_GROUPS, isSolusToolEnabled, type SolusToolPreferences } from '@solus/contracts/agent-tools'
import { DEFAULT_HOST_CONFIG, type HostConfig, type HostConfigKey, type HostConfigPatch } from '@solus/contracts/host-config'
import type { SolusAPI } from '@solus/contracts/host-api'
import type { HostPolicies } from '@solus/contracts/host-policies'
import { policySourceLabel, type ManagedHostKey } from '@solus/contracts/policy'
import { agentForProject, changeProjectProviderOverride, providerProjectOverride, type ProjectProviderChange } from '@solus/contracts/provider-instance-models'
import { INSTANCE_PROVIDERS, type InstanceProvider, type ProviderInstancesSnapshot, type ProviderInstancesWrite, type ProviderProjectOverride } from '@solus/contracts/provider-instances'
import { DEFAULT_PERSONAL_SETTINGS, type PersonalSettingKey, type PersonalSettings, type PersonalSettingsDocument, type PersonalSettingsPatch } from '@solus/contracts/settings'
import { AGENT_LABELS, type AgentId, type AgentMetadata, type ProjectConfig } from '@solus/contracts/types'
import { worktreeBranchPreview } from '@solus/contracts/worktree-branch-naming'
import { settingsDefinitions } from './settings-definitions'
import { sourceControlWritingOptions } from './settings-source-control'

export type ApplyHostApi = Pick<SolusAPI,
  | 'configGet' | 'configUpdate'
  | 'personalSettingsGet' | 'personalSettingsPatch'
  | 'hostWebhookSettingsRead' | 'hostWebhookSettingsUpdate'
  | 'providerInstancesGet' | 'providerInstancesWrite'
  | 'projectConfigLoad' | 'projectConfigSave'
  | 'start'>

/** A host, or one checkout of a project on it. */
export interface ApplyPlace {
  hostId: string
  path?: string
}

export interface PlaceCopy {
  config?: HostConfig
  worktreeCleanupUnavailable?: boolean
  personal?: PersonalSettingsDocument
  webhookHold?: boolean | null
  providers?: ProviderInstancesSnapshot
  projectConfig?: ProjectConfig | null
  agents?: readonly AgentMetadata[]
}

type CopyPart = 'config' | 'personal' | 'webhookHold' | 'providers' | 'projectConfig' | 'agents'

export type ApplyPage = 'general' | 'appearance' | 'chat' | 'notifications' | 'voice' | 'providers' | 'sessions' | 'tools' | 'source-control' | 'review' | 'api-access' | 'host' | 'telemetry'

/** What a page shows: a page of the web settings, or the ids of the settings on a mobile page. */
export type ApplyListing = ApplyPage | readonly string[]

export type ApplyIssue =
  | { kind: 'shorter'; text: string; summary: string }
  | { kind: 'model'; text: string; summary: string }
  | { kind: 'blocked'; text: string; summary: string }

export interface ApplyGuard {
  mayWriteHostConfig: boolean
  policies: HostPolicies
}

interface PlaceChange {
  config: HostConfigPatch
  personal: PersonalSettingsPatch
  webhookHold?: boolean
  projectConfig: Partial<ProjectConfig>
  projectProviders: ProjectProviderChange[]
  providers: ((snapshot: ProviderInstancesSnapshot) => ProviderInstancesWrite['change'])[]
}

export interface ApplySetting {
  id: string
  page: ApplyPage
  label: string
  parts: readonly CopyPart[]
  isKnown(copy: PlaceCopy, place: ApplyPlace): boolean
  text(copy: PlaceCopy, place: ApplyPlace): string
  isSame(left: PlaceCopy, leftPlace: ApplyPlace, right: PlaceCopy, rightPlace: ApplyPlace): boolean
  issue(from: PlaceCopy, fromPlace: ApplyPlace, to: PlaceCopy, toPlace: ApplyPlace, guard: ApplyGuard): ApplyIssue | null
  addChange(change: PlaceChange, from: PlaceCopy, fromPlace: ApplyPlace): void
}

interface SettingRule<V> {
  id: string
  page: ApplyPage
  label: string
  parts: readonly CopyPart[]
  /** Undefined: this place does not have the setting. */
  read(copy: PlaceCopy, place: ApplyPlace): V | undefined
  text(value: V, copy: PlaceCopy): string
  issue?(value: V, current: V | undefined, to: PlaceCopy, toPlace: ApplyPlace, guard: ApplyGuard, from: PlaceCopy): ApplyIssue | null
  change(value: V, change: PlaceChange): void
}

function sameValue<V>(left: V, right: V): boolean {
  return left === right || JSON.stringify(left) === JSON.stringify(right)
}

function setting<V>(definition: SettingRule<V>): ApplySetting {
  return {
    id: definition.id,
    page: definition.page,
    label: definition.label,
    parts: definition.parts,
    isKnown: (copy, place) => definition.read(copy, place) !== undefined,
    text: (copy, place) => {
      const value = definition.read(copy, place)
      return value === undefined ? 'Not available' : definition.text(value, copy)
    },
    isSame: (left, leftPlace, right, rightPlace) => sameValue(definition.read(left, leftPlace), definition.read(right, rightPlace)),
    issue: (from, fromPlace, to, toPlace, guard) => {
      const value = definition.read(from, fromPlace)
      return value === undefined ? null : definition.issue?.(value, definition.read(to, toPlace), to, toPlace, guard, from) ?? null
    },
    addChange: (change, from, fromPlace) => {
      const value = definition.read(from, fromPlace)
      if (value !== undefined) definition.change(value, change)
    },
  }
}

const onOff = (value: boolean): string => value ? 'On' : 'Off'
const days = (value: number): string => value === 1 ? '1 day' : `${value} days`

function textOf(value: string, empty: string): string {
  const line = value.trim().split('\n')[0] ?? ''
  return line ? line.length > 32 ? `${line.slice(0, 31)}…` : line : empty
}

function blocked(text: string, summary: string): ApplyIssue {
  return { kind: 'blocked', text, summary }
}

function configIssue(key: ManagedHostKey | null, guard: ApplyGuard): ApplyIssue | null {
  if (!guard.mayWriteHostConfig) return blocked('You cannot change this host', 'you cannot change')
  const rule = key ? guard.policies.hostSetting(key) : null
  return rule ? blocked(`Managed by ${policySourceLabel(rule.source)}`, 'managed by a policy') : null
}

function configSetting<K extends HostConfigKey>(page: ApplyPage, key: K, label: string, managed: ManagedHostKey | null, text: (value: HostConfig[K]) => string): ApplySetting {
  return setting<HostConfig[K]>({
    id: `host.${key}`,
    page,
    label,
    parts: ['config'],
    read: (copy) => copy.config?.[key],
    text,
    issue: (_value, _current, _to, _place, guard) => configIssue(managed, guard),
    change: (value, change) => { Object.assign(change.config, { [key]: structuredClone(value) }) },
  })
}

function retentionSetting(key: 'archivedAutomationRetentionDays' | 'unfiledRecordingRetentionDays', label: string, items: string): ApplySetting {
  return setting<number>({
    id: `host.${key}`,
    page: 'host',
    label,
    parts: ['config'],
    read: (copy) => copy.config?.[key],
    text: days,
    issue: (value, current, _to, _place, guard) => configIssue(key, guard)
      ?? (current !== undefined && value < current ? { kind: 'shorter', text: `Would delete old ${items}`, summary: `would lose old ${items}` } : null),
    change: (value, change) => { change.config[key] = value },
  })
}

export function solusToolLabel(name: string): string {
  if (name === 'solus_session_start') return 'Start sessions and delegate tasks'
  if (name === 'read_session_exchange') return 'Read session results and task status'
  if (name === 'solus_session_stop') return 'Stop sessions and cancel tasks'
  if (name === 'browser_status') return 'Browser status, tabs, profiles, downloads and permissions'
  if (name === 'browser_navigate') return 'Browser navigation, viewport and appearance'
  if (name === 'browser_manage') return 'Browser bookmarks and history'
  if (name === 'browser_record') return 'Browser recording'
  if (name === 'browser_act') return 'Browser actions and file uploads'
  const words = name.replaceAll('_', ' ')
  return words.charAt(0).toUpperCase() + words.slice(1)
}

type ToolName = keyof SolusToolPreferences

function toolsSetting(id: string, label: string, tools: readonly ToolName[]): ApplySetting {
  return setting<boolean[]>({
    id: `tools.${id}`,
    page: 'tools',
    label,
    parts: ['config'],
    read: (copy) => copy.config ? tools.map((name) => isSolusToolEnabled(name, copy.config!.solusTools)) : undefined,
    text: (states) => {
      const on = states.filter(Boolean).length
      return on === states.length ? 'On' : on === 0 ? 'Off' : `${on} of ${states.length} on`
    },
    issue: (_value, _current, _to, _place, guard) => {
      const denied = configIssue(null, guard)
      if (denied) return denied
      const rule = guard.policies.hostSetting('solusTools')
      return rule && tools.some((name) => rule.value[name] !== undefined) ? blocked(`Managed by ${policySourceLabel(rule.source)}`, 'managed by a policy') : null
    },
    change: (states, change) => {
      change.config.solusTools = { ...change.config.solusTools, ...Object.fromEntries(tools.map((name, index) => [name, states[index]])) }
    },
  })
}

const TOOL_GROUP_SETTINGS = SOLUS_TOOL_GROUPS.map((group) => ({ group, setting: toolsSetting(group.id, `${group.label} tools`, group.tools) }))

/** One changed tool copies alone. More than one in a group copies the group. */
function changedToolSettings(before: PlaceCopy, after: PlaceCopy): ApplySetting[] {
  const old = before.config?.solusTools
  const now = after.config?.solusTools
  if (!old || !now) return []
  return TOOL_GROUP_SETTINGS.flatMap(({ group, setting: whole }) => {
    const changed = group.tools.filter((name) => isSolusToolEnabled(name, old) !== isSolusToolEnabled(name, now))
    if (changed.length === 0) return []
    return changed.length === 1 && group.tools.length > 1 ? [toolsSetting(changed[0]!, solusToolLabel(changed[0]!), changed)] : [whole]
  })
}

const HOST_SETTINGS: readonly ApplySetting[] = [
  retentionSetting('archivedAutomationRetentionDays', settingsDefinitions['host.delete-archived-automations-after'].label, 'automations'),
  retentionSetting('unfiledRecordingRetentionDays', settingsDefinitions['host.delete-unfiled-recordings-after'].label, 'recordings'),
  configSetting('host', 'previewTunnelEnabled', 'Preview tunnel', 'previewTunnelEnabled', onOff),
  configSetting('api-access', 'continueSessionsAfterHostRestart', 'Continue sessions after a restart', 'continueSessionsAfterHostRestart', onOff),
  setting<boolean>({
    id: 'webhooks.hold',
    page: 'host',
    label: 'Hold webhooks while offline',
    parts: ['webhookHold'],
    read: (copy) => copy.webhookHold ?? undefined,
    text: onOff,
    issue: (_value, current) => current === undefined ? blocked('Not connected to Solus Cloud', 'not connected to Solus Cloud') : null,
    change: (value, change) => { change.webhookHold = value },
  }),
  configSetting('api-access', 'agentAutoUpdates', 'Automatic agent updates', null, onOff),
  configSetting('telemetry', 'analyticsEnabled', 'Share anonymous analytics', 'analyticsEnabled', onOff),
  configSetting('telemetry', 'otel', 'OpenTelemetry export', 'otel', (otel) => otel.enabled ? textOf(otel.endpoint.replace(/^https?:\/\//, ''), 'On') : 'Off'),
  setting<boolean>({
    id: 'host.worktreeCleanupEnabled',
    page: 'source-control',
    label: 'Automatic worktree cleanup',
    parts: ['config'],
    read: (copy) => copy.config?.worktreeCleanupEnabled,
    text: onOff,
    issue: (_value, _current, to, _place, guard) => configIssue(null, guard)
      ?? (to.worktreeCleanupUnavailable ? blocked('Not available on shared hosts', 'shared') : null),
    change: (value, change) => { change.config.worktreeCleanupEnabled = value },
  }),
  ...TOOL_GROUP_SETTINGS.map((entry) => entry.setting),
]

interface NamedModel {
  provider: AgentId
  model: string | null | undefined
}

function modelLabel({ provider, model }: NamedModel, agents: readonly AgentMetadata[] | undefined): string {
  if (!model) return 'Built-in default'
  const agent = agents?.find((candidate) => candidate.id === provider)
  return agent?.modelProfiles?.[model]?.label ?? agent?.models.find((candidate) => candidate.id === model)?.label ?? model
}

function isModelOffered({ provider, model }: NamedModel, agents: readonly AgentMetadata[]): boolean {
  const metadata = agents.find((candidate) => candidate.id === provider)
  if (!metadata) return false
  const agent = agentForProject(metadata)
  return agent.available !== false && (!model || agent.models.some((candidate) => candidate.id === model))
}

function modelIssue(named: NamedModel | null, to: PlaceCopy, from: PlaceCopy): ApplyIssue | null {
  if (!named || !to.agents || isModelOffered(named, to.agents)) return null
  const label = named.model ? modelLabel(named, from.agents) : AGENT_LABELS[named.provider]
  return { kind: 'model', text: `${label} is not available here`, summary: `without ${label}` }
}

type PersonalPick = Pick<PersonalSettingsDocument, PersonalSettingKey>

interface PersonalWording {
  text?(values: PersonalSettings, agents: readonly AgentMetadata[] | undefined): string
  model?(values: PersonalSettings): NamedModel | null
}

function personalSetting(page: ApplyPage, id: string, label: string, keys: readonly PersonalSettingKey[], wording: PersonalWording = {}): ApplySetting {
  const valuesOf = (stored: PersonalPick): PersonalSettings => ({ ...DEFAULT_PERSONAL_SETTINGS, ...stored })
  const text = wording.text ?? ((values: PersonalSettings) => scalarText(values, keys))
  return {
    ...setting<PersonalPick>({
      id: `personal.${id}`,
      page,
      label,
      parts: wording.model ? ['personal', 'agents'] : ['personal'],
      read: (copy) => {
        if (!copy.personal) return undefined
        const picked: PersonalPick = {}
        for (const key of keys) if (Object.hasOwn(copy.personal, key)) Object.assign(picked, { [key]: copy.personal[key] })
        return picked
      },
      text: (stored, copy) => text(valuesOf(stored), copy.agents),
      issue: (stored, _current, to, _place, _guard, from) => modelIssue(wording.model?.(valuesOf(stored)) ?? null, to, from),
      change: (stored, change) => {
        for (const key of keys) {
          if (Object.hasOwn(stored, key)) Object.assign(change.personal.set, { [key]: structuredClone(stored[key]) })
          else change.personal.reset.push(key)
        }
      },
    }),
    // A stored default and no stored value act the same.
    isSame: (left, _leftPlace, right) => !!left.personal && !!right.personal
      && keys.every((key) => sameValue(valuesOf(left.personal!)[key], valuesOf(right.personal!)[key])),
  }
}

const scalarSchema = z.union([
  z.boolean().transform(onOff),
  z.number().transform(String),
  z.string().transform((value) => textOf(sentence(value), 'Empty')),
])

function scalarText(values: PersonalSettings, keys: readonly PersonalSettingKey[]): string {
  const value = keys.length === 1 ? values[keys[0]!] : null
  if (Array.isArray(value)) return value.length === 0 ? 'None' : value.length === 1 ? '1 item' : `${value.length} items`
  const scalar = scalarSchema.safeParse(value)
  if (scalar.success) return scalar.data
  return keys.every((key) => sameValue(values[key], DEFAULT_PERSONAL_SETTINGS[key])) ? 'Default' : 'Custom'
}

function sentence(value: string): string {
  return value.charAt(0).toUpperCase() + value.slice(1)
}

const copyLabel = (key: keyof typeof settingsDefinitions): string => settingsDefinitions[key].label

const SOURCE_CONTROL_BRANCH_NAMES = 'Branch names'

const PERSONAL_SETTINGS: readonly ApplySetting[] = [
  personalSetting('general', 'textGenerationModel', copyLabel('general.text-generation-model'), ['textGenerationModel'], {
    text: (values, agents) => modelLabel(values.textGenerationModel, agents),
    model: (values) => values.textGenerationModel,
  }),
  personalSetting('general', 'autoRenameSessions', copyLabel('general.auto-rename'), ['autoRenameSessions']),
  personalSetting('appearance', 'themeMode', copyLabel('appearance.section-theme'), ['themeMode']),
  personalSetting('appearance', 'colorTheme', copyLabel('appearance.section-color-theme'), ['colorTheme'], {
    text: ({ colorTheme }) => colorTheme.light === colorTheme.dark ? sentence(colorTheme.light) : `${sentence(colorTheme.light)}, ${sentence(colorTheme.dark)}`,
  }),
  personalSetting('appearance', 'themeCss', copyLabel('appearance.custom-css'), ['themeCss'], { text: ({ themeCss }) => themeCss.trim() ? 'Custom' : 'None' }),
  personalSetting('appearance', 'conversationWidth', copyLabel('appearance.conversation-width'), ['conversationWidth']),
  personalSetting('appearance', 'sidebar', 'Sidebar', ['sidebarView', 'sidebarPlaces', 'sidebarRowLayout', 'sidebarRowActions', 'sidebarTooltipItems', 'sidebarMotionMs']),
  personalSetting('appearance', 'projectPanel', copyLabel('appearance.project-panel-items'), ['projectPanelOrder', 'projectPanelHiddenItems']),
  personalSetting('appearance', 'fonts', 'Fonts and text sizes', ['fontFamily', 'fontSize', 'promptFontFamily', 'promptFontSize', 'documentFontFamily', 'documentFontSize', 'codeFontFamily', 'codeFontSize']),
  personalSetting('appearance', 'assistantTextOpacity', copyLabel('appearance.reply-opacity'), ['assistantTextOpacity'], { text: (values) => `${values.assistantTextOpacity}%` }),
  personalSetting('chat', 'openAtLastMessage', copyLabel('chat.open-at-last-message'), ['openAtLastMessage']),
  personalSetting('chat', 'responseStreamingMode', copyLabel('chat.response-streaming'), ['responseStreamingMode']),
  personalSetting('chat', 'showDiffSummaryAfterTurn', copyLabel('chat.turn-diff-summary'), ['showDiffSummaryAfterTurn']),
  personalSetting('chat', 'keepDiffSummaryOnEarlierTurns', copyLabel('chat.keep-turn-diff-summary'), ['keepDiffSummaryOnEarlierTurns']),
  personalSetting('chat', 'hideServerBackgroundWork', copyLabel('chat.hide-server-background-work'), ['hideServerBackgroundWork']),
  personalSetting('chat', 'autoOpenArtifacts', copyLabel('chat.auto-open-artifacts'), ['autoOpenArtifacts']),
  personalSetting('chat', 'artifactChipSize', copyLabel('chat.artifact-chip-size'), ['artifactChipSize']),
  personalSetting('chat', 'showToolCalls', copyLabel('chat.show-tool-calls'), ['showToolCalls']),
  personalSetting('chat', 'collapseComposerWhenIdle', copyLabel('chat.collapse-composer'), ['collapseComposerWhenIdle']),
  personalSetting('notifications', 'notifications', 'Notifications', ['notifications']),
  personalSetting('voice', 'voiceDictionary', 'Dictation dictionary', ['voiceDictionary']),
  personalSetting('sessions', 'defaultModel', copyLabel('sessions.default-model'), ['activeAgent', 'defaultModels', 'modelOptionsByProvider'], {
    text: (values, agents) => {
      const model = values.defaultModels[values.activeAgent]
      return model ? modelLabel({ provider: values.activeAgent, model }, agents) : `${AGENT_LABELS[values.activeAgent]} default`
    },
    model: (values) => ({ provider: values.activeAgent, model: values.defaultModels[values.activeAgent] }),
  }),
  personalSetting('sessions', 'defaultPermissionMode', copyLabel('sessions.default-permission'), ['defaultPermissionMode']),
  personalSetting('sessions', 'workerModel', copyLabel('sessions.worker-model'), ['workerModel'], {
    text: ({ workerModel }, agents) => workerModel ? modelLabel(workerModel, agents) : 'Off',
    model: (values) => values.workerModel,
  }),
  personalSetting('sessions', 'fallbackModel', copyLabel('sessions.fallback-model'), ['fallbackModel'], {
    text: ({ fallbackModel }, agents) => fallbackModel ? modelLabel(fallbackModel, agents) : 'Off',
    model: (values) => values.fallbackModel,
  }),
  personalSetting('sessions', 'delegationInstructions', copyLabel('sessions.delegation-instructions'), ['delegationInstructions']),
  personalSetting('sessions', 'modelInstructions', 'Model instructions', ['modelInstructions']),
  personalSetting('sessions', 'rateLimitBehavior', copyLabel('sessions.rate-limit-behavior'), ['rateLimitBehavior']),
  personalSetting('sessions', 'sidebarCompletedRetentionDays', copyLabel('sessions.completed-retention'), ['sidebarCompletedRetentionDays'], { text: (values) => days(values.sidebarCompletedRetentionDays) }),
  personalSetting('source-control', 'sourceControlWriting', copyLabel('source-control.commit-and-pull-request-writing'), ['sourceControlWriting'], {
    text: ({ sourceControlWriting: { mode, followPullRequestTemplate } }) => `${sourceControlWritingOptions[mode].label}${followPullRequestTemplate ? '' : ', no templates'}`,
  }),
  personalSetting('source-control', 'sourceControlWriterModel', copyLabel('source-control.source-control-writer-model'), ['sourceControlWriterModel'], {
    text: ({ sourceControlWriterModel }, agents) => sourceControlWriterModel ? modelLabel(sourceControlWriterModel, agents) : 'Off',
    model: (values) => values.sourceControlWriterModel,
  }),
  personalSetting('source-control', 'worktreeBranchNaming', SOURCE_CONTROL_BRANCH_NAMES, ['worktreeBranchNaming'], { text: (values) => worktreeBranchPreview(values.worktreeBranchNaming) }),
  personalSetting('review', 'reviewModel', 'Review companion', ['reviewAgent', 'reviewModel', 'reviewReasoning'], {
    text: (values, agents) => modelLabel({ provider: values.reviewAgent, model: values.reviewModel }, agents),
    model: (values) => ({ provider: values.reviewAgent, model: values.reviewModel }),
  }),
  personalSetting('review', 'generatePrGuidesOnOpen', copyLabel('review.review-generate-on-open'), ['generatePrGuidesOnOpen']),
  personalSetting('review', 'reviewGuideInstructions', copyLabel('review.review-instructions'), ['reviewGuideInstructions']),
  personalSetting('review', 'savedReviews', copyLabel('review.review-saved-reviews'), ['savedReviews']),
  personalSetting('review', 'savedLenses', copyLabel('review.review-lenses'), ['savedLenses']),
]

function providerValue(copy: PlaceCopy): ProviderInstancesSnapshot | undefined {
  return copy.providers?.configurationVersion === 2 ? copy.providers : undefined
}

function instanceName(copy: PlaceCopy, instanceId: string): string {
  return copy.providers?.instances.find((instance) => instance.id === instanceId)?.displayName ?? instanceId
}

function hasInstance(copy: PlaceCopy, instanceId: string): boolean {
  return copy.providers?.instances.some((instance) => instance.id === instanceId) === true
}

function missingInstance(name: string): ApplyIssue {
  return blocked(`${name} is not set up here`, `without ${name}`)
}

const PROVIDER_SETTINGS: readonly ApplySetting[] = [
  setting<number>({
    id: 'providers.healthCheckSeconds',
    page: 'providers',
    label: copyLabel('providers.status-check-interval'),
    parts: ['providers'],
    read: (copy) => providerValue(copy)?.healthCheckSeconds,
    text: (seconds) => seconds === 0 ? 'Off' : `${seconds} seconds`,
    change: (healthCheckSeconds, change) => { change.providers.push((snapshot) => ({ kind: 'advanced', healthCheckSeconds, idleCompaction: snapshot.idleCompaction })) },
  }),
  setting<ProviderInstancesSnapshot['idleCompaction']>({
    id: 'providers.idleCompaction',
    page: 'providers',
    label: copyLabel('providers.default-idle-compaction'),
    parts: ['providers'],
    read: (copy) => providerValue(copy)?.idleCompaction,
    text: (mode) => mode === 'off' ? 'Never' : 'Ask on return',
    change: (idleCompaction, change) => { change.providers.push((snapshot) => ({ kind: 'advanced', healthCheckSeconds: snapshot.healthCheckSeconds, idleCompaction })) },
  }),
  ...INSTANCE_PROVIDERS.map((provider) => setting<string>({
    id: `providers.selected.${provider}`,
    page: 'providers',
    label: `${AGENT_LABELS[provider]} instance for new sessions`,
    parts: ['providers'],
    read: (copy) => providerValue(copy)?.selected[provider],
    text: (instanceId, copy) => instanceName(copy, instanceId),
    issue: (instanceId, _current, to, _place, _guard, from) => hasInstance(to, instanceId) ? null : missingInstance(instanceName(from, instanceId)),
    change: (instanceId, change) => { change.providers.push(() => ({ kind: 'select', instanceId })) },
  })),
]

function projectConfigSetting<K extends 'worktreeBranchNaming' | 'codebaseNaming'>(key: K, label: string, text: (value: NonNullable<ProjectConfig[K]>) => string): ApplySetting {
  type Value = NonNullable<ProjectConfig[K]> | null
  return setting<Value>({
    id: `project.${key}`,
    page: 'source-control',
    label,
    parts: ['projectConfig'],
    read: (copy) => copy.projectConfig === undefined ? undefined : copy.projectConfig?.[key] ?? null,
    text: (value) => value === null ? 'Your setting' : text(value),
    change: (value, change) => { Object.assign(change.projectConfig, { [key]: value ?? undefined }) },
  })
}

const PROJECT_CONFIG_SETTINGS: readonly ApplySetting[] = [
  projectConfigSetting('worktreeBranchNaming', SOURCE_CONTROL_BRANCH_NAMES, (naming) => worktreeBranchPreview(naming)),
  projectConfigSetting('codebaseNaming', 'Project names', (naming) => naming === 'folders' ? 'From the folder names' : 'Generated name'),
]

function projectProviderSetting<V extends string | boolean>(
  id: string,
  label: string,
  read: (override: ProviderProjectOverride | undefined) => V | undefined,
  text: (value: V, copy: PlaceCopy) => string,
  instanceId: (value: V) => string | null,
  change: (value: V | null) => ProjectProviderChange,
): ApplySetting {
  return setting<V | null>({
    id: `project.providers.${id}`,
    page: 'providers',
    label,
    parts: ['providers'],
    read: (copy, place) => {
      const snapshot = providerValue(copy)
      return snapshot && place.path ? read(providerProjectOverride(snapshot.projects, place.path)) ?? null : undefined
    },
    text: (value, copy) => value === null ? 'Host setting' : text(value, copy),
    issue: (value, _current, to, _place, _guard, from) => {
      const needed = value === null ? null : instanceId(value)
      return needed && !hasInstance(to, needed) ? missingInstance(instanceName(from, needed)) : null
    },
    change: (value, placeChange) => { placeChange.projectProviders.push(change(value)) },
  })
}

function projectProviderSettings(source: PlaceCopy): ApplySetting[] {
  const snapshot = providerValue(source)
  if (!snapshot) return []
  return [
    ...INSTANCE_PROVIDERS.filter((provider) => snapshot.instances.some((instance) => instance.provider === provider)).map((provider: InstanceProvider) =>
      projectProviderSetting(`selected.${provider}`, `${AGENT_LABELS[provider]} instance`, (override) => override?.selected[provider],
        (instance, copy) => instanceName(copy, instance), (instance) => instance, (instance) => ({ kind: 'selected', provider, instanceId: instance }))),
    ...snapshot.instances.map((instance) =>
      projectProviderSetting(`enabled.${instance.id}`, instance.displayName, (override) => override?.enabled[instance.id],
        (enabled) => enabled ? 'Enabled' : 'Disabled', () => instance.id, (enabled) => ({ kind: 'enabled', instanceId: instance.id, enabled }))),
    projectProviderSetting('claudeAutoMemory', 'Claude auto memory', (override) => override?.claudeAutoMemory,
      (mode) => mode === 'off' ? 'Off' : "Claude's setting", () => null, (autoMemory) => ({ kind: 'claudeAutoMemory', autoMemory })),
  ]
}

export interface ApplyScope {
  place: ApplyPlace
  /** An account keeps personal settings the same on every host. */
  isSignedIn: boolean
}

function scopeSettings(scope: ApplyScope, source: PlaceCopy): readonly ApplySetting[] {
  if (scope.place.path) return [...PROJECT_CONFIG_SETTINGS, ...projectProviderSettings(source)]
  return [...HOST_SETTINGS, ...(scope.isSignedIn ? [] : PERSONAL_SETTINGS), ...PROVIDER_SETTINGS]
}

function hasParts(copy: PlaceCopy, parts: readonly CopyPart[]): boolean {
  return parts.every((part) => part === 'agents' || copy[part] !== undefined)
}

function isListed(candidate: ApplySetting, listing: ApplyListing): boolean {
  return Array.isArray(listing) ? listing.includes(candidate.id) : candidate.page === listing
}

export function hasPageSettings(scope: ApplyScope, listing: ApplyListing): boolean {
  if (scope.place.path) return listing === 'source-control' || listing === 'providers'
  return scopeSettings(scope, {}).some((candidate) => isListed(candidate, listing))
}

export function pageParts(scope: ApplyScope, listing: ApplyListing): CopyPart[] {
  if (scope.place.path) return listing === 'providers' ? ['providers'] : ['projectConfig']
  return partsOf(scopeSettings(scope, {}).filter((candidate) => isListed(candidate, listing)))
}

export function pageSettings(scope: ApplyScope, listing: ApplyListing, source: PlaceCopy): ApplySetting[] {
  return scopeSettings(scope, source).filter((candidate) => isListed(candidate, listing) && candidate.isKnown(source, scope.place))
}

export function changedSettings(scope: ApplyScope, before: PlaceCopy, after: PlaceCopy): ApplySetting[] {
  const changed = scopeSettings(scope, after).filter((candidate) => candidate.page !== 'tools' && hasParts(before, candidate.parts) && hasParts(after, candidate.parts)
    && !candidate.isSame(before, scope.place, after, scope.place))
  return scope.place.path ? changed : [...changed, ...changedToolSettings(before, after)]
}

export function partsOf(settings: readonly ApplySetting[]): CopyPart[] {
  return [...new Set(settings.flatMap((candidate) => candidate.parts))]
}

export async function readPlace(api: ApplyHostApi, place: ApplyPlace, parts: readonly CopyPart[]): Promise<PlaceCopy> {
  const copy: PlaceCopy = {}
  await Promise.all(parts.map(async (part) => {
    switch (part) {
      case 'config': {
        const snapshot = await api.configGet()
        copy.config = snapshot.config
        copy.worktreeCleanupUnavailable = snapshot.worktreeCleanupUnavailable === true
        return
      }
      case 'personal': copy.personal = (await api.personalSettingsGet()).settings; return
      case 'webhookHold': copy.webhookHold = (await api.hostWebhookSettingsRead()).holdWhileOffline; return
      case 'providers': copy.providers = await api.providerInstancesGet(); return
      case 'projectConfig': copy.projectConfig = place.path ? await api.projectConfigLoad(place.path) : undefined; return
      case 'agents': copy.agents = (await api.start()).agents; return
    }
  }))
  return copy
}

export interface ApplySource {
  place: ApplyPlace
  copy: PlaceCopy
}

export interface ApplyPlan {
  same: ApplySetting[]
  change: ApplySetting[]
  /** The person can still choose these for one host. */
  held: { setting: ApplySetting; issue: ApplyIssue }[]
  blocked: { setting: ApplySetting; issue: ApplyIssue }[]
}

export function planApply(settings: readonly ApplySetting[], source: ApplySource, place: ApplyPlace, copy: PlaceCopy, guard: ApplyGuard): ApplyPlan {
  const plan: ApplyPlan = { same: [], change: [], held: [], blocked: [] }
  for (const candidate of settings) {
    if (candidate.isSame(source.copy, source.place, copy, place)) {
      plan.same.push(candidate)
      continue
    }
    const issue = candidate.issue(source.copy, source.place, copy, place, guard)
    if (!issue) plan.change.push(candidate)
    else if (issue.kind === 'blocked') plan.blocked.push({ setting: candidate, issue })
    else plan.held.push({ setting: candidate, issue })
  }
  return plan
}

/** The settings that a chosen host takes. Held settings go along only when nothing else would change. */
export function settingsToWrite(plan: ApplyPlan): ApplySetting[] {
  return plan.change.length > 0 ? plan.change : plan.held.map((entry) => entry.setting)
}

export async function writePlace(api: ApplyHostApi, place: ApplyPlace, settings: readonly ApplySetting[], from: ApplySource): Promise<void> {
  const change: PlaceChange = { config: {}, personal: { set: {}, reset: [] }, projectConfig: {}, projectProviders: [], providers: [] }
  for (const candidate of settings) candidate.addChange(change, from.copy, from.place)
  if (Object.keys(change.config).length > 0) await api.configUpdate(change.config)
  if (Object.keys(change.personal.set).length > 0 || change.personal.reset.length > 0) await api.personalSettingsPatch(change.personal)
  if (change.webhookHold !== undefined) await api.hostWebhookSettingsUpdate({ holdWhileOffline: change.webhookHold })
  if (place.path && Object.keys(change.projectConfig).length > 0) {
    // A save replaces the whole file, so it starts from what the host holds now.
    const current = await api.projectConfigLoad(place.path)
    await api.projectConfigSave(place.path, { ...current, ...change.projectConfig, version: 1 })
  }
  if (change.providers.length === 0 && change.projectProviders.length === 0) return
  let snapshot = await api.providerInstancesGet()
  for (const build of change.providers) snapshot = await api.providerInstancesWrite({ expectedRevision: snapshot.revision, change: build(snapshot) })
  if (!place.path) return
  for (const projectChange of change.projectProviders) {
    snapshot = await api.providerInstancesWrite({ expectedRevision: snapshot.revision, change: { kind: 'project', override: changeProjectProviderOverride(snapshot, place.path, projectChange) } })
  }
}

const COPIED_CONFIG = [
  ['solusTools', 'solusTools'],
  ['continueSessionsAfterHostRestart', 'continueSessionsAfterHostRestart'],
  ['archivedAutomationRetentionDays', 'archivedAutomationRetentionDays'],
  ['unfiledRecordingRetentionDays', 'unfiledRecordingRetentionDays'],
  ['otel', 'otel'],
  ['analyticsEnabled', 'analyticsEnabled'],
  ['previewTunnelEnabled', 'previewTunnelEnabled'],
  ['agentAutoUpdates', null],
] as const satisfies readonly (readonly [HostConfigKey, ManagedHostKey | null])[]

/** Gives a new host the settings of another one, once. */
export async function copyHostSettings(from: ApplyHostApi, to: ApplyHostApi, options: { isSignedIn: boolean; guard: ApplyGuard }): Promise<void> {
  const [source, sourcePersonal] = await Promise.all([from.configGet(), options.isSignedIn ? null : from.personalSettingsGet()])
  if (sourcePersonal) {
    const held = await to.personalSettingsGet()
    // SAFETY: a personal settings document has only personal setting keys; its schema is strict.
    const reset = (Object.keys(held.settings) as PersonalSettingKey[]).filter((key) => !Object.hasOwn(sourcePersonal.settings, key))
    await to.personalSettingsPatch({ set: sourcePersonal.settings, reset })
  }
  if (!options.guard.mayWriteHostConfig) return
  const patch: HostConfigPatch = {}
  for (const [key, managed] of COPIED_CONFIG) {
    if (managed && options.guard.policies.hostSetting(managed)) continue
    Object.assign(patch, { [key]: source.config[key] ?? DEFAULT_HOST_CONFIG[key] })
  }
  await to.configUpdate(patch)
}
