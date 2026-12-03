import { prSavedViewsSchema } from './pr-views'
// ─── Settings: personal, device, host, and organization ───
//
// plans/018-settings-sync-and-organization-policy.md. Every setting has one
// owner:
//
// - Personal: the person's choices (ADR 0007). Signed out, the host keeps them
//   in its database, by person, and a client reads and writes them through that
//   host. Signed in, the account keeps them; each host pulls a copy for the work
//   it runs, or the client writes the copy when the host holds no token for the
//   person (docs/plans/personal-settings-source.md). A request never carries them.
// - Device: this client only — its microphone, its installed apps and fonts,
//   its consent to client analytics, its zoom and panes.
// - Host: the machine (`HostConfig` in `host-config.ts`).
// - Organization: the few settings an organization's owners decide for all its
//   work. Today that is only Sync all Insights.
//
// The personal schemas never heal: a wrong value is refused, because a synced
// document is the person's whole profile and a healed value is a choice they did
// not make. Device storage heals one bad key to its default.

import { z } from 'zod'
import { issueSavedViewsSchema } from './task-views'
import { DEFAULT_VOICE_DICTIONARY, voiceDictionarySchema } from './voice-dictionary'
import type { SavedLens } from './review'
import { DEFAULT_MODEL_ROUTING, modelRoutingSchema } from './model-routing'
import {
  DEFAULT_NOTIFICATION_PREFERENCES,
  mergeNotificationPreferences,
  notificationPreferencesPatchSchema,
} from './notification-types'
import {
  AGENT_IDS,
  DEFAULT_SOURCE_CONTROL_WRITING,
  SESSION_AGENT_IDS,
  SOLUS_TOOL_AGENT_IDS,
  EDITOR_IDS,
  PERMISSION_MODES,
  TERMINAL_APP_IDS,
  type AgentId,
  type AppCodeFontFamily,
  type AppFontFamily,
  type EditorId,
  type ReasoningEffort,
  type TerminalAppId,
} from './types'
import { DEFAULT_WORKTREE_BRANCH_NAMING, worktreeBranchNamingSchema } from './worktree-branch-naming'
import { DEFAULT_CODEBASE_NAMING, codebaseNamingSchema } from './codebases'
import { MAX_ISSUE_SOURCES, issueSourceSchema } from './task-sources'
import { THEME_CSS_MAX_LENGTH, themeCssLoadsFiles } from './theme-css'

// ─── Vocabulary ───

export type ThemeMode = 'system' | 'light' | 'dark'
export type ResponseStreamingMode = 'buffered' | 'paragraph'
export type RateLimitBehavior = 'ask' | 'queue' | 'continue' | 'stop'
/**
 * A font choice as a client paints it: a bundled preset id, a surface sentinel
 * (`solus` for the document preset, `interface` for the prompt box), or an
 * installed family name from a device override.
 */
export type FontFamilyPreference = string
/** Longer than any real family name; a paste of prose is not a font. */
export const FONT_FAMILY_PREFERENCE_MAX_LENGTH = 120
export type DocumentFontFamily = 'solus' | AppFontFamily
/** The prompt box follows the interface font unless the user picks a face for
 *  it alone; a monospace face is allowed because a prompt is often code. */
export type PromptFontFamily = 'interface' | AppFontFamily | AppCodeFontFamily

export const TAB_GROUP_MODES = ['flat', 'status', 'unread'] as const
export type TabGroupMode = (typeof TAB_GROUP_MODES)[number]

/** How wide the conversation's reading column runs in its pane (`--solus-reading-max`). */
export const CONVERSATION_WIDTHS = ['narrow', 'comfortable', 'full'] as const
export type ConversationWidth = (typeof CONVERSATION_WIDTHS)[number]

/** How large the chips that list a turn's linked items show under its reply. */
export const ARTIFACT_CHIP_SIZES = ['small', 'medium', 'large'] as const
export type ArtifactChipSize = (typeof ARTIFACT_CHIP_SIZES)[number]

/** How the session sidebar groups its rows (docs/plans/sidebar-project-view.md).
 *  status: by what each session needs (the Working section, the shelves).
 *  project: one folder per project. */
export const SIDEBAR_VIEWS = ['status', 'project'] as const
export type SidebarView = (typeof SIDEBAR_VIEWS)[number]

/** `manual`: Auto balance never chooses it. */
export const HOST_BALANCE_PREFERENCES = ['prefer', 'normal', 'less', 'manual'] as const
export type HostBalancePreference = (typeof HOST_BALANCE_PREFERENCES)[number]

/** Days a done task stays on the sidebar's Completed shelf. Display only: it deletes nothing. */
export const DEFAULT_SIDEBAR_COMPLETED_RETENTION_DAYS = 2
/** How long a sidebar row takes to arrive, leave, or move, in milliseconds.
 *  0 turns the motion off (docs/plans/sidebar-motion.md). */
export const DEFAULT_SIDEBAR_MOTION_MS = 150
export const MAX_SIDEBAR_MOTION_MS = 600
/** The faintest reply text the Appearance slider allows, in percent. Below
 *  this, body text fails contrast on either theme. */
