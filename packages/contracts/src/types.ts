import { reasoningEffortSchema, type ReasoningEffort } from './reasoning-effort'
import type { ProviderStartup } from './provider-startup'
import type { QueueEntryDetails, QueueAttachment, QueuedComposer } from './session-queue'
import type { SessionSearchReason, SessionSearchTarget } from './session-search'
import { hostPathKey } from './host-path'
import type { ReplyHtmlLayout, ReplyImageSize, WireSessionLoadMessage } from './session-history'
import type { SecretOutcomeRecord } from './secret-request'
import type { AddMachineAsk, HostProvidersAsk } from './add-machine'
import type { CloudMachineAsk } from './cloud-machine-card'
import rawModelProfiles from './model-profiles.json'
import type { GitIdentity, GitState } from './git-types'
import type { IssueSnapshot, SessionIssueLink } from './task-types'
import type { PrReviewTarget, PullRequest } from './providers'
import type { BrowserRecordingRef, BrowserSnapshotRef } from './browser-types'
import type { DeviceRunProfile } from './device-types'
import type { Attribution, ForwardedMessage, User } from './user'
import type { Activity } from './activity'
import type { ResourceRole, ShareSummary } from './sharing'
import type { SessionState, SessionView } from './session-state'
import type { SessionExecution } from './session-execution'
import type { SessionPullRequestIdentity, SessionPullRequestLink } from './session-pull-requests'
import type { MediaType } from './media-types'
import type { WorktreeBranchNaming } from './worktree-branch-naming'
import type { ExecutionPreferenceSnapshot, ExecutionPreferences } from './settings'
import type { ExchangeOutcome, ExchangeRequest, SessionOutput } from './session-exchange'
import type { Project, ProjectNaming, SessionAttachedFolder, SessionFolder } from './projects'
import { isTaskFolderPath, TASK_FOLDER_ROOT_NAME } from './projects'
import { z } from 'zod'


export const AGENT_IDS = ['claude-code', 'codex', 'opencode', 'replay', 'antigravity'] as const
export type AgentId = (typeof AGENT_IDS)[number]
export const agentIdSchema = z.enum(AGENT_IDS)

export const SESSION_AGENT_IDS = ['claude-code', 'codex', 'antigravity'] as const satisfies readonly AgentId[]

export const SOLUS_TOOL_AGENT_IDS = ['claude-code', 'codex', 'antigravity'] as const satisfies readonly AgentId[]

export const AGENT_LABELS = {
  'claude-code': 'Claude',
  codex: 'Codex',
  opencode: 'OpenCode',
  replay: 'Replay',
  antigravity: 'Google Antigravity',
} as const satisfies Record<AgentId, string>


export type AgentBinaries = { readonly [agent in AgentId]?: string }

export const AGENT_BIN: AgentBinaries = {
  'claude-code': 'claude',
  'codex': 'codex',
  'opencode': 'opencode',
  'antigravity': 'agy',
}

export const DEFAULT_SERVER_PORT = 3000
export const DEFAULT_DESKTOP_SERVER_PORT = 3001

export type FileManagerKind = 'finder' | 'file-explorer' | 'files'

export interface HostCapabilities {
  environmentName?: string | null
  checkoutStatus?: boolean
  version?: string
  name?: string
  sessionDirectoryOpen?: boolean
  sessionShell?: boolean
  sessionListSettledAfter?: boolean
  stopSessionTurn?: boolean
  gitBranchPage?: boolean
  gitCancelAction?: boolean
  linkedSessions?: boolean
  sessionWorkspace?: boolean
  sessionComposer?: { sideChatCommands: boolean }
  attachUpload?: boolean
  pastedSecretFiles?: boolean
  vaultSecretFiles?: boolean
  assetUrls?: boolean
  githubMediaUrls?: boolean
  skillsInstall?: boolean
  skillsSearch?: boolean
  skillsFromSource?: boolean
  skillsPreview?: boolean
  skillsManage?: boolean
  voiceModel?: boolean
  hostLoad?: boolean
  voiceStreaming?: boolean
  automations?: boolean
  automationTargets?: boolean
  codeIntel?: boolean
  githubProvider?: boolean
  browser?: boolean
  browserRecording?: boolean
  attachStreamUpload?: boolean
  directFileUploadBytes?: number
  atlassianProvider?: boolean
  hostUpdates?: boolean
  modelProfiles?: boolean
  headless?: boolean
  desktopHandlers?: boolean
  agents?: { claude: boolean; codex: boolean; agy: boolean }
  dictation?: boolean
  platform?: string
  fileManager?: FileManagerKind
  projectCount?: number
  agentAuth?: { claude: boolean }
  gitAuth?: { github: boolean }
  projectsBaseDirectory?: string
  projectsBaseDirectoryIsSet?: boolean
  memberFolders?: MemberFolderPlace[]
}

export interface MemberFolderPlace {
  label: string
  path: string
}

export type SetupAgent = 'claude' | 'codex' | 'agy'

export const SETUP_AGENT_LABELS = { claude: 'Claude Code', codex: 'Codex', agy: 'Google Antigravity' } as const satisfies Record<SetupAgent, string>
export type SetupStreamStep =
  | 'install-claude' | 'install-codex' | 'install-agy' | 'install-git' | 'install-gh' | 'clone'
export type SetupStepStatus = 'running' | 'done' | 'failed'

export interface SetupLogEvent {
  step: SetupStreamStep
  line: string
}

export interface SetupStatusEvent {
  step: SetupStreamStep
  status: SetupStepStatus
  error?: string
}

export interface SetupStepResult {
  step: SetupStreamStep
  status: Exclude<SetupStepStatus, 'running'>
  error?: string
  providerUpdate?: import('./host-update-types').ProviderUpdateOperation
}

export interface SetupAgentAuthCheckResult {
  agent: SetupAgent
  installed: boolean
  authenticated: boolean | null
}

export interface SetupGithubRepo {
  name: string
  fullName: string
  private: boolean
  cloneUrl: string
  updatedAt: string
}

export type SetupGithubReposResult =
  | { connected: false }
  | { connected: true; repos: SetupGithubRepo[] }

export type CloneAuth = 'ssh' | 'token' | 'anonymous'

export interface SetupCloneProjectResult {
  path: string
  projectKey: string
  auth: CloneAuth
}

export interface GithubDelegatedCredential {
  accessToken: string
  login: string
}

export interface DispatchRepository {
  cloneUrl: string
  credential?: GithubDelegatedCredential
  worktreePath?: string
  baseBranch?: string
  newWorktree?: boolean
  files?: CopiedProjectFile[]
}

export interface DispatchMemberFolder {
  name: string
  repository: DispatchRepository | null
}

export const COPIED_FILE_MAX_BYTES = 1024 * 1024
export const COPIED_FILES_MAX_TOTAL_BYTES = 4 * 1024 * 1024

export interface CopiedProjectFile {
  path: string
  contentBase64: string
}

export interface IgnoredProjectFile {
  path: string
  byteLength: number
  included: boolean
}

export interface IgnoredProjectFiles {
  files: IgnoredProjectFile[]
  truncated: boolean
  hasIncludeFile: boolean
}

export interface WorktreeIncludeChange {
  path: string
  included: boolean
}

export interface SetupSyncProjectRequest {
  path: string
  cloneUrl: string
}

export interface SetupAdoptProjectResult {
  path: string
  projectKey: string
}

export type CloneProtocol = 'https' | 'ssh'

export interface SetupCloneProjectRequest {
  cloneUrl: string
  name?: string
  destination?: string
  protocol?: CloneProtocol
  clean?: boolean
  credential?: GithubDelegatedCredential
  partialClone?: boolean
}

export interface PackageInstallCommand {
  display: string
  autoRunnable: boolean
  label?: string
  followUp?: string
}

export interface GitCommitIdentity {
  name: string
  email: string
}

export interface HostReadiness {
  platform: string
  home: string
  projectsRoot: string
  git: {
    installed: boolean
    identity: GitCommitIdentity | null
    credentialHelper: boolean
  }
  github: {
    solusToken: boolean
    solusLogin: string | null
    solusScopes?: string[]
    ghCli: boolean
    ghAuthenticated: boolean
    ghLogins: string[]
  }
  ssh: {
    publicKeys: string[]
  }
  agents: Record<SetupAgent, { installed: boolean; signedIn: boolean }>
  installGit: PackageInstallCommand | null
  installGh: PackageInstallCommand | null
}

export interface SetupSshAccessResult {
  host: string
  ok: boolean
  message: string
}

export type HostOperatingSystem = 'macos' | 'windows' | 'linux'

export interface DiscoveredServer {
  host: string
  port: number
  name: string
  hostId: string
  os?: HostOperatingSystem
  source: 'lan' | 'tailnet'
}


export interface UsageData {
  inputTokens?: number
  outputTokens?: number
  cacheReadTokens?: number
  cacheCreationTokens?: number
  reasoningTokens?: number
  contextWindowTokens?: number
}

export interface PartialTurnUsage {
  usage: UsageData
  costUsd?: number
  durationMs?: number
}

export interface ContextUsage {
  usedTokens: number
  windowTokens?: number
  compactAtTokens?: number
  inputTokens?: number
  cacheReadTokens?: number
  cacheCreationTokens?: number
  outputTokens?: number
  categories?: ContextUsageCategory[]
  groups?: ContextUsageGroup[]
}

export interface ContextUsageCategory {
  name: string
  tokens: number
  deferred?: boolean
}

export interface ContextUsageDetailItem {
  name: string
  tokens: number
  detail?: string
}

export interface ContextUsageGroup {
  label: string
  tokens: number
  items: ContextUsageDetailItem[]
}

export interface PermissionOption {
  id: string
  label: string
  kind?: string
}


export { reasoningEffortSchema, type ReasoningEffort }

export const REASONING_EFFORT_LABELS = {
  none: 'None',
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  xhigh: 'Extra High',
  max: 'Max',
  ultra: 'Ultra',
  persistent: 'Persistent',
  ultracode: 'Ultra Code'
} satisfies Record<ReasoningEffort, string>

