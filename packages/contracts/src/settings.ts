import { GRADIENT_THEME_IDS } from './gradient-themes'
import { reasoningEffortSchema } from './reasoning-effort'
import { prSavedViewsSchema } from './pr-views'










import { z } from 'zod'
import { apiDatetimeSchema, apiVersionSchema } from './api-fields'
import { keysIn } from './keys'
import { issueSavedViewsSchema } from './task-views'
import { DEFAULT_VOICE_DICTIONARY, voiceDictionarySchema } from './voice-dictionary'
import type { SavedLens } from './review'
import { DEFAULT_NOTIFICATION_SETTINGS, notificationSettingsSchema } from './notifications'
import {
  agentIdSchema,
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
import { DEFAULT_PROJECT_NAMING, projectNamingSchema } from './projects'
import { MAX_ISSUE_SOURCES, issueSourceSchema } from './task-sources'
import { PINNED_PROJECTS_MAX } from './shared-projects'
import { THEME_CSS_MAX_LENGTH, themeCssLoadsFiles } from './theme-css'


export type ThemeMode = 'system' | 'light' | 'dark'
export const COLOR_THEME_IDS = ['solus', 'kyoto', ...GRADIENT_THEME_IDS] as const
export type ColorThemeId = (typeof COLOR_THEME_IDS)[number]
export type ColorThemeAppearance = 'light' | 'dark'
export type ResponseStreamingMode = 'buffered' | 'paragraph'
export type RateLimitBehavior = 'ask' | 'queue' | 'continue' | 'stop'
export type FontFamilyPreference = string
export const FONT_FAMILY_PREFERENCE_MAX_LENGTH = 120
export type DocumentFontFamily = 'solus' | AppFontFamily
export type PromptFontFamily = 'interface' | AppFontFamily | AppCodeFontFamily

export const TAB_GROUP_MODES = ['flat', 'status', 'unread'] as const
export type TabGroupMode = (typeof TAB_GROUP_MODES)[number]

export const CONVERSATION_WIDTHS = ['narrow', 'comfortable', 'full'] as const
export type ConversationWidth = (typeof CONVERSATION_WIDTHS)[number]

export const ARTIFACT_CHIP_SIZES = ['small', 'medium', 'large'] as const
export type ArtifactChipSize = (typeof ARTIFACT_CHIP_SIZES)[number]

export const SIDEBAR_VIEWS = ['status', 'project'] as const
export type SidebarView = (typeof SIDEBAR_VIEWS)[number]

export const HOST_BALANCE_PREFERENCES = ['prefer', 'normal', 'less', 'manual'] as const
export type HostBalancePreference = (typeof HOST_BALANCE_PREFERENCES)[number]

export const FOUND_HOST_ANSWERS = ['connect', 'not-now'] as const
export type FoundHostAnswer = (typeof FOUND_HOST_ANSWERS)[number]

export const DEFAULT_SIDEBAR_COMPLETED_RETENTION_DAYS = 2
export const DEFAULT_SIDEBAR_MOTION_MS = 150
export const MAX_SIDEBAR_MOTION_MS = 600
export const MIN_ASSISTANT_TEXT_OPACITY = 50
export const DEFAULT_REVIEW_AGENT: AgentId = 'codex'
export const DEFAULT_REVIEW_MODEL = 'gpt-6-luna'
export const DEFAULT_REVIEW_REASONING: ReasoningEffort = 'max'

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


export type FontPreferenceKey = 'fontFamily' | 'codeFontFamily' | 'documentFontFamily' | 'promptFontFamily'

export const APP_FONT_PRESETS = ['inter', 'dm-sans', 'system', 'geist', 'lora', 'sf-pro-text', 'sf-mono'] as const satisfies readonly AppFontFamily[]
export const APP_CODE_FONT_PRESETS = ['sf-mono', 'geist-mono', 'fira-code', 'cascadia-code', 'jetbrains-mono', 'system-mono'] as const satisfies readonly AppCodeFontFamily[]

export const FONT_PRESETS = {
  fontFamily: APP_FONT_PRESETS,
  codeFontFamily: APP_CODE_FONT_PRESETS,
  documentFontFamily: ['solus', ...APP_FONT_PRESETS],
  promptFontFamily: ['interface', ...APP_FONT_PRESETS, ...APP_CODE_FONT_PRESETS],
} as const satisfies Record<FontPreferenceKey, readonly string[]>

export const FONT_PREFERENCE_KEYS = keysIn(FONT_PRESETS)

export function isFontPreset(key: FontPreferenceKey, value: string): boolean {
  return FONT_PRESETS[key].some((preset) => preset === value)
}

export { reasoningEffortSchema }
export const permissionModeSchema = z.enum(PERMISSION_MODES)
export const MAX_INSTRUCTIONS = 20_000
const MAX_MODEL_ID = 200
const MAX_PROJECT_PANEL_ITEM_ID = 64
const MAX_PROJECT_PANEL_HIDDEN_ITEMS = 64
const MAX_SIDEBAR_PLACE_ID = 64
const MAX_SIDEBAR_PLACES = 32
const MAX_SIDEBAR_APPS = 32
const MAX_SIDEBAR_APP_REF = 200
const MAX_SIDEBAR_ROW_TOKEN = 64
const MAX_SIDEBAR_ROW_TOKENS = 32
export const MAX_SIDEBAR_ROW_LINES = 4

const MAX_SIDEBAR_ROW_CHOICE_IDS = 32
const sidebarRowChoiceIdsSchema = z.array(z.string().min(1).max(MAX_SIDEBAR_ROW_TOKEN)).max(MAX_SIDEBAR_ROW_CHOICE_IDS)
export const sidebarRowChoicesSchema = z.object({
  shown: sidebarRowChoiceIdsSchema,
  hidden: sidebarRowChoiceIdsSchema,
}).partial().strict()

const sidebarRowLineSchema = z.array(z.string().min(1).max(MAX_SIDEBAR_ROW_TOKEN)).max(MAX_SIDEBAR_ROW_TOKENS)

export const modelSelectionSchema = z.object({
  provider: z.enum(SOLUS_TOOL_AGENT_IDS),
  model: z.string().trim().min(1).max(MAX_MODEL_ID),
}).strict()

export const workerModelSelectionSchema = z.object({
  provider: z.enum(SESSION_AGENT_IDS),
  model: z.string().trim().min(1).max(MAX_MODEL_ID),
  reasoningEffort: reasoningEffortSchema.optional(),
}).strict().transform((selection) => ({ provider: selection.provider, model: selection.model, reasoningEffort: selection.reasoningEffort }))

export type WorkerModelSelection = z.output<typeof workerModelSelectionSchema>

const savedReviewSchema = z.object({
  id: z.string().min(1).max(200),
  name: z.string().max(200),
  prompt: z.string().max(MAX_INSTRUCTIONS),
  runsOn: workerModelSelectionSchema,
}).strict()

export type SavedReview = z.output<typeof savedReviewSchema>

function fontPresetSchema(key: FontPreferenceKey) {
  return z.string().refine((value) => isFontPreset(key, value), { message: `${key} must be a bundled preset` })
}

export const PERSONAL_SETTING_SCHEMAS = {
  voiceDictionary: voiceDictionarySchema.describe('Preferred terms and explicit replacements for desktop and web dictation.'),
  themeMode: z.enum(['system', 'light', 'dark']),
  colorTheme: z.object({ light: z.enum(COLOR_THEME_IDS), dark: z.enum(COLOR_THEME_IDS) }).strict().describe('The color theme of each appearance on desktop and web. solus: the warm terracotta theme. kyoto: a burnt-orange accent, dusk blue for information, slate for idle states, and peach selection. Gradient themes include the Altitude and Textured collections.'),
  themeCss: z.string().max(THEME_CSS_MAX_LENGTH).refine((css) => !themeCssLoadsFiles(css), { message: 'Theme CSS cannot load files: no @import, no image-set(), and url() only with data: or #id.' }).describe('Custom CSS that restyles Solus on desktop and web. Call solus_theme_read for the guide first. An empty string removes it.'),
  activeAgent: agentIdSchema.describe('The agent that new sessions start on. It does not change the agent of a conversation that has one.'),
  defaultPermissionMode: permissionModeSchema,
  notifications: notificationSettingsSchema.describe('How Solus alerts the person. channels: toast, sound, and system alert, on or off. levels: the alert level of each group of notifications: loud (toast, sound, system alert), quiet (toast only), none. muted: the keys of the subjects that give no alert, for example session:<id>.'),
  defaultModels: z.record(z.string().max(MAX_MODEL_ID), z.string().max(MAX_MODEL_ID)).refine((value) => Object.keys(value).length <= 50).transform(models => Object.fromEntries(Object.entries(models).filter(([, model]) => model !== 'auto'))).describe('The model that a new session starts on, by agent id.'),
  modelOptionsByProvider: z.partialRecord(agentIdSchema, z.record(z.string().max(MAX_MODEL_ID), z.object({
    reasoningEffort: reasoningEffortSchema,
    contextWindow: z.number().int().positive().nullable(),
    fastMode: z.boolean(),
  }).strict())).describe('The reasoning effort, context window (tokens; null is the model default), and fast mode last chosen for each agent and model. They come back when that model is chosen again.'),
  handoffHistoryTokens: z.number().int().min(1_024).max(1_000_000).describe('When a session moves to another provider: the maximum of earlier conversation it takes, in tokens. It is also limited to fit the context of the new model.'),
  reviewAgent: agentIdSchema,
  reviewModel: z.string().max(MAX_MODEL_ID),
  reviewReasoning: reasoningEffortSchema,
  reviewGuideInstructions: z.string().max(MAX_INSTRUCTIONS),
  savedLenses: z.array(z.object({
    id: z.string().min(1).max(200),
    name: z.string().max(200),
    prompt: z.string().max(MAX_INSTRUCTIONS),
  }).strict()).max(100).describe('Saved review lenses (a name and a prompt). They show when the person starts a lens on a change.'),
  savedReviews: z.array(savedReviewSchema).max(100).describe('Saved agent reviews (a name, a prompt, and the provider, model, and reasoning that run it). They show in the Agent review menu of a pull request, in this order.'),
  generatePrGuidesOnOpen: z.boolean(),
  responseStreamingMode: z.enum(['buffered', 'paragraph']).describe('How agent replies show. paragraph: each paragraph or code block shows when it is complete. buffered: each whole text segment shows when it is complete.'),
  rateLimitBehavior: z.enum(['ask', 'queue', 'continue', 'stop']).describe('What a run does at a provider rate limit. ask: hold the prompt and ask the person. queue: wait and try again at the reset. continue and stop: end the run and hold nothing (the two behave the same).'),
  autoRenameSessions: z.boolean(),
  showToolCalls: z.boolean(),
  autoOpenArtifacts: z.boolean().describe('Open the Artifacts surface beside the conversation when new artifacts arrive on desktop and web.'),
  artifactChipSize: z.enum(ARTIFACT_CHIP_SIZES).describe('The size of the chips under a reply that list the items the turn linked.'),
  showDiffSummaryAfterTurn: z.boolean(),
  keepDiffSummaryOnEarlierTurns: z.boolean(),
  openAtLastMessage: z.boolean().describe('Open a long reply at the latest user message when there is no saved reading position.'),
  hideServerBackgroundWork: z.boolean().describe('Leave out the background row under a finished turn when the only work still running is servers that the agent started. The Running servers list shows them and can stop them.'),
  collapseComposerWhenIdle: z.boolean(),
  fontFamily: fontPresetSchema('fontFamily'),
  fontSize: z.number().min(8).max(32),
  codeFontFamily: fontPresetSchema('codeFontFamily'),
  codeFontSize: z.number().min(8).max(32),
  documentFontFamily: fontPresetSchema('documentFontFamily'),
  documentFontSize: z.number().min(12).max(40),
  promptFontFamily: fontPresetSchema('promptFontFamily'),
  promptFontSize: z.number().min(8).max(32),
  assistantTextOpacity: z.number().int().min(MIN_ASSISTANT_TEXT_OPACITY).max(100),
  conversationWidth: z.enum(CONVERSATION_WIDTHS).describe('The maximum width of transcript text. narrow: up to 40rem. comfortable: up to about 68rem, by pane width. full: the full pane.'),
  extraInstructions: z.string().max(MAX_INSTRUCTIONS),
  modelInstructions: z.record(z.string().max(MAX_MODEL_ID), z.string().max(MAX_INSTRUCTIONS)).refine((value) => Object.keys(value).length <= 50).describe('Text from the person that is added to the system prompt when one model runs, by resolved model id.'),
  tabGroupMode: z.enum(TAB_GROUP_MODES).describe('The order that the next-tab and previous-tab keys follow. flat: tab order. status: grouped by waiting, rate-limited, running, completed, error, idle. unread: unread tabs first.'),
  sidebarCompletedRetentionDays: z.number().int().min(1).max(365),
  sidebarMotionMs: z.number().int().min(0).max(MAX_SIDEBAR_MOTION_MS),
  sidebarView: z.enum(SIDEBAR_VIEWS).describe('How the session sidebar on desktop and web groups sessions. status: by status, with a Working section. project: one folder per project.'),
  projectPanelCheckoutFirst: z.boolean().describe('Show the checkout before the host in mobile session details.'),
  projectPanelOrder: z.array(z.string().min(1).max(MAX_PROJECT_PANEL_ITEM_ID)).max(64).describe('Preferred order of project panel cards and rows on desktop and web. Card ids order the cards. Row ids, including individual usage providers, only order rows within their own card.'),
  projectPanelHiddenItems: z.array(z.string().min(1).max(MAX_PROJECT_PANEL_ITEM_ID)).max(MAX_PROJECT_PANEL_HIDDEN_ITEMS).describe('Hidden project panel items, including the session details on mobile, by id: a section (environment, git, resources, bookmarks, servers, goal, agents, webhooks) or a row kind in one (environment.folders, environment.host, environment.checkout on mobile, environment.terminal, environment.usage, git.branch, goal.budget, agents.previous, and others), or the quota of one provider in the Usage row (environment.usage.<provider id>, for example environment.usage.codex). Empty shows all. The resources section, environment.usage, and the Git action rows (git.commit, git.pullRequestAction, git.discard) are hidden by default.'),
  sidebarPlaces: z.object({
    order: z.array(z.string().min(1).max(MAX_SIDEBAR_PLACE_ID)).max(MAX_SIDEBAR_PLACES),
    hidden: z.array(z.string().min(1).max(MAX_SIDEBAR_PLACE_ID)).max(MAX_SIDEBAR_PLACES),
  }).strict().describe('The Solus places in the places column of the sidebar on desktop and web, by id: workspace, automations, insights, prs, tasks, search. order: the order the person chose; a place it does not name follows in the default order. hidden: the places that do not show. Sessions always shows first.'),
  sidebarRowLayout: z.object({
    lines: z.array(sidebarRowLineSchema).min(1).max(MAX_SIDEBAR_ROW_LINES),
    hidden: sidebarRowLineSchema,
    sameHeight: z.boolean(),
    compact: z.boolean(),
  }).partial().strict().describe('The layout of a session row in the session sidebar on desktop and web. lines: the lines of the row from the top, 1 to 4, each the items on that line in order; hidden: the items that do not show. An item is an id, or id:form: title (forms truncate, wrap), status, projectIcon, projectName, owner, host (forms wide: the name leaves in a narrow sidebar, full: the name at every width, compact: icon only), branch (forms wide, compact), pullRequest, issues, provider, spacer. The title cannot be hidden; a hidden status keeps its mark at the end of the top line. An item a layout does not name takes its default line. sameHeight: keep every line that has items, so all rows have the same height. compact: less space above, below, and between the lines of a row. Empty is the default layout.'),
  sidebarRowActions: sidebarRowChoicesSchema.describe('The hover actions of a session row in the session sidebar on desktop and web. shown: the actions that show, in order; hidden: the actions that do not. Ids: pin, snooze, wake, complete, reopen, archive (shown by default), rename, markUnread, stop, openBeside, fork, more (hidden by default). An id in neither list takes its default. Empty is the default.'),
  sidebarTooltipItems: sidebarRowChoicesSchema.describe('The lines of the tooltip of a session in the session sidebar on desktop and web, under its title, which always shows. shown: the lines that show, in order; hidden: the lines that do not. Ids: project, task, agent, host, branch, status (shown by default), lifecycle, pullRequest, owner, path, created (hidden by default). An id in neither list takes its default. Empty is the default.'),
  sidebarApps: z.array(z.object({
    host: z.string().min(1).max(MAX_SIDEBAR_APP_REF),
    appId: z.string().min(1).max(MAX_SIDEBAR_APP_REF),
  }).strict()).max(MAX_SIDEBAR_APPS).describe('The apps pinned in the places column of the sidebar on desktop and web, below the Solus places, in order. host: the installation id of the host that runs the app.'),
  pinnedProjectIds: z.array(z.string().min(1).max(200)).max(PINNED_PROJECTS_MAX).describe('The projects in the project picker of the person, in order: shared project ids and the ids of the other projects.'),
  issueSources: z.array(issueSourceSchema).max(MAX_ISSUE_SOURCES).describe('Where the person reads issues from: GitHub repositories, GitHub Projects, Jira projects, Jira boards and Linear teams. Tasks belong to no Solus project (docs/tasks.md).'),
  prSavedViews: prSavedViewsSchema.describe('Named personal PR filters, synced across clients.'),
  issueSavedViews: issueSavedViewsSchema.describe('Named personal issue filters, synced across clients.'),
  delegationInstructions: z.string().max(MAX_INSTRUCTIONS).describe('Additional instructions for an agent when it delegates work.'),
  workerModel: workerModelSelectionSchema.nullable().describe('The default provider, model, and reasoning for child sessions. Applies when the caller specifies neither a provider nor a model.'),
  fallbackModel: workerModelSelectionSchema.nullable().describe('The provider, model, and reasoning for a session that solus_session_start starts with neither a provider nor a model while the provider of its default model is out of usage. Null: no fallback.'),
  textGenerationModel: modelSelectionSchema.describe('The model that writes session titles, worktree names, and the SQL of Insights questions, and commit and pull request text when sourceControlWriterModel is null.'),
  sourceControlWriterModel: modelSelectionSchema.nullable().describe('The model that writes commit messages and pull request text. Null uses textGenerationModel.'),
  sourceControlWriting: z.object({
    mode: z.enum(['repo_conventions', 'conventional_commits', 'custom']),
    customInstructions: z.string().max(8_000),
    followPullRequestTemplate: z.boolean(),
  }).strict().describe('How commit and pull request text is written. mode repo_conventions: like the last 20 commits. conventional_commits: type(scope): subject. custom: customInstructions (up to 8000 characters). followPullRequestTemplate: fill in the pull request template of the repository.'),
  hostBalancing: z.object({
    enabled: z.boolean(),
    preferences: z.record(z.string().max(200), z.enum(HOST_BALANCE_PREFERENCES)),
  }).strict().describe('Auto balance of new sessions. preferences: by host id.'),
  foundHostAnswers: z.record(z.string().max(200), z.enum(FOUND_HOST_ANSWERS)).describe('The answer to "<host> is available. Connect it?" for each personal host of the account, by host installation id. connect: the clients of the account use the host. not-now: they do not ask again.'),
  worktreeBranchNaming: worktreeBranchNamingSchema.describe('How branches of new worktrees get their names. generated: {prefix}/{slug}, renamed when a title exists. static: {prefix}/{id}. custom: a template with {prefix}, {slug}, {id}, and {user}. The .solus/config.json of a project can override it.'),
  codebaseNaming: projectNamingSchema.describe('How Solus names a project that it forms from separate folders. generated: a short name from a small model call. folders: a name from the folder names. The .solus/config.json of a project can override it.'),
}

export const personalSettingsSchema = z.object(PERSONAL_SETTING_SCHEMAS).strict()
export type PersonalSettings = z.output<typeof personalSettingsSchema>
export type PersonalSettingKey = keyof PersonalSettings

export const PERSONAL_SETTING_KEYS = keysIn(PERSONAL_SETTING_SCHEMAS)
export const personalSettingKeySchema = z.enum(PERSONAL_SETTING_KEYS)

export const personalSettingsDocumentSchema = personalSettingsSchema.partial().strict().extend({ modelRouting: z.unknown().optional() }).transform(({ modelRouting: _removed, ...settings }) => settings)
export type PersonalSettingsDocument = z.output<typeof personalSettingsDocumentSchema>

export const SHOW_ME_LENS: SavedLens = {
  id: 'show-me',
  name: 'Show me',
  prompt: 'Read the show-me skill at https://raw.githubusercontent.com/humanlayer/skills/refs/heads/main/plugins/show-me/skills/show-me/SKILL.md and follow it to help me understand this change visually. Put every view in this lens: draw Mermaid-style diagrams as inline SVG, and do not open a file.',
}

export function addShowMeLens(document: PersonalSettingsDocument): PersonalSettingsDocument {
  const lenses = document.savedLenses
  if (!lenses || lenses.length >= 100) return document
  if (lenses.some((lens) => lens.id === SHOW_ME_LENS.id || lens.name === SHOW_ME_LENS.name || lens.prompt === SHOW_ME_LENS.prompt)) return document
  return { ...document, savedLenses: [...lenses, structuredClone(SHOW_ME_LENS)] }
}

export const REVIEW_TEMPLATES: SavedReview[] = [
  {
    id: 'full-review',
    name: 'Full review',
    prompt: 'Review the whole change. Put bugs first, then risks for existing users, then code that can be simpler. Give the file and line for each comment.',
    runsOn: { provider: 'claude-code', model: 'claude-opus-5-5', reasoningEffort: 'high' },
  },
  {
    id: 'security',
    name: 'Security',
    prompt: 'Look for secrets in logs, missing permission checks, unsafe input, and data that leaves the host. Give the file and line, and the steps that show the problem.',
    runsOn: { provider: 'claude-code', model: 'claude-fable-5-2', reasoningEffort: 'max' },
  },
  {
    id: 'bugs-and-regressions',
    name: 'Bugs and regressions',
    prompt: 'Find changes that break behavior that works now. Read the callers of each changed function. For each bug, give the file and line, the input that shows it, and the wrong result.',
    runsOn: { provider: 'codex', model: 'gpt-6.2-sol', reasoningEffort: 'high' },
  },
  {
    id: 'test-coverage',
    name: 'Test coverage',
    prompt: 'List the new branches and states that no test runs. Suggest the smallest test for each one, and give the file where it belongs.',
    runsOn: { provider: 'claude-code', model: 'claude-sonnet-5-5', reasoningEffort: 'medium' },
  },
]

export const DEFAULT_PERSONAL_SETTINGS: PersonalSettings = {
  voiceDictionary: DEFAULT_VOICE_DICTIONARY,
  themeMode: 'light',
  colorTheme: { light: 'solus', dark: 'solus' },
  themeCss: '',
  activeAgent: 'claude-code',
  defaultPermissionMode: 'full-access',
  notifications: DEFAULT_NOTIFICATION_SETTINGS,
  defaultModels: {},
  modelOptionsByProvider: {},
  handoffHistoryTokens: 16_000,
  reviewAgent: DEFAULT_REVIEW_AGENT,
  reviewModel: DEFAULT_REVIEW_MODEL,
  reviewReasoning: DEFAULT_REVIEW_REASONING,
  reviewGuideInstructions: '',
  savedLenses: [SHOW_ME_LENS],
  savedReviews: REVIEW_TEMPLATES,
  generatePrGuidesOnOpen: false,
  responseStreamingMode: 'paragraph',
  rateLimitBehavior: 'ask',
  autoRenameSessions: true,
  showToolCalls: true,
  autoOpenArtifacts: false,
  artifactChipSize: 'medium',
  showDiffSummaryAfterTurn: false,
  keepDiffSummaryOnEarlierTurns: true,
  openAtLastMessage: false,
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
  projectPanelCheckoutFirst: false,
  projectPanelOrder: [],
  projectPanelHiddenItems: ['resources', 'environment.usage', 'git.commit', 'git.pullRequestAction', 'git.discard'],
  sidebarPlaces: { order: [], hidden: [] },
  sidebarRowLayout: {},
  sidebarRowActions: {},
  sidebarTooltipItems: {},
  sidebarApps: [],
  pinnedProjectIds: [],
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
  foundHostAnswers: {},
  worktreeBranchNaming: DEFAULT_WORKTREE_BRANCH_NAMING,
  codebaseNaming: DEFAULT_PROJECT_NAMING,
}

export function personalSettingsWithDefaults(document: PersonalSettingsDocument, defaults: PersonalSettings = DEFAULT_PERSONAL_SETTINGS): PersonalSettings {
  return structuredClone({ ...defaults, ...document })
}

export const MAX_PERSONAL_SETTINGS_BYTES = 128 * 1024

export function personalSettingsByteLength(document: PersonalSettingsDocument): number {
  return new TextEncoder().encode(JSON.stringify(document)).byteLength
}


const executionPreferencesSchema = personalSettingsSchema.pick({
  defaultPermissionMode: true,
  handoffHistoryTokens: true,
  responseStreamingMode: true,
  rateLimitBehavior: true,
  autoRenameSessions: true,
  extraInstructions: true,
  modelInstructions: true,
  issueSources: true,
  delegationInstructions: true,
  workerModel: true,
  fallbackModel: true,
  textGenerationModel: true,
  sourceControlWriterModel: true,
  sourceControlWriting: true,
  worktreeBranchNaming: true,
  codebaseNaming: true,
  reviewAgent: true,
  reviewModel: true,
  reviewReasoning: true,
  reviewGuideInstructions: true,
}).strip()
export const EXECUTION_PREFERENCE_KEYS = executionPreferencesSchema.keyof().options
export type ExecutionPreferenceKey = (typeof EXECUTION_PREFERENCE_KEYS)[number]

export type ExecutionPreferences = Partial<Pick<PersonalSettings, ExecutionPreferenceKey>>

export const DEFAULT_EXECUTION_PREFERENCES = executionPreferencesSchema.parse(DEFAULT_PERSONAL_SETTINGS)

function isExecutionPreferenceKey(key: string): key is ExecutionPreferenceKey {
  return EXECUTION_PREFERENCE_KEYS.some((known) => known === key)
}

export interface KnownExecutionPreferences {
  preferences: ExecutionPreferences
  ignored: string[]
}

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

export const sentPersonalSettingsSchema = z.looseObject({})
export type SentPersonalSettings = z.output<typeof sentPersonalSettingsSchema>

export interface KnownPersonalSettings {
  settings: PersonalSettingsDocument
  ignored: string[]
}

export function knownPersonalSettings(sent: SentPersonalSettings): KnownPersonalSettings {
  const settings: PersonalSettingsDocument = {}
  const ignored: string[] = []
  for (const [key, value] of Object.entries(sent)) {
    const parsed = isPersonalSettingKey(key) ? PERSONAL_SETTING_SCHEMAS[key].safeParse(value) : null
    if (parsed?.success) Object.assign(settings, { [key]: parsed.data })
    else ignored.push(key)
  }
  return { settings, ignored: ignored.sort() }
}

export function executionPreferencesOf(settings: PersonalSettingsDocument): ExecutionPreferences {
  const preferences: ExecutionPreferences = {}
  for (const key of EXECUTION_PREFERENCE_KEYS) {
    if (Object.hasOwn(settings, key)) Object.assign(preferences, { [key]: structuredClone(settings[key]) })
  }
  return preferences
}

export const storedExecutionPreferencesSchema = executionPreferencesSchema.partial() satisfies z.ZodType<ExecutionPreferences, unknown>

export interface ExecutionPreferenceSnapshot {
  capturedAt: number
  preferences: ExecutionPreferences
}

export const executionPreferenceSnapshotSchema = z.object({
  capturedAt: z.number(),
  preferences: storedExecutionPreferencesSchema,
}) satisfies z.ZodType<ExecutionPreferenceSnapshot, unknown>


export const PERSONAL_DOCUMENT_KINDS = ['settings', 'agent-profile', 'settings-sync'] as const
export type PersonalDocumentKind = (typeof PERSONAL_DOCUMENT_KINDS)[number]

export type PersonalSettingsSource = 'host' | 'account'

export interface HostPersonalSettings {
  settings: PersonalSettingsDocument
  source: PersonalSettingsSource
  followsAccount: boolean
  accountVersion: string | null
  updatedAt: number | null
  syncSettings: boolean
}

export interface PersonalSettingsPatch {
  set: PersonalSettingsDocument
  reset: PersonalSettingKey[]
}

export interface PersonalSettingsPatchResult {
  settings: HostPersonalSettings
  ignored: string[]
}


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
  'sidebarHiddenHosts',
  'sidebarPlacesHiddenOnDevice',
  'lastProject',
  'skySceneChoice',
  'showsSidebarSky',
  'showsDraftMark',
  'onboardingCompleted',
  'browserCookiePromptDismissed',
] as const