export const MIN_ASSISTANT_TEXT_OPACITY = 50
export const DEFAULT_REVIEW_AGENT: AgentId = 'codex'
export const DEFAULT_REVIEW_MODEL = 'gpt-6-luna'
export const DEFAULT_REVIEW_REASONING: ReasoningEffort = 'max'

/** Each writer's cheap model, in fallback order: Antigravity last, since each agy launch is slow. */
export const DEFAULT_TEXT_GENERATION_MODELS = {
  codex: 'gpt-6-luna',
  'claude-code': 'claude-haiku-5-5',
  antigravity: 'gemini-3.8-flash',
} as const

export interface ModelOptions {
  reasoningEffort: ReasoningEffort
  contextWindow: number | null
  fastMode: boolean
}

export type ModelOptionsByProvider = Partial<Record<AgentId, Record<string, ModelOptions>>>

// ─── Personal settings ───

export type FontPreferenceKey = 'fontFamily' | 'codeFontFamily' | 'documentFontFamily' | 'promptFontFamily'

/** Bundled presets a synced font preference may name. An installed family stays a device override. */
export const APP_FONT_PRESETS = ['inter', 'dm-sans', 'system', 'geist', 'lora', 'sf-pro-text', 'sf-mono'] as const satisfies readonly AppFontFamily[]
export const APP_CODE_FONT_PRESETS = ['sf-mono', 'geist-mono', 'fira-code', 'cascadia-code', 'jetbrains-mono', 'system-mono'] as const satisfies readonly AppCodeFontFamily[]

export const FONT_PRESETS = {
  fontFamily: APP_FONT_PRESETS,
  codeFontFamily: APP_CODE_FONT_PRESETS,
  documentFontFamily: ['solus', ...APP_FONT_PRESETS],
  promptFontFamily: ['interface', ...APP_FONT_PRESETS, ...APP_CODE_FONT_PRESETS],
} as const satisfies Record<FontPreferenceKey, readonly string[]>

export const FONT_PREFERENCE_KEYS = Object.keys(FONT_PRESETS) as readonly FontPreferenceKey[]

export function isFontPreset(key: FontPreferenceKey, value: string): boolean {
  return (FONT_PRESETS[key] as readonly string[]).includes(value)
}