export interface ModelConfig {
  modelId: string | null
  reasoningEffort: ReasoningEffort
  contextWindow: number | null
  fastMode: boolean
}

export interface HeadlessSessionRequest {
  forwarded?: ForwardedMessage
  sessionId?: string
  permissionMode?: PermissionMode
  prompt: string
  title?: string
  provider: AgentId
  modelId: string | null
  reasoningEffort: ReasoningEffort
  contextWindow: number | null
  cwd: string
  worktreeBaseBranch?: string | null
  isolation?: 'worktree'
  startedBy?: SessionStarterFromHost
  imageAttachmentRefs?: PromptImageRef[]
  organizationId?: string
  project?: Project
  exchange?: HeadlessExchange
}

export interface HeadlessExchange {
  exchangeId: string
  sender: string
  place?: { rootSessionId: string; depth: number }
}

export interface HeadlessPromptRequest {
  forwarded?: ForwardedMessage
  sessionId: string
  prompt: string
  delivery: PromptDelivery | 'auto'
  promptId: string
  imageAttachmentRefs?: PromptImageRef[]
  sender?: string
  permissionMode?: PermissionMode
  model?: { provider: AgentId; modelId: string; reasoningEffort: ReasoningEffort }
  releaseRateLimit?: boolean
}

export interface HeadlessPromptResult {
  disposition: 'started' | 'steered' | 'queued'
  queueId?: string
  rateLimitHold?: { resetsAt?: number; limitType?: string }
  rateLimitReleased?: boolean
}

export type SessionPlace = 'chat' | 'project'

export type SessionStarter =
  | { kind: 'person'; personKey: string; fork?: SessionForkPoint }
  | { kind: 'automation'; automationId: string; runId: string }
  | { kind: 'webhook'; webhookId: string; deliveryId: string }
  | { kind: 'service'; installationId: string; serviceName: string; runId: string }
  | { kind: 'session'; sessionId: string; hostLabel?: string }

export type SessionStarterFromHost = Extract<SessionStarter, { kind: 'session' }> & { hostLabel: string }

export type ServiceStarter = Extract<SessionStarter, { kind: 'service' }>

export type SessionOrigin = SessionStarterFromHost | ServiceStarter

export interface SessionForkPoint {
  sourceSessionId: string
  sourceThreadId: string
  pointId: string
  historySessionId?: string
}


export interface ModelProfile {
  label: string
  isLegacy?: boolean
  reasoningLevels: ReasoningEffort[]
  defaultReasoningEffort: ReasoningEffort
  supportsFastMode: boolean
  contextWindows: number[]
  defaultContextWindow: number
}

const modelProfileSchema = z.object({
  label: z.string(),
  isLegacy: z.boolean().optional(),
  reasoningLevels: z.array(reasoningEffortSchema),
  defaultReasoningEffort: reasoningEffortSchema,
  supportsFastMode: z.boolean(),
  contextWindows: z.array(z.number()),
  defaultContextWindow: z.number(),
})
const providerModelProfilesSchema = z.record(z.string(), modelProfileSchema)
export const modelProfilesSchema = z.object({
  'claude-code': providerModelProfilesSchema.optional(),
  codex: providerModelProfilesSchema.optional(),
  opencode: providerModelProfilesSchema.optional(),
  antigravity: providerModelProfilesSchema.optional(),
  replay: providerModelProfilesSchema.optional(),
})

export type ModelProfiles = z.infer<typeof modelProfilesSchema>

export const BUNDLED_MODEL_PROFILES: ModelProfiles = modelProfilesSchema.parse(rawModelProfiles)

export const MODEL_PROFILES: ModelProfiles = structuredClone(BUNDLED_MODEL_PROFILES)

const BUILT_IN_MODEL_IDS = {
  'claude-code': 'claude-opus-5-6',
  codex: 'gpt-6.3-astra',
  antigravity: 'gemini-4-neon',
  opencode: null,
  replay: null,
} satisfies Record<AgentId, string | null>

export function builtInModelFor(provider: AgentId, profiles = MODEL_PROFILES[provider] ?? {}, candidates = Object.keys(profiles)): string {
  const preferred = BUILT_IN_MODEL_IDS[provider]
  if (preferred && candidates.includes(preferred)) return preferred
  return candidates.find((id) => !profiles[id]?.isLegacy) ?? candidates[0] ?? ''
}

export function replaceModelProfiles(next: ModelProfiles): void {
  for (const provider of ['claude-code', 'codex', 'opencode', 'antigravity'] as const) {
    const incoming = structuredClone(next[provider] ?? BUNDLED_MODEL_PROFILES[provider] ?? {})
    const model = BUILT_IN_MODEL_IDS[provider]
    if (model) {
      const profile = incoming[model]
      const effort = BUNDLED_MODEL_PROFILES[provider]?.[model]?.defaultReasoningEffort
      if (effort && profile?.reasoningLevels.includes(effort)) profile.defaultReasoningEffort = effort
    }
    const current = MODEL_PROFILES[provider]
    if (!current) {
      MODEL_PROFILES[provider] = incoming
      continue
    }
    for (const modelId of Object.keys(current)) delete current[modelId]
    Object.assign(current, incoming)
  }
}

export interface ProviderModels {
  models: Array<{ id: string; label: string }>
  defaultModel: string
}

export function providerModelsFor(provider: AgentId): ProviderModels {
  const profiles = Object.entries(MODEL_PROFILES[provider] ?? {})
  return {
    models: profiles.map(([id, profile]) => ({ id, label: profile.label })),
    defaultModel: builtInModelFor(provider),
  }
}

export interface ModelProfilesStatus {
  agentCatalogRefreshed?: boolean
  source: 'bundled' | 'remote'
  fetchedAt: number | null
  checkedAt: number | null
  checking: boolean
  error: string | null
  profiles: ModelProfiles
}

const CLAUDE_STANDARD_CONTEXT_WINDOW = 200_000

export interface RuntimeModelVariant {
  modelId: string
  contextWindow: number | null
}

export function runtimeModelVariant(
  provider: string | null | undefined,
  runtimeModelId: string,
): RuntimeModelVariant {
  if (provider !== 'claude-code') return { modelId: runtimeModelId, contextWindow: null }
  return runtimeModelId.endsWith('[1m]')
    ? { modelId: runtimeModelId.slice(0, -4), contextWindow: 1_000_000 }
    : { modelId: runtimeModelId, contextWindow: CLAUDE_STANDARD_CONTEXT_WINDOW }
}

export function modelLabelFor(
  provider: AgentId | null | undefined,
  modelId: string | null | undefined,
): string | null {
  if (!modelId) return null
  if (!provider) return modelId
  const selectableModelId = runtimeModelVariant(provider, modelId).modelId
  return MODEL_PROFILES[provider]?.[selectableModelId]?.label
    ?? BUNDLED_MODEL_PROFILES[provider]?.[selectableModelId]?.label
    ?? modelId
}

export function isLegacyModel(
  provider: AgentId | null | undefined,
  modelId: string | null | undefined,
  profiles?: Record<string, ModelProfile>,
): boolean {
  if (!provider || !modelId) return false
  return (profiles ?? MODEL_PROFILES[provider])?.[modelId]?.isLegacy === true
}

export function defaultContextWindowFor(
  provider: AgentId | null | undefined,
  modelId: string | null | undefined,
): number | null {
  if (!provider || !modelId) return null
  return MODEL_PROFILES[provider]?.[modelId]?.defaultContextWindow ?? null
}


export type SessionStatus =
  | 'connecting'
  | 'idle'
  | 'running'
  | 'awaiting_input'
  | 'awaiting_plan'
  | 'rate_limited'
  | 'completed'
  | 'background'
  | 'failed'
  | 'interrupted'
  | 'dead'

export function isSteerableStatus(status: SessionStatus): boolean {
  return status === 'running'
}

export function isSessionBusyStatus(status: SessionStatus): boolean {
  return status === 'connecting'
    || status === 'running'
    || status === 'awaiting_input'
    || status === 'awaiting_plan'
    || status === 'rate_limited'
}

export function sessionRecordStatusOf(status: SessionStatus): SessionRecordStatus {
  switch (status) {
    case 'connecting':
    case 'running':
    case 'awaiting_input':
    case 'awaiting_plan':
    case 'rate_limited':
      return 'running'
    case 'interrupted':
      return 'interrupted'
    case 'idle':
    case 'completed':
    case 'background':
    case 'failed':
    case 'dead':
      return 'idle'
  }
}

export type RequestExpiry = 'run_ended' | 'closed'

export const REQUEST_NOT_ANSWERABLE_CODE = 'REQUEST_NOT_ANSWERABLE'

export function requestExpiryText(expiry: RequestExpiry): string {
  return expiry === 'run_ended'
    ? 'No longer answerable — the run ended.'
    : 'No longer answerable — it was answered elsewhere or closed.'
}

export interface PermissionRequest {
  questionId: string
  toolTitle: string
  toolDescription?: string
  toolInput?: PermissionToolInput
  options: Array<{ optionId: string; kind?: string; label: string }>
  turnAuthor?: User
  supportsFeedback?: true
  expired?: RequestExpiry
  /** The sub-agent that asks; its request outlives the turn that launched it. */
  subagent?: string
}

export interface PermissionToolInput {
  command?: unknown
  cwd?: unknown
  description?: unknown
  plan?: unknown
  planFilePath?: unknown
  url?: unknown
  old_string?: unknown
  new_string?: unknown
  changes?: unknown
}

export interface QuestionOption {
  label: string
  description?: string
  preview?: string
}

export interface QuestionItem {
  id?: string
  question: string
  header?: string
  options: QuestionOption[]
  multiSelect: boolean
  secretOptional?: true
  secretDelivery?: 'file' | 'app'
  secretUrl?: string
  /** A `request_secret` card only: the vault item the agent expects, such as "Stripe". The card selects it if it exists. */
  secretItem?: string
  /** A `request_secret` card only: the card may offer the vault, because the session is the machine owner's. */
  secretVault?: true
  /** A `request_secret` card only, with `secretDelivery: 'app'`: the app and the secret it declares. */
  secretApp?: { appId: string; appName: string; secret: string }
}