export interface DeviceSettings {
  voiceModeEnabled: boolean
  rawAudio: boolean
  autoSendVoiceTranscripts: boolean
  vadSilenceMs: number
  defaultEditor: EditorId | null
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

export const deviceSettingsSchema = z.object({
  voiceModeEnabled: z.boolean().catch(false),
  rawAudio: z.boolean().catch(false),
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
  rawAudio: false,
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

export function effectiveFontFamily(key: FontPreferenceKey, personal: Pick<PersonalSettings, FontPreferenceKey>, device: Pick<DeviceSettings, (typeof FONT_OVERRIDE_KEYS)[FontPreferenceKey]>): { family: string; overridden: boolean } {
  const override = device[FONT_OVERRIDE_KEYS[key]]
  return override ? { family: override, overridden: true } : { family: personal[key], overridden: false }
}



export const accountSettingsResponseSchema = z.object({
  version: apiVersionSchema,
  generation: z.number().int().nonnegative().meta({ description: 'It goes up when the document is deleted. A copy with an older generation is not valid.' }),
  settings: z.preprocess((sent) => {
    const document = sentPersonalSettingsSchema.safeParse(sent)
    return document.success ? knownPersonalSettings(document.data).settings : sent
  }, personalSettingsDocumentSchema),
  updatedAt: apiDatetimeSchema.nullable(),
})
export type AccountSettingsResponse = z.infer<typeof accountSettingsResponseSchema>

export const accountSettingsPatchRequestSchema = z.object({
  set: personalSettingsDocumentSchema,
  reset: z.array(personalSettingKeySchema).max(PERSONAL_SETTING_KEYS.length).default([]),
}).strict()
export type AccountSettingsPatchRequest = z.input<typeof accountSettingsPatchRequestSchema>