const REASONING_EFFORTS = ['none', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra', 'ultracode'] as const satisfies readonly ReasoningEffort[]
const MAX_INSTRUCTIONS = 20_000
const MAX_MODEL_ID = 200
const MAX_PROJECT_PANEL_ITEM_ID = 64
const MAX_PROJECT_PANEL_HIDDEN_ITEMS = 64
const MAX_SIDEBAR_PLACE_ID = 64
const MAX_SIDEBAR_PLACES = 32
const MAX_SIDEBAR_APPS = 32
const MAX_SIDEBAR_APP_REF = 200
/** An item id with its form, such as `host:compact`. */
const MAX_SIDEBAR_ROW_TOKEN = 64
const MAX_SIDEBAR_ROW_TOKENS = 32
/** The most lines a session row can have. */
export const MAX_SIDEBAR_ROW_LINES = 4

/** The hover actions or tooltip lines of a session row: `shown` in order, and
 *  `hidden`. Ids, not an enum: a client keeps the ids another version knows and
 *  it does not. An id in neither list takes its default. Empty is the default. */
const MAX_SIDEBAR_ROW_CHOICE_IDS = 32
const sidebarRowChoiceIdsSchema = z.array(z.string().min(1).max(MAX_SIDEBAR_ROW_TOKEN)).max(MAX_SIDEBAR_ROW_CHOICE_IDS)
const sidebarRowChoicesSchema = z.object({
  shown: sidebarRowChoiceIdsSchema,
  hidden: sidebarRowChoiceIdsSchema,
}).partial().strict()

const sidebarRowLineSchema = z.array(z.string().min(1).max(MAX_SIDEBAR_ROW_TOKEN)).max(MAX_SIDEBAR_ROW_TOKENS)

const modelSelectionSchema = z.object({
  provider: z.enum(SOLUS_TOOL_AGENT_IDS),
  model: z.string().trim().min(1).max(MAX_MODEL_ID),
}).strict()

/** A worker model, with the reasoning level it runs at; none runs at the model's default. */
const workerModelSelectionSchema = z.object({
  provider: z.enum(SESSION_AGENT_IDS),
  model: z.string().trim().min(1).max(MAX_MODEL_ID),
  reasoningEffort: z.enum(REASONING_EFFORTS).optional(),
}).strict().transform((selection) => ({ provider: selection.provider, model: selection.model, reasoningEffort: selection.reasoningEffort }))

export type WorkerModelSelection = z.output<typeof workerModelSelectionSchema>

function fontPresetSchema(key: FontPreferenceKey) {
  return z.string().refine((value) => isFontPreset(key, value), { message: `${key} must be a bundled preset` })
}

/** One strict schema per personal key: a wrong value is refused, never healed. */
export const PERSONAL_SETTING_SCHEMAS = {
  voiceDictionary: voiceDictionarySchema.describe('Preferred terms and explicit replacements for desktop and web dictation.'),
  themeMode: z.enum(['system', 'light', 'dark']),
  themeCss: z.string().max(THEME_CSS_MAX_LENGTH).refine((css) => !themeCssLoadsFiles(css), { message: 'Theme CSS cannot load files: no @import, no image-set(), and url() only with data: or #id.' }).describe('Custom CSS that restyles Solus on desktop and web. Call read_theme for the guide first. An empty string removes it.'),
  activeAgent: z.enum(AGENT_IDS).describe('The agent that new sessions start on. It does not change the agent of a conversation that has one.'),
  defaultPermissionMode: z.enum(PERMISSION_MODES),
  notifications: notificationPreferencesPatchSchema.transform((patch) => mergeNotificationPreferences(DEFAULT_NOTIFICATION_PREFERENCES, patch)),
  modelRouting: modelRoutingSchema.describe('For the Auto model: the model that each kind of prompt (ui, general, exploration, structured) goes to.'),
  defaultModels: z.record(z.string().max(MAX_MODEL_ID), z.string().max(MAX_MODEL_ID)).refine((value) => Object.keys(value).length <= 50).describe('The model that a new session starts on, by agent id. A model id, or auto.'),
  modelOptionsByProvider: z.partialRecord(z.enum(AGENT_IDS), z.record(z.string().max(MAX_MODEL_ID), z.object({
    reasoningEffort: z.enum(REASONING_EFFORTS),
    contextWindow: z.number().int().positive().nullable(),
    fastMode: z.boolean(),
  }).strict())).describe('The reasoning effort, context window (tokens; null is the model default), and fast mode last chosen for each agent and model. They come back when that model is chosen again.'),
  handoffHistoryTokens: z.number().int().min(1_024).max(1_000_000).describe('When a session moves to another provider: the maximum of earlier conversation it takes, in tokens. It is also limited to fit the context of the new model.'),
  reviewAgent: z.enum(AGENT_IDS),
  reviewModel: z.string().max(MAX_MODEL_ID),
  reviewReasoning: z.enum(REASONING_EFFORTS),
  reviewGuideInstructions: z.string().max(MAX_INSTRUCTIONS),
  savedLenses: z.array(z.object({
    id: z.string().min(1).max(200),
    name: z.string().max(200),
    prompt: z.string().max(MAX_INSTRUCTIONS),
  }).strict()).max(100).describe('Saved review lenses (a name and a prompt). They show when the person starts a lens on a change.'),
  generatePrGuidesOnOpen: z.boolean(),
  responseStreamingMode: z.enum(['buffered', 'paragraph']).describe('How agent replies show. paragraph: each paragraph or code block shows when it is complete. buffered: each whole text segment shows when it is complete.'),
  rateLimitBehavior: z.enum(['ask', 'queue', 'continue', 'stop']).describe('What a run does at a provider rate limit. ask: hold the prompt and ask the person. queue: wait and try again at the reset. continue and stop: end the run and hold nothing (the two behave the same).'),
  autoRenameSessions: z.boolean(),
  /** The transcript shows the tool calls between the agent's messages. */
  showToolCalls: z.boolean(),
  autoOpenArtifacts: z.boolean().describe('Open the Artifacts surface beside the conversation when new artifacts arrive on desktop and web.'),
  artifactChipSize: z.enum(ARTIFACT_CHIP_SIZES).describe('The size of the chips under a reply that list the items the turn linked.'),
  showDiffSummaryAfterTurn: z.boolean(),
  /** Each settled turn keeps its changed-files card. Off shows the latest turn's
   *  card only, until the next prompt lands. */
  keepDiffSummaryOnEarlierTurns: z.boolean(),
  hideServerBackgroundWork: z.boolean().describe('Leave out the background row under a finished turn when the only work still running is servers that the agent started. The Running servers list shows them and can stop them.'),
  /** The composer tucks its toolbar row away while the keyboard is elsewhere. */
  collapseComposerWhenIdle: z.boolean(),
  fontFamily: fontPresetSchema('fontFamily'),
  fontSize: z.number().min(8).max(32),
  codeFontFamily: fontPresetSchema('codeFontFamily'),
  codeFontSize: z.number().min(8).max(32),
  documentFontFamily: fontPresetSchema('documentFontFamily'),
  documentFontSize: z.number().min(12).max(40),
  promptFontFamily: fontPresetSchema('promptFontFamily'),
  promptFontSize: z.number().min(8).max(32),
  /** Opacity of the agent's reply text, in percent. Headings keep full ink. */
  assistantTextOpacity: z.number().int().min(MIN_ASSISTANT_TEXT_OPACITY).max(100),
  conversationWidth: z.enum(CONVERSATION_WIDTHS).describe('The maximum width of transcript text. narrow: up to 40rem. comfortable: up to about 68rem, by pane width. full: the full pane.'),
  /** Bounded because it is added to each agent run. */
  extraInstructions: z.string().max(MAX_INSTRUCTIONS),
  /** Extra instructions keyed by resolved model id, appended when that model runs. */
  modelInstructions: z.record(z.string().max(MAX_MODEL_ID), z.string().max(MAX_INSTRUCTIONS)).refine((value) => Object.keys(value).length <= 50).describe('Text from the person that is added to the system prompt when one model runs, by resolved model id.'),
  tabGroupMode: z.enum(TAB_GROUP_MODES).describe('The order that the next-tab and previous-tab keys follow. flat: tab order. status: grouped by waiting, rate-limited, running, completed, error, idle. unread: unread tabs first.'),
  sidebarCompletedRetentionDays: z.number().int().min(1).max(365),
  sidebarMotionMs: z.number().int().min(0).max(MAX_SIDEBAR_MOTION_MS),
  sidebarView: z.enum(SIDEBAR_VIEWS).describe('How the session sidebar on desktop and web groups sessions. status: by status, with a Working section. project: one folder per project.'),
  /** Ids, not an enum: a client keeps the ids another version knows and it does not. */
  projectPanelHiddenItems: z.array(z.string().min(1).max(MAX_PROJECT_PANEL_ITEM_ID)).max(MAX_PROJECT_PANEL_HIDDEN_ITEMS).describe('The rows and sections that the project panel on desktop and web does not show, by id: a section (environment, git, goal, agents, webhooks) or a row kind in one (environment.terminal, environment.usage, git.branch, goal.budget, agents.previous, and others), or the quota of one provider in the Usage row (environment.usage.<provider id>, for example environment.usage.codex). Empty shows all; environment.usage is hidden by default.'),
  /** Ids, not an enum, for the same reason as `projectPanelHiddenItems`. */
  sidebarPlaces: z.object({
    order: z.array(z.string().min(1).max(MAX_SIDEBAR_PLACE_ID)).max(MAX_SIDEBAR_PLACES),
    hidden: z.array(z.string().min(1).max(MAX_SIDEBAR_PLACE_ID)).max(MAX_SIDEBAR_PLACES),
  }).strict().describe('The Solus places in the places column of the sidebar on desktop and web, by id: workspace, automations, insights, prs, tasks, search. order: the order the person chose; a place it does not name follows in the default order. hidden: the places that do not show. Sessions always shows first.'),
  /** Tokens, not an enum: a client keeps the items another version knows and it does not. */
  sidebarRowLayout: z.object({
    lines: z.array(sidebarRowLineSchema).min(1).max(MAX_SIDEBAR_ROW_LINES),
    hidden: sidebarRowLineSchema,
    sameHeight: z.boolean(),
    compact: z.boolean(),
  }).partial().strict().describe('The layout of a session row in the session sidebar on desktop and web. lines: the lines of the row from the top, 1 to 4, each the items on that line in order; hidden: the items that do not show. An item is an id, or id:form: title (forms truncate, wrap), status, projectIcon, projectName, owner, host (forms wide: the name leaves in a narrow sidebar, full: the name at every width, compact: icon only), branch (forms wide, compact), pullRequest, startedSessions, provider, spacer. The title cannot be hidden; a hidden status keeps its mark at the end of the top line. An item a layout does not name takes its default line. sameHeight: keep every line that has items, so all rows have the same height. compact: less space above, below, and between the lines of a row. Empty is the default layout.'),
  sidebarRowActions: sidebarRowChoicesSchema.describe('The hover actions of a session row in the session sidebar on desktop and web. shown: the actions that show, in order; hidden: the actions that do not. Ids: pin, snooze, wake, complete, reopen, archive (shown by default), rename, markUnread, stop, openBeside, fork, more (hidden by default). An id in neither list takes its default. Empty is the default.'),
  sidebarTooltipItems: sidebarRowChoicesSchema.describe('The lines of the tooltip of a session in the session sidebar on desktop and web, under its title, which always shows. shown: the lines that show, in order; hidden: the lines that do not. Ids: project, task, agent, host, branch, status (shown by default), lifecycle, pullRequest, owner, path, created (hidden by default). An id in neither list takes its default. Empty is the default.'),
  sidebarApps: z.array(z.object({
    host: z.string().min(1).max(MAX_SIDEBAR_APP_REF),
    appId: z.string().min(1).max(MAX_SIDEBAR_APP_REF),
  }).strict()).max(MAX_SIDEBAR_APPS).describe('The apps pinned in the places column of the sidebar on desktop and web, below the Solus places, in order. host: the installation id of the host that runs the app.'),
  issueSources: z.array(issueSourceSchema).max(MAX_ISSUE_SOURCES).describe('Where the person reads issues from: GitHub repositories, GitHub Projects, Jira projects, Jira boards and Linear teams. Tasks belong to no Solus project (docs/tasks.md).'),
  prSavedViews: prSavedViewsSchema.describe('Named personal PR filters, synced across clients.'),
  issueSavedViews: issueSavedViewsSchema.describe('Named personal issue filters, synced across clients.'),
  delegationInstructions: z.string().max(MAX_INSTRUCTIONS).describe('Additional instructions for an agent when it delegates work.'),
  workerModel: workerModelSelectionSchema.nullable().describe('The default provider, model, and reasoning for child sessions. Applies when the caller specifies neither a provider nor a model.'),
  fallbackModel: workerModelSelectionSchema.nullable().describe('The provider, model, and reasoning for a session that start_sessions starts with neither a provider nor a model while the provider of its default model is out of usage. Null: no fallback.'),
  textGenerationModel: modelSelectionSchema.describe('The model that writes session titles and worktree names, and commit and pull request text when sourceControlWriterModel is null.'),
  /** Null falls back to `textGenerationModel`. */
  sourceControlWriterModel: modelSelectionSchema.nullable().describe('The model that writes commit messages and pull request text. Null uses textGenerationModel.'),
  sourceControlWriting: z.object({
    mode: z.enum(['repo_conventions', 'conventional_commits', 'custom']),
    customInstructions: z.string().max(8_000),
    followPullRequestTemplate: z.boolean(),
  }).strict().describe('How commit and pull request text is written. mode repo_conventions: like the last 20 commits. conventional_commits: type(scope): subject. custom: customInstructions (up to 8000 characters). followPullRequestTemplate: fill in the pull request template of the repository.'),
  /** A project's `.solus/config.json` can override it (docs/worktree-names.md). */
  hostBalancing: z.object({
    enabled: z.boolean(),
    preferences: z.record(z.string().max(200), z.enum(HOST_BALANCE_PREFERENCES)),
  }).strict().describe('Auto balance of new sessions. preferences: by host installation id.'),
  worktreeBranchNaming: worktreeBranchNamingSchema.describe('How branches of new worktrees get their names. generated: {prefix}/{slug}, renamed when a title exists. static: {prefix}/{id}. custom: a template with {prefix}, {slug}, {id}, and {user}. The .solus/config.json of a project can override it.'),
  codebaseNaming: codebaseNamingSchema.describe('How Solus names a codebase that it forms from separate projects. generated: a short name from a small model call. folders: a name from the folder names. The .solus/config.json of a project can override it.'),
}

export const personalSettingsSchema = z.object(PERSONAL_SETTING_SCHEMAS).strict()
/** The person's settings, whole. */
export type PersonalSettings = z.output<typeof personalSettingsSchema>
export type PersonalSettingKey = keyof PersonalSettings

export const PERSONAL_SETTING_KEYS = Object.keys(PERSONAL_SETTING_SCHEMAS) as readonly PersonalSettingKey[]

/**
 * A stored or sent personal document: any subset of the keys. An absent key is
 * one the person never set, and reads as the default. Unknown keys — including
 * every host, device, and secret key — are refused.
 */
export const personalSettingsDocumentSchema = personalSettingsSchema.partial().strict()
export type PersonalSettingsDocument = z.output<typeof personalSettingsDocumentSchema>

/** The saved lens included by default on every client. */
export const SHOW_ME_LENS: SavedLens = {
  id: 'show-me',
  name: 'Show me',
  prompt: 'Read the show-me skill at https://raw.githubusercontent.com/humanlayer/skills/refs/heads/main/plugins/show-me/skills/show-me/SKILL.md and follow it to help me understand this change visually. Put every view in this lens: draw Mermaid-style diagrams as inline SVG, and do not open a file.',
}

/** Upgrade an existing saved list once; keep its order and any Show me edits. */
export function addShowMeLens(document: PersonalSettingsDocument): PersonalSettingsDocument {
  const lenses = document.savedLenses
  if (!lenses || lenses.length >= 100) return document
  if (lenses.some((lens) => lens.id === SHOW_ME_LENS.id || lens.name === SHOW_ME_LENS.name || lens.prompt === SHOW_ME_LENS.prompt)) return document
  return { ...document, savedLenses: [...lenses, structuredClone(SHOW_ME_LENS)] }
}

/** The defaults a client shows before the person chooses. */
export const DEFAULT_PERSONAL_SETTINGS: PersonalSettings = {
  voiceDictionary: DEFAULT_VOICE_DICTIONARY,
  themeMode: 'system',
  themeCss: '',
  activeAgent: 'claude-code',
  defaultPermissionMode: 'full-access',
  notifications: DEFAULT_NOTIFICATION_PREFERENCES,
  modelRouting: DEFAULT_MODEL_ROUTING,
  defaultModels: {},
  modelOptionsByProvider: {},
  handoffHistoryTokens: 16_000,
  reviewAgent: DEFAULT_REVIEW_AGENT,
  reviewModel: DEFAULT_REVIEW_MODEL,
  reviewReasoning: DEFAULT_REVIEW_REASONING,
  reviewGuideInstructions: '',
  savedLenses: [SHOW_ME_LENS],
  generatePrGuidesOnOpen: false,
  responseStreamingMode: 'paragraph',
  rateLimitBehavior: 'ask',
  autoRenameSessions: true,
  showToolCalls: true,
  autoOpenArtifacts: false,
  artifactChipSize: 'medium',
  showDiffSummaryAfterTurn: false,
  keepDiffSummaryOnEarlierTurns: true,
  hideServerBackgroundWork: false,
  collapseComposerWhenIdle: true,
  fontFamily: 'system',
  fontSize: 16,
  codeFontFamily: 'jetbrains-mono',
  codeFontSize: 12,
  documentFontFamily: 'solus',
  documentFontSize: 15,
  promptFontFamily: 'interface',
  promptFontSize: 13,
  assistantTextOpacity: 90,
  conversationWidth: 'comfortable',
  extraInstructions: '',
  modelInstructions: {},
  tabGroupMode: 'flat',
  sidebarCompletedRetentionDays: DEFAULT_SIDEBAR_COMPLETED_RETENTION_DAYS,
  sidebarMotionMs: DEFAULT_SIDEBAR_MOTION_MS,
  sidebarView: 'status',
  projectPanelHiddenItems: ['environment.usage'],
  sidebarPlaces: { order: [], hidden: [] },
  sidebarRowLayout: {},
  sidebarRowActions: {},
  sidebarTooltipItems: {},
  sidebarApps: [],
  issueSources: [],
  issueSavedViews: [],
  prSavedViews: [],
  delegationInstructions: '',
  workerModel: null,
  fallbackModel: null,
  textGenerationModel: { provider: 'codex', model: DEFAULT_TEXT_GENERATION_MODELS.codex },
  sourceControlWriterModel: null,
  sourceControlWriting: DEFAULT_SOURCE_CONTROL_WRITING,
  hostBalancing: { enabled: false, preferences: {} },
  worktreeBranchNaming: DEFAULT_WORKTREE_BRANCH_NAMING,
  codebaseNaming: DEFAULT_CODEBASE_NAMING,
}

/** Personal values, document over defaults. Cloned so a caller may mutate the result. */
export function personalSettingsWithDefaults(document: PersonalSettingsDocument, defaults: PersonalSettings = DEFAULT_PERSONAL_SETTINGS): PersonalSettings {
  return structuredClone({ ...defaults, ...document })
}

/** A synced document is small. A larger one is a paste gone wrong, refused before it is stored. */
export const MAX_PERSONAL_SETTINGS_BYTES = 128 * 1024
export const PERSONAL_SETTINGS_SCHEMA_VERSION = 1

export function personalSettingsByteLength(document: PersonalSettingsDocument): number {
  return new TextEncoder().encode(JSON.stringify(document)).byteLength
}

// ─── Execution preferences ───

/**
 * The personal keys a host reads while it runs work for a person (plans/018 §6),
 * from its copy of the person's settings (docs/plans/personal-settings-source.md),
 * and that a background record (an automation) captures so it runs the same way
 * later. The host never reads these
 * from its own config for a person's work.
 */
export const EXECUTION_PREFERENCE_KEYS = [
  'defaultPermissionMode',
  'modelRouting',
  'handoffHistoryTokens',
  'responseStreamingMode',
  'rateLimitBehavior',
  'autoRenameSessions',
  'extraInstructions',
  'modelInstructions',
  // An agent on the host lists and creates tasks in the person's own sources.
  'issueSources',
  'delegationInstructions',
  'workerModel',
  'fallbackModel',
  'textGenerationModel',
  'sourceControlWriterModel',
  'sourceControlWriting',
  'worktreeBranchNaming',
  'codebaseNaming',
  // A review guide or a warmed guide runs for the person who reads it.
  'reviewAgent',
  'reviewModel',
  'reviewReasoning',
  'reviewGuideInstructions',
] as const satisfies readonly PersonalSettingKey[]
export type ExecutionPreferenceKey = (typeof EXECUTION_PREFERENCE_KEYS)[number]

/** Any subset of the keys. An absent key reads as the built-in default. */
export type ExecutionPreferences = Partial<Pick<PersonalSettings, ExecutionPreferenceKey>>

/** The built-in values for work no person's preference describes (an operation with no accountable actor). */
export const DEFAULT_EXECUTION_PREFERENCES = executionPreferenceDefaultsOf()

function executionPreferenceDefaultsOf(): Pick<PersonalSettings, ExecutionPreferenceKey> {
  // SAFETY: the entries are exactly `EXECUTION_PREFERENCE_KEYS`, each with its `DEFAULT_PERSONAL_SETTINGS` value.
  return Object.fromEntries(EXECUTION_PREFERENCE_KEYS.map((key) => [key, DEFAULT_PERSONAL_SETTINGS[key]])) as Pick<PersonalSettings, ExecutionPreferenceKey>
}

function isExecutionPreferenceKey(key: string): key is ExecutionPreferenceKey {
  return EXECUTION_PREFERENCE_KEYS.some((known) => known === key)
}

/** The keys a reader of execution preferences kept, and the names of the keys it did not. */
export interface KnownExecutionPreferences {
  preferences: ExecutionPreferences
  /** Keys this version does not know, or whose value does not pass the key's schema. */
  ignored: string[]
}

/**
 * Reads execution preferences one key at a time (ADR 0007 decision 7).
 * A key that this version does not know, or a value that does not pass its key's
 * schema, is left out and named; the other keys stay. So a client that is newer
 * than its host, or a record that an older version wrote, never refuses the
 * whole set. A value is never healed: a left-out key reads as its default.
 */
export function knownExecutionPreferences(sent: ExecutionPreferences): KnownExecutionPreferences {
  const preferences: ExecutionPreferences = {}
  const ignored: string[] = []
  for (const [key, value] of Object.entries(sent)) {
    const parsed = isExecutionPreferenceKey(key) ? PERSONAL_SETTING_SCHEMAS[key].safeParse(value) : null
    if (parsed?.success) Object.assign(preferences, { [key]: parsed.data })
    else ignored.push(key)
  }
  return { preferences, ignored: ignored.sort() }
}

function isPersonalSettingKey(key: string): key is PersonalSettingKey {
  return Object.hasOwn(PERSONAL_SETTING_SCHEMAS, key)
}

/** The keys a reader of personal settings kept, and the names of the keys it did not. */
export interface KnownPersonalSettings {
  settings: PersonalSettingsDocument
  /** Keys this version does not know, or whose value does not pass the key's schema. */
  ignored: string[]
}

/**
 * Reads a personal settings document one key at a time (ADR 0007 decision 7), as
 * `knownExecutionPreferences` reads the execution keys. A host reads with it what a
 * client or the account sends: a key that this version does not know, or a value
 * that does not pass its schema, is left out and named, and the other keys stay.
 */
export function knownPersonalSettings(sent: PersonalSettingsDocument): KnownPersonalSettings {
  const settings: PersonalSettingsDocument = {}
  const ignored: string[] = []
  for (const [key, value] of Object.entries(sent)) {
    const parsed = isPersonalSettingKey(key) ? PERSONAL_SETTING_SCHEMAS[key].safeParse(value) : null
    if (parsed?.success) Object.assign(settings, { [key]: parsed.data })
    else ignored.push(key)
  }
  return { settings, ignored: ignored.sort() }
}

/** The execution keys of a personal document: what a host runs the person's work with. */
export function executionPreferencesOf(settings: PersonalSettingsDocument): ExecutionPreferences {
  const preferences: ExecutionPreferences = {}
  for (const key of EXECUTION_PREFERENCE_KEYS) {
    if (Object.hasOwn(settings, key)) Object.assign(preferences, { [key]: structuredClone(settings[key]) })
  }
  return preferences
}

/**
 * Parses execution preferences this host stored earlier. A key that a later
 * version removed is dropped, so the record keeps
 * the person's other choices. A bad value still refuses the record.
 */
export const storedExecutionPreferencesSchema = z.object(personalSettingsSchema
  .pick(Object.fromEntries(EXECUTION_PREFERENCE_KEYS.map((key) => [key, true])) as { [K in ExecutionPreferenceKey]: true })
  .partial().shape) satisfies z.ZodType<ExecutionPreferences, unknown>

/** The preferences a background record runs with: the ones its creator or last editor sent. */
export interface ExecutionPreferenceSnapshot {
  capturedAt: number
  preferences: ExecutionPreferences
}

export const executionPreferenceSnapshotSchema = z.object({
  capturedAt: z.number(),
  preferences: storedExecutionPreferencesSchema,
}) satisfies z.ZodType<ExecutionPreferenceSnapshot, unknown>

// ─── A person's settings on a host ───

/**
 * The personal documents a host keeps for each person: their settings, their agent
 * profile while signed out, and their Sync settings switch for this host
 * (docs/plans/settings-sync-hosts.md).
 */
export const PERSONAL_DOCUMENT_KINDS = ['settings', 'agent-profile', 'settings-sync'] as const
export type PersonalDocumentKind = (typeof PERSONAL_DOCUMENT_KINDS)[number]

/**
 * Where a host's copy of a person's settings came from (ADR 0007,
 * docs/plans/personal-settings-source.md). `host`: the person wrote it through a
 * client of this host (signed out, or signed in on a host that holds no token for
 * them). `account`: the host pulled it from the person's account.
 */
export type PersonalSettingsSource = 'host' | 'account'

/** One host's copy of the caller's settings (`personalSettingsGet`). */
export interface HostPersonalSettings {
  /** The keys the person set that this host knows. An absent key reads as its default. */
  settings: PersonalSettingsDocument
  source: PersonalSettingsSource
  /** The host holds a token that reads the caller's account, and pulls their settings from it. */
  followsAccount: boolean
  /** The account revision of a copy from the account; null for a copy the host keeps. */
  accountRevision: number | null
  /** When this host last changed its copy; null before the person had one here. */
  updatedAt: number | null
  /**
   * The person's Sync settings switch on this host (docs/plans/settings-sync-hosts.md).
   * On: this host takes the server settings that the person changes on another synced
   * host. Off: it keeps its own. On when the person never chose.
   */
  syncSettings: boolean
}

/** A change to a host's copy: keys to set, and keys to return to their default. */
export interface PersonalSettingsPatch {
  set: PersonalSettingsDocument
  reset: PersonalSettingKey[]
}

export interface PersonalSettingsPatchResult {
  settings: HostPersonalSettings
  /** The keys the host left out: it does not know them, or their value does not pass its schema. */
  ignored: string[]
}

// ─── Device settings ───

/**
 * The client's own layout and navigation keys (`DEVICE_LAYOUT_KEYS` in the
 * workspace device store). They never leave the device; listed here so a test can
 * hold the client table to this one.
 */
export const CLIENT_DEVICE_LAYOUT_KEYS = [
  'zoomFactor',
  'typographyAdvanced',
  'keybindings',
  'sidebarOpen',
  'projectPanelOpen',
  'splitProjectPanelOpen',
  'projectPanelWidth',
  'splitProjectPanelWidth',
  'projectPanelCollapsed',
  'splitProjectPanelCollapsed',
  'sidebarProjectFilter',
  'lastProject',
  'skySceneChoice',
  'showsSidebarSky',
  'showsDraftMark',
  'onboardingCompleted',
  'browserCookiePromptDismissed',
] as const

/**
 * What stays with one client install or browser profile. The four font overrides
 * hold an installed family name that masks the synced preset on this device only;
 * null follows the synced preset. `clientAnalyticsEnabled` is null until the
 * person decides: no sign-in or sync may decide it for them.
 */
export interface DeviceSettings {
  voiceModeEnabled: boolean
  autoSendVoiceTranscripts: boolean
  vadSilenceMs: number
  defaultEditor: EditorId | null
  /** Terminal opened only when no terminal is attached to the shared tmux session. */
  fallbackTerminal: TerminalAppId | null
  fontSmoothing: boolean
  clientAnalyticsEnabled: boolean | null
  fontFamilyOverride: string | null
  codeFontFamilyOverride: string | null
  documentFontFamilyOverride: string | null
  promptFontFamilyOverride: string | null
}

export const FONT_OVERRIDE_KEYS = {
  fontFamily: 'fontFamilyOverride',
  codeFontFamily: 'codeFontFamilyOverride',
  documentFontFamily: 'documentFontFamilyOverride',
  promptFontFamily: 'promptFontFamilyOverride',
} as const satisfies Record<FontPreferenceKey, keyof DeviceSettings>

const fontOverrideSchema = z.string().trim().min(1).max(FONT_FAMILY_PREFERENCE_MAX_LENGTH).nullable().catch(null)

/** Local storage heals: a bad device key falls back on its own and costs nothing else. */
export const deviceSettingsSchema = z.object({
  voiceModeEnabled: z.boolean().catch(false),
  autoSendVoiceTranscripts: z.boolean().catch(false),
  vadSilenceMs: z.number().transform((value) => Math.max(1000, Math.min(8000, value))).catch(1500),
  defaultEditor: z.enum(EDITOR_IDS).nullable().catch(null),
  fallbackTerminal: z.enum(TERMINAL_APP_IDS).nullable().catch(null),
  fontSmoothing: z.boolean().catch(true),
  clientAnalyticsEnabled: z.boolean().nullable().catch(null),
  fontFamilyOverride: fontOverrideSchema,
  codeFontFamilyOverride: fontOverrideSchema,
  documentFontFamilyOverride: fontOverrideSchema,
  promptFontFamilyOverride: fontOverrideSchema,
}) satisfies z.ZodType<DeviceSettings, unknown>

export const DEFAULT_DEVICE_SETTINGS: DeviceSettings = {
  voiceModeEnabled: false,
  autoSendVoiceTranscripts: false,
  vadSilenceMs: 1500,
  defaultEditor: 'vim',
  fallbackTerminal: 'default-terminal',
  fontSmoothing: true,
  clientAnalyticsEnabled: null,
  fontFamilyOverride: null,
  codeFontFamilyOverride: null,
  documentFontFamilyOverride: null,
  promptFontFamilyOverride: null,
}

/** The font this device paints: its own installed family when set, else the synced preset. */
export function effectiveFontFamily(key: FontPreferenceKey, personal: Pick<PersonalSettings, FontPreferenceKey>, device: Pick<DeviceSettings, (typeof FONT_OVERRIDE_KEYS)[FontPreferenceKey]>): { family: string; overridden: boolean } {
  const override = device[FONT_OVERRIDE_KEYS[key]]
  return override ? { family: override, overridden: true } : { family: personal[key], overridden: false }
}

// ─── Organization settings ───

// ─── Account settings (personal sync) ───

/**
 * `GET /v1/account/settings`. `revision` is null while the account has no synced
 * document. `generation` grows each time the person clears synced settings; a
 * client holding an older generation must stop and be turned on again.
 */
export const accountSettingsResponseSchema = z.object({
  schemaVersion: z.literal(PERSONAL_SETTINGS_SCHEMA_VERSION),
  generation: z.number().int().nonnegative(),
  revision: z.number().int().positive().nullable(),
  settings: personalSettingsDocumentSchema,
  updatedAt: z.number().nullable(),
})
export type AccountSettingsResponse = z.infer<typeof accountSettingsResponseSchema>

/**
 * `PATCH /v1/account/settings`. `set` replaces each key it carries; `reset` removes
 * keys so they read as defaults. The conflict unit is one top-level key; an array
 * such as `savedLenses` is one unit. `expectedRevision: null` creates the document
 * and fails when one already exists.
 */
export const accountSettingsPatchRequestSchema = z.object({
  generation: z.number().int().nonnegative(),
  expectedRevision: z.number().int().positive().nullable(),
  set: personalSettingsDocumentSchema,
  reset: z.array(z.enum(PERSONAL_SETTING_KEYS as [PersonalSettingKey, ...PersonalSettingKey[]])).max(PERSONAL_SETTING_KEYS.length).default([]),
}).strict()
export type AccountSettingsPatchRequest = z.input<typeof accountSettingsPatchRequestSchema>

/** A 409 on an account write: a stale revision or a cleared generation. */
export const accountSettingsConflictBodySchema = z.object({
  error: z.enum(['settings_conflict', 'settings_generation_changed']),
  current: accountSettingsResponseSchema,
})

export const ACCOUNT_SETTINGS_PATH = '/v1/account/settings'