export interface QuestionAnswer {
  questionId: string
  questions: QuestionItem[]
  answers: Record<string, string>
}

export interface QuestionRequest {
  questionId: string
  questions: QuestionItem[]
  agentAnswerableForm?: { requiredFields: string[] }
  responseMode?: 'message'
  kind?: 'standard' | 'mcp_form' | 'mcp_url' | 'secret' | 'host-link' | 'cloud-machine' | 'host-providers' | 'continue-host' | 'product-feedback'
  continueHost?: import('./session-continuation').ContinueHostAsk
  productFeedback?: import('./product-feedback').ProductFeedbackAsk
  hostLink?: AddMachineAsk
  hostProviders?: HostProvidersAsk
  cloudMachine?: CloudMachineAsk
  message?: string
  url?: string
  serverName?: string
  canDecline?: boolean
  canCancel?: boolean
  turnAuthor?: User
  expired?: RequestExpiry
  remarks?: Record<string, string>
}

export interface PromptImageRef {
  mimeType: string
  hostPath: string
  name?: string
  width?: number
  height?: number
}

export interface PromptFileRef {
  mimeType: string
  hostPath: string
  name: string
}

export interface SessionMetadataAttachment {
  name: string
  type: 'image' | 'file' | 'design-selection'
  mimeType?: string
  size?: number
}

export interface SessionMetadataGenerationContext {
  sessionId?: string
  attachments?: SessionMetadataAttachment[]
  imageAttachments?: Array<{ mimeType: string; dataUrl: string }>
  imageAttachmentRefs?: PromptImageRef[]
}

export interface Attachment {
  id: string
  type: 'image' | 'file' | 'design-selection'
  name: string
  path: string
  hostPath?: string
  hostServerId?: string
  mimeType?: string
  dataUrl?: string
  size?: number
  width?: number
  height?: number
  needsReattach?: true
  designData?: DesignSelectionData
}

export const VOICE_MODEL_IDS = [
  'parakeet-unified-en-0.6b-Q8_0',
  'cohere-transcribe-2.0-nano-Q8_0',
] as const
export type VoiceModelId = (typeof VOICE_MODEL_IDS)[number]
export const DEFAULT_VOICE_MODEL_ID: VoiceModelId = 'parakeet-unified-en-0.6b-Q8_0'
export const voiceModelIdSchema = z.enum(VOICE_MODEL_IDS)

export interface VoiceModelOption {
  id: VoiceModelId
  label: string
  description: string
  sizeBytes: number
  installed: boolean
  default?: boolean
}

export interface VoiceModelStatus {
  state: 'checking' | 'downloading' | 'installing' | 'ready' | 'error'
  receivedBytes?: number
  totalBytes?: number
  error?: string
  modelId?: VoiceModelId
  models?: VoiceModelOption[]
}

export interface DesignSelectionData {
  screenshot: string
  cssSelector?: string
  componentName?: string
  componentFile?: string
  pageURL?: string
  viewport?: { width: number; height: number }
  annotationContext?: string
  browserMarks?: BrowserMark[]
  browserAppearance?: 'light' | 'dark'
}

export interface BrowserMark {
  id: string
  tool: 'pick' | 'region' | 'draw'
  pin: number
  selector?: string
  note?: string
  rect?: { x: number; y: number; width: number; height: number }
  path?: { x: number; y: number }[]
  scroll?: { x: number; y: number }
  ref?: string
  identifier?: string
}

export interface Prompt {
  text: string
  attachments: Attachment[]
  planRefs: PlanReference[]
  workRefs: WorkReference[]
  sessionRefs: SessionReference[]
}

export const PERMISSION_MODES = ['supervised', 'accept-edits', 'auto', 'full-access', 'plan'] as const
export type PermissionMode = (typeof PERMISSION_MODES)[number]

export interface RunConfig {
  location: RunLocation
  modelConfig: ModelConfig
  permissionMode: PermissionMode
  provider: AgentId | null
  sessionSkills: string[]
}

export interface Place {
  serverId: string
  path: string
}

export interface RunLocation {
  checkout: FolderCheckout | CloneCheckout | NewChatCheckout
  projectId: string | null
  noProject?: true
  project: Place | null
}

export interface NewChatCheckout {
  kind: 'new-chat'
  serverId: string
}

export interface FolderCheckout {
  kind: 'folder'
  serverId: string
  path: string
  git: GitCheckout | null
  newWorktree: { baseBranch: string | null; repositories: string[] | null } | null
}

export interface CloneCheckout {
  kind: 'clone'
  serverId: string
  repoKey: string
  defaultBranch: string | null
  start: CloneStart
}

export type CloneStart =
  | { kind: 'default-branch' }
  | { kind: 'worktree'; path: string; branch: string }
  | { kind: 'new-worktree'; baseBranch: string | null }

export type TaskTarget =
  | { kind: 'existing'; issueId: string }
  | { kind: 'none' }

export interface SessionSpec {
  prompt: Prompt
  run: RunConfig
  task: TaskTarget
  boundWorkId: string | null
  prReview?: PrReviewContext | null
}

export interface Tab {
  id: string
  sessionId: string
}

export interface SessionHandoffLineage {
  provider: AgentId
  sessionId: string
}

export interface SessionLineageMember {
  position: number
  provider: AgentId
  providerSessionId: string | null
  cwd: string
  startedAt: number
  endedAt: number | null
}

export interface SessionLineageResolution {
  sessionId: string
  members: SessionLineageMember[]
  active: SessionLineageMember
  lineageToken: string
}

export interface SessionDescription {
  lineage: SessionLineageResolution | null
  meta: SessionMeta | null
}

export type TurnStartKind = 'fresh' | 'follow_up' | 'steer'

export interface Session {
  queueVersion?: number
  queueHeld?: boolean
  id: string
  run: RunConfig
  startedBy?: SessionStarter
  parentSessionId?: string
  agentSessionId: string | null
  handoffPending?: boolean
  threadProvider?: AgentId | null
  handoffFrom?: SessionHandoffLineage
  status: SessionStatus
  messages: Message[]
  currentActivity: string
  providerStartup?: ProviderStartup | null
  currentTurnStart: TurnStartKind | null
  currentTurnStartedAt: number | null
  startedAt?: number | null
  lastSentAt?: number | null
  isStreamingText: boolean
  permissionQueue: PermissionRequest[]
  questionQueue: QuestionRequest[]
  outboundPrompts: OutboundPrompt[]
  rateLimitInfo: RateLimitInfo | null
  backgroundWorkRunning?: boolean
  backgroundTasks?: BackgroundTask[]
  lastResult: RunResult | null
  contextUsage: ContextUsage | null
  runUsage: UsageData | null
  retryAttempt: number
  terminalFailure: { content: string; timestamp: number } | null
  sessionModel: string | null
  prompt: Prompt
  pluginCommands: PluginCommandsResult
  progress: SessionProgress | null
  goal?: ThreadGoal | null
  pendingGoalObjective?: string | null
  statusCard: StatusCardState | null
  sessionChangedFiles: string[]
  sessionFolders: SessionFolder[]
  readOnlyReason: string | null
  organizationId: string | null
  loadingHistory: boolean
  historyTruncated: boolean
  historyCursor?: string | null
  historyPendingMessages?: WireSessionLoadMessage[]
  forkedFromSessionId: string | null
  forked: boolean
  forkSourceSessionId?: string | null
  forkExcludeLatestTurn?: boolean
  boundWorkId: string | null
  task: TaskTarget
  prReview: PrReviewContext | null
  diffComments: DiffComment[]
  diffGeneralComment: string
  diffCommentDraft: DiffCommentDraft | null
  title: string
  titleCustom: boolean
}

export interface PinnedSessionManifest {
  sessions: Record<string, PinnedSession>
}

export interface PinnedSession {
  sessionId: string
  serverId?: string
  provider: AgentId
  earlierProviders?: AgentId[]
  model?: string | null
  title: string
  cwd: string
  pinnedAt: number
}

export interface DiffCommentDraft {
  filePath: string
  startLine: number
  endLine: number
  side: 'old' | 'new'
  editingCommentId: string | null
  value: string
}

export interface TodoItem {
  content: string
  status: 'completed' | 'in_progress' | 'pending'
}

export interface SessionProgress {
  todos: TodoItem[]
  currentStep: number
  totalSteps: number
}

export interface PlanCommentReply {
  id: string
  author?: Attribution
  text: string
  createdAt: number
}

export interface CommentPin {
  x: number
  y: number
}

export interface CommentReadMark {
  userId: string
  readAt: number
}

export interface PlanComment {
  id: string
  selectedText: string
  comment: string
  textOffset?: number
  pin?: CommentPin
  author?: Attribution
  createdAt?: number
  resolvedAt?: number
  resolvedBy?: Attribution
  replies?: PlanCommentReply[]
  readAt?: number
  readBy?: CommentReadMark[]
}

export interface DiffComment {
  id: string
  filePath: string
  startLine: number
  endLine: number
  side: 'old' | 'new'
  selectedCode: string
  comment: string
  createdAt: number
}

export interface PrCheckoutContext {
  worktreePath: string
  branch: string
  baseSha: string
  headSha: string
}

export interface PrReviewContext extends PrReviewTarget, PrCheckoutContext {}

export type MergeMethod = 'merge' | 'squash' | 'rebase'

export interface PrMergeResult {
  merged: boolean
  message?: string
  detail?: PullRequest
}

export interface PrConflictResolutionResult {
  success: boolean
  review?: PrReviewContext
  conflictFiles?: string[]
  headRef?: string
  error?: string
}

export interface ContextCompaction {
  trigger?: 'manual' | 'auto'
  preTokens?: number
  postTokens?: number
  isRunning?: boolean
}

export interface ToolProgress {
  progress: number
  total?: number
  message?: string
}

export interface Message {
  sourceSessionId?: string
  replyHtmlLayout?: ReplyHtmlLayout[]
  replyImageSizes?: ReplyImageSize[]
  questionAnswer?: QuestionAnswer
  compaction?: ContextCompaction
  relay?: import('./session-exchange').RelaySource[]
  relayJoinsTurn?: boolean
  activity?: Activity
  questionResult?: string
  secretOutcomes?: SecretOutcomeRecord[]
  id: string
  role: 'user' | 'assistant' | 'tool' | 'system' | 'plan'
  content: string
  toolName?: string
  toolId?: string
  toolInput?: string
  historyToolInput?: import('./session-history').DeferredToolInput
  toolStatus?: 'running' | 'completed' | 'error'
  report?: string
  errorHead?: string
  contentBytes?: number
  toolCompletedAt?: number
  thinkingMs?: number
  thoughts?: string[]
  backgroundTaskId?: string
  backgroundTaskSettledAt?: number

  toolProgress?: ToolProgress
  backgroundTaskProgress?: {
    description?: string
    toolUses?: number
    totalTokens?: number
    durationMs?: number
    lastToolName?: string
  }
  subMessages?: Message[]
  subTodos?: TodoItem[]
  isStreaming?: boolean
  subagentType?: string
  timestamp: number
  planId?: string
  planToolUseId?: string
  workRef?: { workId: string; title: string; workType?: WorkType; contentVersion?: number; layout?: import('./artifact-page').ArtifactLayout }
  artifact?: {
    toolId?: string
    kind: 'html' | 'image'
    html?: string
    path?: string
    streaming?: boolean
    updatedAt?: string
    historyHtml?: Omit<import('./session-history').DeferredToolInput, 'key'> & { key?: string }
  }
  automationRef?: { automationId: string; name: string; trigger: AutomationTrigger; enabled: boolean }
  taskRef?: { issueId: string; title: string; url: string | null }
  browserSnapshot?: BrowserSnapshotRef
  toolImages?: ToolResultImage[]
  toolAudio?: ToolResultAudio[]
  toolLeftOut?: string[]
  browserRecording?: BrowserRecordingRef
  agentConversationRef?: AgentConversationRef
  reviewGuideRef?: import('./review').ReviewGuideReference
  attachments?: Attachment[]
  planRefs?: PlanReference[]
  workRefs?: WorkReference[]
  sessionRefs?: SessionReference[]
  via?: PromptVia
  sender?: PromptSender
  clientPromptId?: string
  author?: User
  suggestedBy?: User
  delivery?: PromptDelivery
  queuedWaitMs?: number
}


export type WorkType = 'doc' | 'slides' | 'artifact'

export interface WorkMeta {
  organizationId: string
  title: string
  preview: string
  type: WorkType
  createdAt: string
  updatedAt: string
  sessionId?: string
  sessionIds?: string[]
  agentProvider: AgentId
  cwd: string
  pinned?: boolean
  role?: ResourceRole
}

export interface WorkListingMeta extends WorkMeta {
  id: string
  ownerKey?: string
  share?: ShareSummary
}

export interface Work extends WorkMeta {
  id: string
  content: string
  contentVersion: number
  contentHash: string
  contentAuthor: Attribution | null
}

export type WorkRevisionReason = 'baseline' | 'checkpoint' | 'agent' | 'review' | 'restore'

export interface WorkRevisionSummary {
  workId: string
  revisionId: number
  reason: WorkRevisionReason
  sourceContentVersion: number | null
  author: Attribution | null
  contentHash: string
  capturedAt: string
}

export interface WorkRevision extends WorkRevisionSummary {
  content: string
}

export interface WorkExportRequest {
  workId: string
  path: string
}

export interface WorkExportResult {
  path: string
  bytes: number
}

export interface WorkReference {
  workId: string
  title: string
  type: WorkType
}

export interface SessionReference {
  sessionId: string
  provider: AgentId
  title: string
  cwd: string
  serverId?: string
}


export interface PlanMessageRef {
  kind: 'plan' | 'document';
  id?: string;
  title?: string;
  content?: string;
  timestamp?: number;
  updatedAt?: string;
  contentVersion?: number;
  workType?: WorkType;
  streaming?: boolean;
  comments?: PlanComment[];
  status?: 'pending' | 'accepted' | 'rejected';
  bookmarked?: boolean;
}

export interface Plan {
  id: string
  sessionId: string
  planToolUseId: string
  projectPath: string
  cwd: string
  timestamp: number
  content: string
  filePath?: string
  questionId?: string
  options?: PermissionOption[]
  title: string
  status: 'pending' | 'accepted' | 'rejected'
  comments: PlanComment[]
  bookmarked: boolean
  bookmarkedAt?: number
}

export interface PlanReference {
  planId: string
  sessionId: string
  planToolUseId: string
  title: string
  status: 'pending' | 'accepted' | 'rejected'
}

export function planKey(sessionId: string, planToolUseId: string): string {
  return `${sessionId}__${planToolUseId}`
}


export interface PlanAnnotations {
  version: 1
  sessionId: string
  projectPath: string
  cwd: string
  planToolUseId: string
  title: string
  status: 'pending' | 'accepted' | 'rejected'
  comments: PlanComment[]
  bookmarked: boolean
  bookmarkedAt?: number
  updatedAt: number
}

export interface AnnotationsChanged {
  kind: 'plan' | 'work'
  targetId: string
}

export interface WorkAnnotations {
  version: 1
  workId: string
  comments: PlanComment[]
  updatedAt: number
}

export interface WorkPrevious {
  content: string
  updatedAt: string
}

export interface PlanRevisionSummary {
  planToolUseId: string
  timestamp: number
  title: string
  excerpt: string
  status: 'pending' | 'accepted' | 'rejected'
  commentCount: number
  planFilePath?: string
}

export interface PlanDescriptor {
  serverId?: string
  provider?: AgentId
  planToolUseId: string
  sessionId: string
  projectPath: string
  cwd: string
  timestamp: number
  title: string
  excerpt: string
  status: 'pending' | 'accepted' | 'rejected'
  commentCount: number
  bookmarked: boolean
  bookmarkedAt?: number
  sessionAvailable?: boolean
  planFilePath?: string
  revisions: PlanRevisionSummary[]
}

export interface SessionIndexUpdatedEvent {
  provider: AgentId
  projectPaths: string[]
  sessionIds: string[]
}

export interface SessionTitleChangedEvent {
  sessionId: string
  title: string | null
  source: 'generated' | 'manual'
  generatedDescription?: string
}

export interface SessionGeneratedMetadata {
  title: string
  description: string
}

export interface RunResult {
  totalCostUsd: number
  durationMs: number
  numTurns: number
  sessionId: string
}


export type StatusCardStepStatus = 'pending' | 'active' | 'done' | 'skipped' | 'warning' | 'error'

export interface StatusCardStep {
  id: string
  label: string
  detail?: string
  status: StatusCardStepStatus
  percent?: number
  startedAt?: number
  endedAt?: number
  substeps?: StatusCardSubstep[]
}

export type StatusCardSubstep = Pick<StatusCardStep, 'id' | 'label' | 'detail' | 'status' | 'percent' | 'startedAt' | 'endedAt'>

export interface StatusCardState {
  id: string
  title: string
  icon?: 'git-branch' | 'server'
  status: 'active' | 'done' | 'error'
  syncFailureReason?: import('./rpc').SessionSyncFailure
  promptRefusalCode?: import('./session-repositories').SessionPromptRefusalCode
  steps: StatusCardStep[]
  recovery?: 'worktree' | 'connect-github' | 'sync'
  recoveryUrl?: string
  output?: string[]
  worktreeBaseBranch?: string
}


export type AgentConversationOrigin = 'created' | 'prompted'

export type AgentExchangeStatus = 'dispatched' | 'queued' | 'running' | 'awaiting_input' | 'rate_limited' | 'waiting_for_children' | 'answered' | 'done' | 'failed' | 'interrupted' | 'lost'

export interface AgentExchange {
  messageId: string
  index: number
  prompt: string
  delivery?: PromptDelivery
  dispatchedAt: number
  status: AgentExchangeStatus
  request?: ExchangeRequest
  questions?: QuestionRequest[]
  answers?: string[]
  rateLimitedUntil?: number
  reply?: string
  outputs?: SessionOutput[]
  issueId?: string
  durationMs?: number
  toolCallCount?: number
  settledAt?: number
}

export interface AgentConversationRef {
  sessionId: string
  starting?: boolean
  provider: AgentId
  title: string
  cwd: string
  serverId?: string
  model?: string
  reasoningEffort?: string
  origin: AgentConversationOrigin
  closedByAgent?: boolean
  exchanges: AgentExchange[]
}



export interface ExchangeProgress {
  state: 'queued' | 'running' | 'awaiting_input' | 'rate_limited' | 'waiting_for_children' | 'reply_queued' | 'settled'
  outcome?: ExchangeOutcome
  request?: ExchangeRequest
  questions?: QuestionRequest[]
  resetsAt?: number
  updateLine?: string
}

export type AgentConversationUpdate =
  | { phase: 'dispatched'; sessionId: string; messageId: string; origin: AgentConversationOrigin; prompt: string; delivery?: PromptDelivery; provider: AgentId; title: string; cwd: string; serverId?: string; model?: string; reasoningEffort?: string; dispatchedAt: number }
  | { phase: 'attached'; messageId: string; sessionId: string; cwd?: string }
  | { phase: 'accepted'; sessionId: string; messageId: string; state: 'queued' | 'running' | 'waiting_for_children' }
  | { phase: 'awaiting_input'; sessionId: string; messageId: string; request: ExchangeRequest; endedWait?: boolean }
  | { phase: 'answered'; sessionId: string; messageId: string; answerText: string }
  | { phase: 'questions'; sessionId: string; messageId: string; questions: QuestionRequest[] }
  | { phase: 'rate_limited'; sessionId: string; messageId: string; resetsAt?: number; limitType?: string; endedWait?: boolean }
  | { phase: 'settled'; sessionId: string; messageId: string; status: ExchangeOutcome; replyText: string; outputs?: SessionOutput[]; issueId?: string; durationMs?: number; toolCallCount?: number; settledAt: number; endedWait?: boolean }
  | { phase: 'stopped'; sessionId: string }


export interface ToolResultImage {
  assetId: string
  mimeType: string
  width?: number
  height?: number
}

export interface ToolResultAudio {
  assetId: string
  mimeType: string
}

export type NormalizedEvent =
  | { type: 'provider_startup'; startup: ProviderStartup }
  | { type: 'session_init'; sessionId: string; model: string; skills: string[]; handoffFrom?: SessionHandoffLineage; claudeAutoFallback?: { restriction: import('./claude-auto-mode').ClaudeAutoRestriction | null } }
  | { type: 'text_pending' }
  | { type: 'text_chunk'; text: string; messageId?: string; parentToolUseId?: string; streaming?: boolean }
  | { type: 'thinking'; state: 'start' | 'update' | 'stop'; thoughtId?: string; savedThoughtId?: string; parentToolUseId?: string; text?: string; delta?: boolean }
  | { type: 'tool_call'; toolName: string; toolId: string; index: number; toolInput?: string; content?: string; parentToolUseId?: string; isSubagent?: boolean; subagentType?: string; startedAtMs?: number }
  | { type: 'tool_call_update'; toolId: string; index?: number; toolInput?: string; content?: string; parentToolUseId?: string; toolImages?: ToolResultImage[]; toolAudio?: ToolResultAudio[]; toolLeftOut?: string[]; inputPartial?: true }
  | { type: 'tool_call_complete'; index: number; toolId: string; toolInput?: string; parentToolUseId?: string; completedAtMs?: number; outcome?: { status?: string; exitCode?: number; error?: string; declined?: boolean; durationMs?: number } }
  | { type: 'tool_result'; toolUseId: string; content: string; isError?: boolean; parentToolUseId?: string; isAsyncLaunch?: boolean; isSubagentReport?: boolean; toolImages?: ToolResultImage[]; toolAudio?: ToolResultAudio[]; toolLeftOut?: string[] }
  | { type: 'subagent_report'; toolUseId: string; text: string; isError?: boolean }
  | { type: 'subagent_running'; toolUseId: string }
  | { type: 'tool_progress'; toolUseId: string; progress: number; total?: number; message?: string }
  | { type: 'assistant_message'; text: string; messageId?: string; parentToolUseId?: string; isFinal?: boolean }
  | { type: 'task_complete'; result: string; costUsd: number; durationMs: number; numTurns: number; usage: UsageData; sessionId: string; forkPointId?: string; permissionDenials?: Array<{ toolName: string; toolUseId: string }> }
  | { type: 'turn_started'; turnId: string; startedAt: number }
  | { type: 'turn_settled'; turnId: string; outcome: 'completed' | 'failed' | 'interrupted' | 'dead'; settledAt: number }
  | { type: 'background_task_started'; taskId: string; toolUseId?: string; awaitable?: boolean; kind?: BackgroundTaskKind; description?: string; lineageTask?: { kind: 'subagent' | 'workflow'; title: string } }
  | { type: 'background_task_progress'; taskId: string; toolUseId?: string; description?: string; toolUses?: number; totalTokens?: number; durationMs?: number; lastToolName?: string; workflow?: import('./session-digest').DigestWorkflow }
  | { type: 'background_task_settled'; taskId: string; status: 'completed' | 'failed' | 'stopped' | 'killed'; toolUseId?: string }
  | { type: 'background_task_action'; taskId: string; needsUserAction: boolean }
  | { type: 'background_work'; running: boolean }
  | { type: 'error'; message: string; isError: boolean; sessionId?: string; kind?: 'auth' | 'structured_output' }
  | { type: 'session_dead'; exitCode: number | null; signal: string | null; stderrTail: string[] }
  | { type: 'rate_limit'; status: string; resetsAt: number | null; rateLimitType: string; isUsingOverage?: boolean; windowDurationMins?: number; info?: RateLimitInfo; deferCurrentRun?: boolean; turnAuthor?: User }
  | { type: 'usage_limits'; windows: UsageWindowUpdate[] }
  | { type: 'usage'; context?: ContextUsage; run?: UsageData; partialTurn?: PartialTurnUsage }
  | { type: 'model_rerouted'; fromModel: string; toModel: string; reason?: string }
  | { type: 'session_changed_files_updated'; paths: string[] }
  | { type: 'permission_request'; questionId: string; toolName: string; toolUseId?: string; toolDescription?: string; toolInput?: PermissionToolInput; options: PermissionOption[]; startedAtMs?: number; turnAuthor?: User; supportsFeedback?: true; subagent?: string }
  | { type: 'permission_resolved'; questionId: string; decision?: PermissionDecision; expired?: RequestExpiry }
  | { type: 'question_answered'; answer: QuestionAnswer; timestamp: number }
  | { type: 'question_request'; questionId: string; questions: QuestionItem[]; responseMode?: 'message'; kind?: 'standard' | 'mcp_form' | 'mcp_url' | 'secret' | 'host-link' | 'cloud-machine' | 'host-providers' | 'continue-host' | 'product-feedback'; hostLink?: AddMachineAsk; hostProviders?: HostProvidersAsk; cloudMachine?: CloudMachineAsk; continueHost?: import('./session-continuation').ContinueHostAsk; productFeedback?: import('./product-feedback').ProductFeedbackAsk; message?: string; url?: string; serverName?: string; canDecline?: boolean; canCancel?: boolean; turnAuthor?: User; agentAnswerableForm?: { requiredFields: string[] } }
  | { type: 'context_compaction'; state: 'start' | 'stop'; trigger?: 'manual' | 'auto'; startedAtMs?: number; completedAtMs?: number; durationMs?: number; preTokens?: number; postTokens?: number; failed?: boolean }
  | { type: 'pending_input_sync'; pendingInputEvents: NormalizedEvent[] }
  | { type: 'plan'; planContent: string; planFilePath: string; questionId: string; options: PermissionOption[]; planToolUseId?: string }
  | { type: 'progress'; todos: TodoItem[]; parentToolUseId?: string }
  | { type: 'session_workspace'; cwd: string; projectRoot: string | null }
  | { type: 'git_context'; cwd: string; gitContext: GitCheckout }
  | { type: 'session_folders'; folders: SessionFolder[] }
  | { type: 'session_project'; projectId: string; name: string }
  | { type: 'session_continuation'; continuation: import('./session-continuation').SessionContinuation | null }
  | { type: 'git_status'; cwd: string; state: GitState | null }
  | { type: 'user_message'; text: string; attachedFilePaths?: string[]; delivery?: PromptDelivery; clientPromptId?: string; imageAttachments?: Array<{ mimeType: string; dataUrl: string }>; imageAttachmentRefs?: PromptImageRef[]; via?: PromptVia; sender?: PromptSender; author?: User; suggestedBy?: User }
  | { type: 'prompt_queued'; text: string; queueId: string; clientPromptId?: string; enqueuedAt: number; reason?: QueuedPromptReason; releaseAt?: number; rateLimitType?: string; images?: Array<{ mimeType: string; dataUrl: string }>; imageRefs?: PromptImageRef[]; via?: PromptVia; sender?: PromptSender; author?: User; suggestedBy?: User }
  | { type: 'prompt_dequeued'; queueId: string }
  | { type: 'session_queue'; held: boolean; entries: QueuedPromptSnapshot[] }
  | { type: 'prompt_queue_updated'; queueId: string; text: string }
  | { type: 'rate_limit_resolved'; sessionId: string; action: RateLimitDecisionAction }
  | { type: 'activity'; activity: Activity }
  | { type: 'goal_updated'; goal: ThreadGoal }
  | { type: 'goal_cleared'; threadId: string }
  | { type: 'status_change'; status: SessionStatus; oldStatus: SessionStatus }
  | { type: 'plan_rejected'; planToolUseId: string }
  | { type: 'permission_mode_changed'; permissionMode: PermissionMode }
  | { type: 'work_created'; workId: string; title: string; docType: WorkType; content: string; organizationId?: string | null }
  | { type: 'work_updated'; toolId?: string; workId: string; title: string; docType: WorkType; content: string; updatedAt: string; contentVersion?: number; organizationId?: string | null; layout?: import('./artifact-page').ArtifactLayout }
  | { type: 'artifact_created'; toolId?: string; kind: 'html' | 'image'; html?: string; path?: string; workId?: string; title?: string; organizationId?: string | null; contentVersion?: number; layout?: import('./artifact-page').ArtifactLayout }
  | { type: 'automation_saved'; automationId: string; name: string; trigger: AutomationTrigger; enabled: boolean }
  | { type: 'task_created'; issueId: string; title: string; url: string | null }
  | { type: 'browser_snapshot_captured'; snapshot: BrowserSnapshotRef }
  | { type: 'browser_recording_captured'; recording: BrowserRecordingRef }
  | { type: 'agent_conversation_update'; update: AgentConversationUpdate }
  | { type: 'status_card'; card: StatusCardState }

type ToolCallEvent = Extract<NormalizedEvent, { type: 'tool_call' }>
type ToolCallUpdateEvent = Extract<NormalizedEvent, { type: 'tool_call_update' }>
type ToolResultEvent = Extract<NormalizedEvent, { type: 'tool_result' }>
type AssistantMessageEvent = Extract<NormalizedEvent, { type: 'assistant_message' }>

export type WireNormalizedEvent =
  | Exclude<NormalizedEvent, ToolCallEvent | ToolCallUpdateEvent | ToolResultEvent | AssistantMessageEvent>
  | (AssistantMessageEvent & { textStreamed?: true })
  | Omit<ToolCallEvent, 'content'>
  | Omit<ToolCallUpdateEvent, 'content'>
  | { type: 'tool_result'; toolUseId: string; parentToolUseId?: string; status: 'ok' | 'error'; errorHead?: string; contentBytes: number; toolImages?: ToolResultImage[]; toolAudio?: ToolResultAudio[]; toolLeftOut?: string[]; secretOutcomes?: SecretOutcomeRecord[] }


export type PromptDelivery = 'steer' | 'queue'

export type PromptSource = 'typed' | 'queued' | 'automation' | 'agent' | 'dispatch'

export type PromptVia = 'automation' | 'background-command' | 'session-report' | 'question-answer' | 'pull-request-watch' | 'mcp-task' | 'resource-watch'

export type PromptSender = Extract<Attribution, { kind: 'agent' | 'automation' | 'service' }>

export interface PromptDispatchResult {
  disposition: 'started' | 'steered' | 'queued' | 'duplicate'
  queueId?: string
}

export interface PromptOptions {
  linkedSender?: { hostId: string; sessionId: string }
  queueAttachments?: QueueAttachment[]
  queueAttachmentContext?: string
  queueComposer?: QueuedComposer
  prompt: string
  knownHead?: string | null
  sourceHostId?: string
  receivedTransferId?: string
  forkSourceSessionId?: string
  promptSource?: PromptSource
  clientPromptId?: string
  delivery?: PromptDelivery
  displayPrompt?: string
  imageAttachments?: Array<{ mimeType: string; dataUrl: string }>
  imageAttachmentRefs?: PromptImageRef[]
  fileAttachmentRefs?: PromptFileRef[]
  issueId?: string
  taskSnapshot?: IssueSnapshot
  goalObjective?: string
  systemPrompt?: string
  maxTurns?: number
  maxBudgetUsd?: number
  hookSettingsPath?: string
  via?: PromptVia
  sender?: PromptSender
  suggestedBy?: User
}


export interface SessionCtx {
  sessionId: string
  draftId?: string
  origin?: 'dispatch'
  provider: AgentId | null
  agentSessionId: string | null
  handoffFrom?: SessionHandoffLineage
  status: SessionStatus
  workingDirectory: string
  projectPath: string
  projectId: string | null
  noProject?: true
  preferredModel: string | null
  reasoningEffort: ReasoningEffort
  contextWindow: number | null
  fastMode: boolean
  permissionMode: PermissionMode
  gitContext: GitCheckout | null
  worktreeBaseBranch: string | null
  worktreeRepositories: string[] | null
  repository?: DispatchRepository
  projectMemberFolders?: DispatchMemberFolder[]
  readOnlyReason: string | null
  title?: string | null
  forked?: boolean
  forkExcludeLatestTurn?: boolean
  prReview?: PrReviewContext | null
  organizationId?: string
}

export type AppFontFamily = 'inter' | 'dm-sans' | 'system' | 'geist' | 'lora' | 'sf-pro-text' | 'sf-mono'
export type AppCodeFontFamily = 'sf-mono' | 'geist-mono' | 'fira-code' | 'cascadia-code' | 'jetbrains-mono' | 'system-mono'

export interface StatusBarCtx {
  workingDirectory: string
  activeAgent: AgentId
  permissionMode: PermissionMode
  model: string
  reasoningEffort: ReasoningEffort
  defaultReasoningEffort: ReasoningEffort
  reasoningLevels: ReasoningEffort[]
  supportsFastMode: boolean
  fastMode: boolean
  contextWindows: number[]
}

export interface IpcContext {
  session: SessionCtx
  statusBar: StatusBarCtx
}

export function projectScopeOf(source: Pick<SessionCtx, 'projectPath' | 'workingDirectory'>): string {
  return source.projectPath || source.workingDirectory
}

export interface SessionRunInput {
  provider: AgentId
  agentSessionId: string | null
  forked: boolean
  forkExcludeLatestTurn?: boolean
  forkPointId?: string
  workingDirectory: string
  projectPath: string
  projectId?: string | null
  noProject?: boolean
  gitContext: GitCheckout | null
  worktreeBaseBranch: string | null
  worktreeSiblingBaseBranch?: string | null
  worktreeRepositories?: string[] | null
  contextWindow: number | null
  model: string
  preferredModel: string | null
  reasoningEffort: ReasoningEffort
  fastMode: boolean
  permissionMode: PermissionMode
  rateLimitBehavior: 'ask' | 'queue' | 'continue' | 'stop'
  extraInstructions: string
  modelInstructions?: string
  handoff?: {
    fromProvider: AgentId
    fromSessionId: string
    seedSystemAppend: string
  }
  executionPreferences?: ExecutionPreferences
}


export interface BackendSession {
  sessionId: string
  agentSessionId: string | null
  backendId: AgentId
  handoffFrom?: SessionHandoffLineage
  status: SessionStatus
  hasPendingInput?: boolean
  pendingInputEvents: NormalizedEvent[]
  runInput?: SessionRunInput
  gitContext?: GitCheckout
  lastActivityAt: number
  promptCount: number
}

export interface RuntimeSessionInfo {
  modelConfig: ModelConfig | null
  permissionMode: PermissionMode | null
  status: SessionStatus
  queuedPrompts: QueuedPromptSnapshot[]
  rateLimitInfo: RateLimitInfo | null
  handoffFrom?: SessionHandoffLineage
  backgroundTaskIds?: string[]
  backgroundTasks?: BackgroundTask[]
  backgroundWorkRunning?: boolean
}

export type BackgroundTaskKind = 'command' | 'monitor' | 'subagent' | 'workflow' | 'schedule'

export interface BackgroundTask {
  taskId: string
  needsUserAction?: boolean
  kind: BackgroundTaskKind
  description?: string
}

export interface WatchSessionInput {
  sessionId: string
  attachRuntime?: boolean
  afterEvent?: string
}

export interface WatchSessionResult {
  view?: SessionView
  resumed?: boolean
  execution?: SessionExecution
  runtime?: RuntimeSessionInfo | null
  pendingQuestions?: QuestionRequest[]
  sessionFolders?: SessionFolder[]
  workspace?: { cwd: string; projectRoot: string | null }
  project?: { projectId: string; name: string }
  continuation?: import('./session-continuation').SessionContinuation
  runningTurnStartedAt?: number
}

export interface SessionProviderSwitchResult {
  fromProvider: AgentId
  fromSessionId: string
  restoredSessionId?: string
  handoffFrom?: SessionHandoffLineage
}

export interface AcceptPlanRequest {
  planId: string
  provider?: AgentId
  startNewSession: boolean
}

export interface AcceptPlanResult {
  handoff?: SessionProviderSwitchResult
}

export type QueuedPromptReason = 'busy' | 'rate_limit'

export interface QueuedPromptSnapshot extends QueueEntryDetails {
  queueId: string
  clientPromptId?: string
  text: string
  enqueuedAt: number
  reason: QueuedPromptReason
  releaseAt?: number
  rateLimitType?: string
  images?: Array<{ mimeType: string; dataUrl: string }>
  imageRefs?: PromptImageRef[]
  author?: User
  sender?: PromptSender
  suggestedBy?: User
}

export type OutboundPromptState = 'steering' | 'queueing' | 'queued' | 'failed'

export interface OutboundPrompt extends Omit<QueueEntryDetails, 'attachments'> {
  queueAttachments?: QueueAttachment[]
  clientPromptId: string
  queueId?: string
  text: string
  state: OutboundPromptState
  enqueuedAt: number
  reason?: QueuedPromptReason
  releaseAt?: number
  rateLimitType?: string
  images?: Array<{ mimeType: string; dataUrl: string }>
  attachments?: Message['attachments']
  planRefs?: PlanReference[]
  workRefs?: WorkReference[]
  sessionRefs?: SessionReference[]
  error?: string
  author?: User
  sender?: PromptSender
  suggestedBy?: User
}

export interface RateLimitInfo {
  resetsAt: number | null
  rateLimitType: string
  prompt: string
  queuedPrompt: string
  turnAuthor?: User
}

export const FIVE_HOUR_WINDOW_MINS = 300
export const WEEKLY_WINDOW_MINS = 10_080

export interface UsageWindowUpdate {
  windowDurationMins: number
  usedPercent: number | null
  resetsAt: number | null
}

export interface UsageWindow {
  usedPercent: number
  resetsAt: number | null
  resetsLabel: string | null
}

export interface AgentUsageModelGroup {
  id: string
  label: string
  fiveHour: UsageWindow | null
  weekly: UsageWindow | null
}

export interface UsageLimitsReadOptions {
  force?: boolean
}

export interface AgentUsageLimits {
  provider: AgentId
  instanceId?: string
  instanceLabel?: string
  accountEmail?: string | null
  workspaceKey?: string
  blockedBy?: 'workspace_credits' | 'workspace_limit' | 'spend_limit' | 'rate_limit'
  spendLimit?: UsageWindow | null
  fiveHour: UsageWindow | null
  weekly: UsageWindow | null
  modelGroups?: AgentUsageModelGroup[]
  monthly?: UsageWindow | null
  fableWeekly?: UsageWindow | null
  planType: string | null
  usageMode?: 'subscription' | 'api' | 'signed_out'
  unavailableReason?: AgentUsageUnavailableReason
  fetchedAt: number
  stale: boolean
  reading?: boolean
}

export type AgentUsageUnavailableReason = 'update_cli' | 'separate_user' | 'sign_in_again'

export type RateLimitDecisionAction = 'send_now' | 'stop' | 'wait'

export type PermissionDecision = 'approved' | 'approved_for_session' | 'approved_for_project' | 'denied'

export type ThreadGoalStatus = 'active' | 'paused' | 'complete' | 'blocked' | 'budgetLimited' | 'usageLimited'

export interface ThreadGoal {
  threadId: string
  objective: string
  status: ThreadGoalStatus
  tokenBudget?: number
  tokensUsed?: number
  timeUsedSeconds?: number
  createdAt?: number
  updatedAt?: number
}

export interface ThreadGoalSetRequest {
  threadId: string
  objective?: string
  status?: ThreadGoalStatus
  tokenBudget?: number
}

export interface EnrichedError {
  message: string
  stderrTail: string[]
  stdoutTail?: string[]
  exitCode: number | null
  elapsedMs: number
  toolCallCount: number
  sawPermissionRequest?: boolean
  permissionDenials?: Array<{ tool_name: string; tool_use_id: string }>
  kind?: 'auth'
}


export interface SessionMeta {
  provider: AgentId
  sessionId: string
  execution?: SessionExecution
  head?: string | null
  syncedTurn?: number
  pushRefused?: boolean
  lastRunHostId?: string | null
  runningHostId?: string | null
  slug: string | null
  firstMessage: string | null
  customTitle?: string | null
  lastTimestamp: string
  size: number
  cwd: string
  projectPath: string
  serverId?: string
  isWorktree?: boolean
  status?: SessionStatus
  currentTurnStartedAt?: number
  model?: string
  reasoningEffort?: ReasoningEffort
  projectRoot?: string
  branch?: string
  delegation?: SessionDelegation
  startedBy?: SessionStarter
  organizationId?: string
  publication?: RecordPublication
  archived?: boolean
  shared?: boolean
  place?: SessionPlace
  projectId?: string
}

export interface SessionDelegation {
  parentSessionId: string
  rootSessionId: string
  messageId: string
  depth: number
  createdAt: number
}


export type SessionRecordStatus = 'idle' | 'running' | 'interrupted'



export type RecordPublication = 'local' | 'published'

export interface SessionRecord {
  sessionId: string
  execution?: SessionExecution
  organizationId: string
  publication: RecordPublication
  ownerKey: string
  provider: AgentId
  earlierProviders?: AgentId[]
  projectPath: string
  projectRemote: string | null
  runnerHostId: string | null
  head?: string | null
  syncedTurn?: number
  lastRunHostId?: string | null
  runningHostId?: string | null
  title: string | null
  customTitle: string | null
  status: SessionRecordStatus
  model: string | null
  reasoningEffort: ReasoningEffort | null
  parentSessionId: string | null
  rootSessionId: string | null
  createdAt: number
  lastActivityAt: number
  size: number
  cwd: string | null
  slug: string | null
  isWorktree: boolean
  branch: string | null
  projectRoot: string | null
  delegation: SessionRecordDelegation | null
  place: SessionPlace | null
  startedBy: SessionStarter | null
  projectId: string | null
  attachedFolders: SessionAttachedFolder[]
  state?: SessionState | null
  view?: SessionView | null
  listed?: boolean
  pullRequests?: SessionPullRequestLink[]
  dismissedPullRequests?: SessionPullRequestIdentity[]
  issues?: SessionIssueLink[]
  hasPendingQuestion?: true
  role?: ResourceRole
  sharedBy?: string
  grantedAt?: number
}

export type SessionRecordDelegation = Omit<SessionDelegation, 'parentSessionId' | 'rootSessionId'>

export interface SessionRecordUpsert extends Partial<Omit<SessionRecord, 'sessionId' | 'provider' | 'earlierProviders' | 'projectPath' | 'lastActivityAt' | 'organizationId' | 'publication' | 'ownerKey' | 'state' | 'view' | 'listed' | 'pullRequests' | 'dismissedPullRequests' | 'issues' | 'role' | 'sharedBy' | 'grantedAt'>> {
  sessionId: string
  provider: AgentId
  projectPath: string
  lastActivityAt: number
  admissionId?: string
  privateToOwner?: boolean
}

export interface SessionRecordListFilter {
  cursor?: string
  knownRevision?: string
  provider?: AgentId
  projectPath?: string
  includeWorktrees?: boolean
  repositoryKey?: string
  chats?: boolean
  scope?: 'list' | 'all'
  parentSessionId?: string
  sessionIds?: string[]
  settledAfter?: number
  limit?: number
}

export interface SessionRecordList {
  revision?: string
  unchanged?: true
  records: SessionRecord[]
  indexing: boolean
}

export interface SessionRecordSearchQuery {
  query: string
  projectRoot?: string
  repositoryKey?: string
  provider?: AgentId
  chats?: boolean
  namesOnly?: boolean
  activeSince?: number
  limit?: number
  cursor?: string
}

export interface SessionRecordSearchResult extends SessionSearchHit {
  record: SessionRecord
  additionalMatches: SessionSearchHit[]
}

export interface SessionRecordSearch {
  results: SessionRecordSearchResult[]
  total: number
  nextCursor: string | null
  indexing: boolean
}

export interface SessionSearchResult extends SessionSearchHit {
  session: SessionMeta
  additionalMatches?: SessionSearchHit[]
}

export interface SessionSearchHit {
  reason?: SessionSearchReason
  target?: SessionSearchTarget
  snippet: string
  ts: number
  messageId: number
  rank: number
}

export interface RecentProject {
  path: string
  folderName: string
  lastOpened: string
}

export interface FolderEntry {
  key: string
  path: string
  folderName: string
  addedAt: string
  lastUsedAt: string
  repositoryKey: string | null
}

export interface ProjectIdentity {
  path: string
  folderName: string
  repoKey: string
}

export interface DispatchHistoryRoot {
  path: string
  repoKey: string
}


export interface AgentMetadata {
  instancePreferences?: import('./provider-instances').ProviderInstancePreferences
  modelProfiles?: Record<string, ModelProfile>
  modelsOffered?: boolean
  modelsRefreshError?: string
  runtimeRefusal?: string
  id: AgentId
  label: string
  models: Array<{ id: string; label: string }>
  defaultModel: string
  available?: boolean
  unavailableReason?: string
  needsConnection?: boolean
  binaryPath?: string
  capabilities?: {
    planMode?: boolean
    permissions?: boolean
    terminalResume?: boolean
    audioInput?: true | string[]
    transport?: string
    managedPermissionModes?: PermissionMode[]
  }
}

export interface AgentTarget {
  modelsRefreshError?: string
  provider: AgentId
  label: string
  available: boolean
  unavailableReason?: string
  defaultModel: string
  models: Array<{
    id: string
    label: string
    reasoningLevels: ReasoningEffort[]
    defaultReasoningEffort: ReasoningEffort
    defaultContextWindow: number | null
  }>
}

export interface StartInfo {
  version: string
  auth?: { email?: string; subscriptionType?: string; authMethod?: string }
  mcpServers?: string[]
  projectPath: string
  homePath: string
  agents: AgentMetadata[]
}

export interface TextGenerationModelSelection {
  provider: AgentId
  model: string
}

export interface OtelSettings {
  enabled: boolean
  endpoint: string
  headers: string
  exportMetrics: boolean
  exportTraces: boolean
}

export interface OtelActiveSignals {
  metrics: boolean
  traces: boolean
}

export interface OtelSettingsSnapshot {
  settings: OtelSettings
  managedByEnvironment: boolean
  active: OtelActiveSignals
}

export interface TextGenerationSettings {
  textGenerationModel: TextGenerationModelSelection
  sourceControlWriterModel: TextGenerationModelSelection | null
  sourceControlWriting: SourceControlWritingPreferences
}

export interface TextGenerationSettingsSnapshot extends TextGenerationSettings {
  effectiveTextGenerationModel: TextGenerationModelSelection
  effectiveSourceControlWriterModel: TextGenerationModelSelection
  agents: AgentMetadata[]
}

export type SourceControlWritingMode =
  | 'repo_conventions'
  | 'conventional_commits'
  | 'custom'

export interface SourceControlWritingPreferences {
  mode: SourceControlWritingMode
  customInstructions: string
  followPullRequestTemplate: boolean
}

export const DEFAULT_SOURCE_CONTROL_WRITING: SourceControlWritingPreferences = {
  mode: 'repo_conventions',
  customInstructions: '',
  followPullRequestTemplate: true,
}

export interface ProjectConfig {
  version: 1
  serverUrls?: string[]
  taskDoneOnMerge?: boolean
  worktreeBranchNaming?: WorktreeBranchNaming
  codebaseNaming?: ProjectNaming
  deviceRuns?: DeviceRunProfile[]
  ignoreRepositories?: string[]
  worktreeLayout?: { create: string; remove?: string }
}


export const EDITOR_IDS = [
  'vscode',
  'cursor',
  'zed',
  'sublime',
  'intellij',
  'pycharm',
  'webstorm',
  'goland',
  'datagrip',
  'dataspell',
  'phpstorm',
  'rubymine',
  'vim',
  'nvim',
  'helix',
  'emacs',
] as const
export type EditorId = (typeof EDITOR_IDS)[number]

export const TERMINAL_APP_IDS = [
  'default-terminal',
  'ghostty',
  'iterm2',
  'wezterm',
  'kitty',
  'alacritty',
] as const
export type TerminalAppId = (typeof TERMINAL_APP_IDS)[number]

export interface DetectedEditor {
  id: EditorId
  name: string
  isTerminal: boolean
  binPath: string | null
}

export interface DetectedTerminal {
  id: TerminalAppId
  name: string
}

export interface ResolvedTerminal {
  id: TerminalAppId | null
  name: string
  source: 'attached' | 'fallback'
}

export interface TerminalLaunchRequest {
  command: string
  sessionId?: string
  fallbackTerminalId: TerminalAppId
  cwd?: string
}

export interface RemoteSshFallback {
  host: string
  user?: string
  port?: number
}

export type WorkspaceTargetLocation =
  | { kind: 'local' }
  | { kind: 'remote'; hostId: string; os?: HostOperatingSystem; fallbackSshTarget?: RemoteSshFallback }

export type WorkspaceTargetAction =
  | { kind: 'terminal'; cwd: string; sessionId?: string }
  | { kind: 'agent-session'; cwd: string; agentId: AgentId; agentSessionId: string | null; sessionId?: string }
  | { kind: 'editor'; editorId: EditorId; filePaths: string[]; cwd?: string }

export interface OpenWorkspaceTargetRequest {
  location: WorkspaceTargetLocation
  action: WorkspaceTargetAction
  fallbackTerminalId?: TerminalAppId | null
}

export interface FilePreviewRequest {
  path: string
  cwd?: string
  textPage?: { index: number; revision?: string; line?: number }
}

export interface FilePreviewPage {
  targetLine?: number
  index: number
  count: number
  revision: string
}

export interface ProjectFilesRequest {
  cwd?: string
  includeEmptyDirectories?: boolean
  includeLinkedDirectories?: boolean
}

export type ProjectFilesResult =
  | {
      ok: true
      root: string
      files: string[]
      emptyDirectories?: string[]
      linkedDirectories?: string[]
      truncated: boolean
      source: 'index'
    }
  | {
      ok: false
      root?: string
      error: string
    }

export interface ProjectContentSearchRequest {
  query: string
  roots?: string[]
  caseSensitive: boolean
  wholeWord: boolean
  useRegex: boolean
}

export interface ProjectContentMatchRange {
  start: number
  end: number
}

export interface ProjectContentMatch {
  path: string
  root?: string
  lineNumber: number
  lineContent: string
  matchRanges: ProjectContentMatchRange[]
}

export type ProjectContentSearchResult =
  | {
      ok: true
      matches: ProjectContentMatch[]
      truncated: boolean
      regexError?: string
    }
  | {
      ok: false
      error: string
    }

export interface WriteFileRequest {
  path: string
  contents: string
  encoding?: 'utf8' | 'base64'
  cwd?: string
  expectedContents?: string
  destination?: 'project' | 'host'
}

export type WriteFileResult =
  | {
      ok: true
      path: string
      displayPath: string
      size: number
    }
  | {
      ok: false
      path: string
      error: string
      conflict?: boolean
    }

export type ProjectFileMutation =
  | { op: 'createFile'; path: string }
  | { op: 'createFolder'; path: string }
  | { op: 'rename'; path: string; toPath: string }
  | { op: 'delete'; path: string }

export interface ProjectFileMutationRequest {
  cwd?: string
  mutation: ProjectFileMutation
}

export type ProjectFileMutationResult =
  | {
      ok: true
      path: string
    }
  | {
      ok: false
      error: string
    }



export interface AppShortcutCombo {
  code: string
  alt?: boolean
  shift?: boolean
  meta?: boolean
  ctrl?: boolean
  mod?: boolean
}

export interface AppGlobalShortcuts {
  toggle: AppShortcutCombo
}

export interface SetAppGlobalShortcutsResult {
  failed: string[]
}

export interface FileMatch {
  path: string
  display: string
  label?: string
  isDir: boolean
}

export interface DirectoryEntry {
  name: string
  isDir: boolean
  path: string
  isRepo?: boolean
  branch?: string
  isProject?: boolean
}

export interface DirectoryListResult {
  entries: DirectoryEntry[]
  parentPath: string | null
  currentPath: string
  error: string | null
}

export interface CreateDirectoryResult {
  path: string
  error: string | null
}

export type HostPathMutation =
  | { op: 'rename'; path: string; toPath: string }
  | { op: 'trash'; path: string }
  | { op: 'delete'; path: string }

export type HostPathMutationResult =
  | { ok: true;  path: string }
  | { ok: false; error: string;  trashUnavailable?: boolean }

export type FilePreviewResult =
  | {
      ok: true
      kind: 'text'
      path: string
      displayPath: string
      contents: string
      size: number
      isReadOnly: boolean
      truncated?: boolean
      page?: FilePreviewPage
      mimeType?: string
    }
  | {
      ok: true
      kind: 'media'
      path: string
      displayPath: string
      size: number
      media: MediaType
    }
  | {
      ok: true
      kind: 'binary'
      path: string
      displayPath: string
      size: number
    }
  | {
      ok: false
      path: string
      error: string
      isDirectory: boolean
    }


export interface PluginCommand {
  name: string
  description: string
  argumentHint?: string
  kind?: 'command' | 'skill'
  path?: string
}

export interface AgentSlashCommand {
  name: string
  description: string
  argumentHint?: string
  aliases?: string[]
}

export interface PluginCommandsResult {
  global: PluginCommand[]
  project: PluginCommand[]
  builtin?: AgentSlashCommand[]
}


export type SkillState = 'pending' | 'downloading' | 'validating' | 'installed' | 'failed' | 'skipped'

export interface SkillStatus {
  name: string
  state: SkillState
  error?: string
  reason?: 'up-to-date' | 'user-managed'
}


export interface RemoteSkill {
  id: string
  name: string
  repo: string
  installs?: string
  url: string
  description?: string
}

export interface SkillInstallResult {
  ok: boolean
  agents: AgentId[]
  error?: string
}


export const SOLUS_WORKTREE_DIR = '.git/solus/worktrees'
export const SOLUS_WORKTREE_PATH_MARKER = `/${SOLUS_WORKTREE_DIR}/`

export function encodePathAsFolder(cwd: string): string {
  return cwd.replace(/[^a-zA-Z0-9]/g, '-')
}

export function isSolusWorktreePath(path: string): boolean {
  return hostPathKey(path).includes(SOLUS_WORKTREE_PATH_MARKER) || isTaskFolderPath(path)
}

export function worktreeProjectRoot(path: string): string {
  const idx = hostPathKey(path).indexOf(SOLUS_WORKTREE_PATH_MARKER)
  return idx === -1 ? path : path.slice(0, idx)
}

export function sessionProjectRoot(session: { cwd: string; projectRoot?: string | null }): string {
  return (isTaskFolderPath(session.cwd) && session.projectRoot) || worktreeProjectRoot(session.cwd)
}

export const SOLUS_WORKTREE_ENCODED_MARKER = encodePathAsFolder(SOLUS_WORKTREE_PATH_MARKER)

const TASK_FOLDER_ENCODED_MARKER = encodePathAsFolder(`/${TASK_FOLDER_ROOT_NAME}/`)

export function isEncodedSolusWorktreeFolder(encodedPath: string): boolean {
  return encodedPath.includes(SOLUS_WORKTREE_ENCODED_MARKER) || encodedPath.includes(TASK_FOLDER_ENCODED_MARKER)
}

interface GitCheckoutIdentity {
  branch: string | null
  detachedHeadSha?: string
  targetBranch: string
}

export type GitCheckout = GitCheckoutIdentity & (
  | { worktreePath: string; repoRoot: string }
  | { worktreePath?: undefined; repoRoot?: string }
)

export function gitCheckoutFromState(
  status: GitIdentity | null | undefined,
  worktreePath?: string,
  projectRoot?: string,
): GitCheckout | null {
  if (!status) return null
  const checkoutIdentity: GitCheckoutIdentity = {
    branch: status.branch,
    targetBranch: status.targetBranch,
  }
  if (status.branch === null && status.headSha) checkoutIdentity.detachedHeadSha = status.headSha
  return worktreePath
    ? {
        ...checkoutIdentity,
        repoRoot: projectRoot ?? (isTaskFolderPath(worktreePath) ? status.repoRoot : worktreeProjectRoot(worktreePath)),
        worktreePath,
      }
    : { ...checkoutIdentity, repoRoot: status.repoRoot }
}

export function sameGitCheckout(
  a: GitCheckout | null | undefined,
  b: GitCheckout | null | undefined,
): boolean {
  if (!a || !b) return !a && !b
  return a.branch === b.branch
    && a.detachedHeadSha === b.detachedHeadSha
    && a.targetBranch === b.targetBranch
    && a.worktreePath === b.worktreePath
    && a.repoRoot === b.repoRoot
}

export interface GitCheckoutBranchResult {
  success: boolean
  gitContext?: GitCheckout
  workingDirectory?: string
  error?: string
}





export type AutomationRunStatus = 'skipped' | 'running' | 'succeeded' | 'failed' | 'cancelled'

export type AutomationTrigger =
  | { type: 'manual' }
  | { type: 'once'; runAt: string }
  | { type: 'interval'; everyMinutes: number; endsAt?: string }
  | { type: 'cron'; expr: string; timezone?: string; endsAt?: string }

export type AutomationTriggerType = AutomationTrigger['type']

export interface AutomationAction {
  targetSessionId?: string | null
  delivery?: PromptDelivery
  gateScript?: string | null
  gateTimeoutSeconds?: number
  prompt: string
  agentProvider: AgentId
  modelId: string | null
  reasoningEffort: ReasoningEffort
  fastMode?: boolean
  cwd: string
  useWorktree?: boolean
  planRefs?: AutomationPlanRef[]
  workRefs?: WorkReference[]
}

export interface AutomationPlanRef {
  planId: string
  title: string
  filePath?: string
  content?: string
}

export interface Automation {
  archivedAt?: string
  archiveRequested?: boolean
  id: string
  name: string
  enabled: boolean
  organizationId?: string
  favorite?: boolean
  action: AutomationAction
  trigger: AutomationTrigger
  nextRunAt?: string
  createdAt: string
  updatedAt: string
  createdBy: Attribution
  executionPreferences?: ExecutionPreferenceSnapshot
  lastRunId?: string
  lastRunStatus?: AutomationRunStatus
  lastRunQueued?: boolean
  lastRunError?: string
  lastRunSummary?: string
  lastRunAt?: string
  role?: ResourceRole
}

export interface AutomationRun {
  id: string
  automationId: string
  startedAt: string
  finishedAt?: string
  status: AutomationRunStatus
  queued?: boolean
  targetSessionId?: string
  targetProvider?: AgentId
  targetCwd?: string
  output?: string
  sessionId?: string | null
  branch?: string
  worktreePath?: string
  error?: string
}

export type AutomationRunPoint = Pick<AutomationRun, 'id' | 'automationId' | 'startedAt' | 'finishedAt' | 'status' | 'queued'>

export interface AutomationsManifest {
  version: 1
  automations: Record<string, Automation>
}

export type AutomationsChangedEvent =
  | { kind: 'saved'; automation: Automation }
  | { kind: 'deleted'; automationId: string }
  | { kind: 'run-started'; automation: Automation; run: AutomationRun }
  | { kind: 'run-updated'; automation: Automation; run: AutomationRun }
  | { kind: 'run-finished'; automation: Automation; run: AutomationRun }




export type ProviderId = 'github'

export interface AuthStatus {
  connected: boolean
  login?: string
  scopes?: string[]
}

export interface DeviceCodePrompt {
  userCode: string
  verificationUri: string
  expiresIn: number
}

export * from './git-types'
