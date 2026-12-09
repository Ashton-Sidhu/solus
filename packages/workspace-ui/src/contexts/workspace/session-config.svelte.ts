import { withProviderDefault } from '@solus/contracts/provider-model-settings'
import type { AgentMetadata, ModelProfile, AgentId, GitCheckout, IpcContext, ModelConfig, PermissionMode, ReasoningEffort, RunConfig, RunLocation, Session, SessionMeta, SessionProviderSwitchResult, WorktreeEntry } from '@solus/contracts/types'
import type { Via } from '@solus/contracts/analytics-events'
import { MODEL_PROFILES, gitCheckoutFromState, isSolusWorktreePath, worktreeProjectRoot } from '@solus/contracts/types'
import type { ModelOptions } from '@solus/contracts/settings'
import { restoredModelConfig } from './model-options'
import { track } from '../../lib/analytics'
import { TAB_GROUP_MODES, type SettingsContext, type TabGroupMode } from '../app/settings.context.svelte'
import type { GitRefreshResult } from '../git/session-environment.store.svelte'
import type { StatusBarContext } from '../app/status-bar.context.svelte'
import type { TabRegistry } from './tab-registry.svelte'
import type { SessionDraft } from './session-draft.svelte'
import { toasts } from '../../lib/toasts'
import type { HostApi } from '@solus/client-core/host-api'
import { checkoutGit, checkoutPlace, chooseStart, isDispatch, openFolder, pendingClone, startsWorktree, checkoutHost, checkoutRoot } from './run-location'

interface RunOwner {
  id: string
  run: RunConfig
  session?: Session
  apply(next: RunLocation): void
  leaveTask(): void
}

function nextModelConfig(
  current: ModelConfig,
  patch: Partial<ModelConfig>,
  provider: AgentId,
  remembered?: ModelOptions,
  profile?: ModelProfile,
): ModelConfig {
  if ('modelId' in patch && patch.modelId !== current.modelId) {
    const defaults = restoredModelConfig(provider, patch.modelId ?? null, remembered, profile)
    return {
      ...defaults,
      reasoningEffort: patch.reasoningEffort ?? defaults.reasoningEffort,
      contextWindow: patch.contextWindow !== undefined ? patch.contextWindow : defaults.contextWindow,
      fastMode: !!(profile ?? MODEL_PROFILES[provider]?.[defaults.modelId ?? ''])?.supportsFastMode
        && (patch.fastMode ?? defaults.fastMode),
    }
  }
  return {
    modelId: current.modelId,
    reasoningEffort: patch.reasoningEffort ?? current.reasoningEffort,
    contextWindow: patch.contextWindow !== undefined ? patch.contextWindow : current.contextWindow,
    fastMode: patch.fastMode ?? current.fastMode,
  }
}

export type SessionThread = Pick<SessionMeta, 'provider' | 'model' | 'reasoningEffort'>

export interface SessionConfigControllerDeps {
  settings: SettingsContext
  providerMetadataFor?(provider: AgentId, run?: RunConfig): AgentMetadata | undefined
  modelProfileFor?(provider: AgentId, modelId: string | null, run?: RunConfig): ModelProfile | undefined
  registry: TabRegistry
  statusBar: StatusBarContext
  setPluginCommands(commands: Session['pluginCommands']): void
  openSessionDraft(cwd?: string, freshTask?: boolean, gitContext?: GitCheckout | null): void
  draftFor(sourceId: string): SessionDraft | undefined
  defaultRunConfig(): RunConfig
  ctx(tabId?: string): IpcContext
  ctxForDirectory(dir: string): IpcContext
  apiFor(tabId?: string): HostApi
  apiForRun(run: RunConfig | undefined): HostApi
  refreshPluginCommands(dir: string | null, tabId?: string): void
  refreshGitRefs(run: RunConfig | undefined, projectRoot: string, ctx: IpcContext): void
  refreshGitState(opts: { sourceId?: string; cwd?: string; worktreeRequested?: boolean; force?: boolean }): Promise<GitRefreshResult>
  selectTab?(tabId: string): void
}

export class SessionConfigController {
  globalDefaults: {
    permissionMode: PermissionMode
    modelConfig: ModelConfig
  }
  tabGroupMode = $state<TabGroupMode>('flat')
  private switchingBranch = false
  private sessionStartTargetResolutions = new Map<string, Promise<void>>()

  constructor(private deps: SessionConfigControllerDeps) {
    const defaults = $state({
      get permissionMode(): PermissionMode {
        return deps.settings.defaultPermissionMode ?? 'full-access'
      },
      set permissionMode(mode: PermissionMode) {
        deps.settings.setPersonal('defaultPermissionMode', mode)
      },
      modelConfig: { modelId: null, reasoningEffort: 'high', contextWindow: null, fastMode: false } as ModelConfig,
    })
    this.globalDefaults = defaults
    this.globalDefaults.modelConfig = this.defaultModelConfigFor(deps.settings.activeAgent)
    this.tabGroupMode = deps.settings.tabGroupMode
    deps.settings.personal.onChange((change) => {
      const changed = [...Object.keys(change.set), ...change.reset]
      if (changed.includes('activeAgent') || changed.includes('defaultModels')) {
        this.globalDefaults.modelConfig = this.defaultModelConfigFor(deps.settings.activeAgent)
      }
    })
  }

  private ownerFor(sourceId?: string): RunOwner | null {
    if (sourceId) {
      const session = this.deps.registry.sessionFor(sourceId)
      if (session) return {
        id: sourceId,
        run: session.run,
        session,
        apply: (next) => { session.run.location = next },
        leaveTask: () => { session.task = { kind: 'none' } },
      }
      const draft = this.deps.draftFor(sourceId)
      if (draft) return {
        id: sourceId,
        run: draft.run,
        apply: (next) => draft.moveTo(next),
        leaveTask: () => { draft.task = { kind: 'none' } },
      }
      return null
    }
    const session = this.deps.registry.activeSession
    if (!session || session.agentSessionId) return null
    return {
      id: this.deps.registry.activeTabId,
      run: session.run,
      session,
      apply: (next) => { session.run.location = next },
      leaveTask: () => { session.task = { kind: 'none' } },
    }
  }

  toggleTabGroupMode(): void {
    const i = TAB_GROUP_MODES.indexOf(this.tabGroupMode)
    const tabGroupMode = TAB_GROUP_MODES[(i + 1) % TAB_GROUP_MODES.length]
    this.tabGroupMode = tabGroupMode
    this.deps.settings.setPersonal('tabGroupMode', tabGroupMode)
  }

  updateModelConfig(patch: Partial<ModelConfig>, tabId?: string): void {
    const session = tabId ? this.deps.registry.sessionFor(tabId) : this.deps.registry.activeSession
    const draft = session || !tabId ? undefined : this.deps.draftFor(tabId)
    const current = session?.run.modelConfig ?? draft?.run.modelConfig ?? this.globalDefaults.modelConfig
    const provider = session?.run.provider ?? draft?.run.provider ?? this.deps.settings.activeAgent
    const next = this.configureModel(current, patch, provider, session?.run ?? draft?.run)

    if (draft) draft.run.modelConfig = next
    else Object.assign(current, next)
  }

  configureModel(current: ModelConfig, patch: Partial<ModelConfig>, provider: AgentId, run?: RunConfig): ModelConfig {
    const modelId = 'modelId' in patch ? patch.modelId : current.modelId
    const remembered = provider && modelId ? this.deps.settings.modelOptionsByProvider[provider]?.[modelId] : undefined
    const next = nextModelConfig(current, patch, provider, remembered, this.deps.modelProfileFor?.(provider, modelId ?? null, run))

    if (provider && next.modelId) {
      const { reasoningEffort, contextWindow, fastMode } = next
      const options = $state.snapshot(this.deps.settings.modelOptionsByProvider)
      this.deps.settings.setPersonal('modelOptionsByProvider', {
        ...options,
        [provider]: { ...options[provider], [next.modelId]: { reasoningEffort, contextWindow, fastMode } },
      })
    }

    return next
  }

  modelConfigFor(provider: AgentId, modelId: string | null, run?: RunConfig): ModelConfig {
    return restoredModelConfig(provider, modelId, modelId
      ? this.deps.settings.modelOptionsByProvider[provider]?.[modelId] : undefined, this.deps.modelProfileFor?.(provider, modelId, run))
  }

  setDefaultAgent(agentId: AgentId, via: Via = 'click'): void {
    if (this.deps.settings.activeAgent === agentId) return
    track('agent_switched', { from: this.deps.settings.activeAgent, to: agentId, via })
    this.deps.settings.setPersonal('activeAgent', agentId)
    this.deps.setPluginCommands({ global: [], project: [] })
    this.deps.refreshPluginCommands(checkoutPlace(this.deps.defaultRunConfig())?.path ?? null)
  }

  followActiveSessionAgent(agentId: AgentId): void {
    if (this.deps.settings.activeAgent === agentId) return
    this.deps.settings.setPersonal('activeAgent', agentId)
  }

  private switchDraftAgent(sourceId: string | undefined, agentId: AgentId, via: Via): boolean {
    const draft = sourceId ? this.deps.draftFor(sourceId) : undefined
    if (!draft) return false
    if (draft.run.provider === agentId) return true
    track('agent_switched', { from: draft.run.provider ?? this.deps.settings.activeAgent, to: agentId, via })
    draft.run.provider = agentId
    draft.run.modelConfig = this.defaultModelConfigFor(agentId, draft.run)
    draft.run.sessionSkills = []
    this.deps.setPluginCommands({ global: [], project: [] })
    this.deps.refreshPluginCommands(checkoutPlace(draft.run)?.path ?? null)
    return true
  }

  switchActiveAgent(agentId: AgentId, tabId?: string, via: Via = 'click'): void {
    const session = tabId ? this.deps.registry.sessionFor(tabId) : this.deps.registry.activeSession
    if (!session && this.switchDraftAgent(tabId, agentId, via)) return
    if (session && session.run.provider === agentId) return

    track('agent_switched', { from: session?.run.provider ?? this.deps.settings.activeAgent, to: agentId, via })
    this.deps.settings.setPersonal('activeAgent', agentId)
    this.globalDefaults.modelConfig = this.defaultModelConfigFor(agentId)
    this.deps.setPluginCommands({ global: [], project: [] })
    if (!session) {
      this.deps.refreshPluginCommands(checkoutPlace(this.deps.defaultRunConfig())?.path ?? null)
      return
    }

    const hasThread = !!session.agentSessionId || !!session.handoffPending
    session.run.modelConfig = this.defaultModelConfigFor(agentId, session.run)
    if (!hasThread) session.sessionModel = null
    session.run.provider = agentId
    session.run.sessionSkills = []
    session.pluginCommands = { global: [], project: [] }
    this.deps.refreshPluginCommands(checkoutPlace(session.run)?.path ?? null, tabId ?? this.deps.registry.activeTabId)
  }

  handoffFailed(reason: string): void {
    toasts.error("Couldn't hand off session", { description: reason })
  }

  adoptHandoff(session: Session, agentId: AgentId, result: SessionProviderSwitchResult, targetTabId: string, via: Via = 'click'): void {
    const newModelConfig = this.defaultModelConfigFor(agentId, session.run)
    track('agent_switched', { from: result.fromProvider, to: agentId, via })
    this.deps.settings.setPersonal('activeAgent', agentId)
    this.globalDefaults.modelConfig = newModelConfig
    this.deps.setPluginCommands({ global: [], project: [] })
    session.threadProvider = agentId
    session.run.provider = agentId
    session.agentSessionId = result.restoredSessionId ?? null
    session.run.modelConfig = { ...newModelConfig }
    session.sessionModel = null
    session.run.sessionSkills = []
    session.pluginCommands = { global: [], project: [] }
    session.handoffPending = !result.restoredSessionId
    session.handoffFrom = undefined
    session.status = 'idle'
    session.currentTurnStartedAt = null
    session.rateLimitInfo = null
    this.deps.refreshPluginCommands(checkoutPlace(session.run)?.path ?? null, targetTabId)
  }

  setPermissionMode(mode: PermissionMode, tabId?: string): void {
    const session = tabId ? this.deps.registry.sessionFor(tabId) : this.deps.registry.activeSession
    if (session) {
      session.run.permissionMode = mode
      return
    }
    const draft = tabId ? this.deps.draftFor(tabId) : undefined
    if (draft) draft.run.permissionMode = mode
    this.globalDefaults.permissionMode = mode
  }

  setDispatchWorktree(worktree: WorktreeEntry | null, sourceId?: string): void {
    const owner = this.ownerFor(sourceId)
    if (!owner || !pendingClone(owner.run)) return
    owner.apply(chooseStart(owner.run.location, worktree
      ? { kind: 'worktree', path: worktree.path, branch: worktree.branch }
      : { kind: 'new-worktree' }))
  }

  setDispatchBaseBranch(branch: string, sourceId?: string): void {
    const owner = this.ownerFor(sourceId)
    if (!owner || !pendingClone(owner.run)) return
    owner.apply(chooseStart(owner.run.location, { kind: 'new-worktree', baseBranch: branch }))
  }

  toggleWorktreeMode(sourceId?: string): void {
    const owner = this.ownerFor(sourceId)
    if (!owner) return
    if (owner.session?.agentSessionId) return
    const before = checkoutPlace(owner.run)?.path ?? null
    owner.apply(chooseStart(owner.run.location, startsWorktree(owner.run) ? { kind: 'checkout' } : { kind: 'new-worktree' }))
    const after = checkoutPlace(owner.run)?.path ?? null
    if (after !== before && owner.session) this.deps.refreshPluginCommands(after, owner.id)
  }

  async switchToWorktree(worktreePath: string, sourceId?: string): Promise<void> {
    const isSolusWorktree = isSolusWorktreePath(worktreePath)
    const owner = this.ownerFor(sourceId)
    const contextRun = owner?.run ?? this.deps.registry.activeSession?.run
    const projectRoot = checkoutGit(contextRun)?.repoRoot
      ?? (isSolusWorktree ? worktreeProjectRoot(worktreePath) : worktreePath)
    const repoCtx = this.deps.ctxForDirectory(projectRoot)
    const api = this.deps.apiForRun(contextRun)
    const restored: GitCheckout | null = isSolusWorktree
      ? await api.worktreeRestore(repoCtx, worktreePath)
      : gitCheckoutFromState(
          await api.gitRefreshState(worktreePath).catch(() => null),
          worktreePath,
          projectRoot,
        )
    if (!owner) {
      this.deps.openSessionDraft(restored?.repoRoot ?? projectRoot, false, restored)
      this.deps.refreshGitRefs(contextRun, projectRoot, repoCtx)
      return
    }
    if (owner.session) api.resetSession(this.deps.ctx(owner.id))
    owner.apply(restored
      ? chooseStart(owner.run.location, { kind: 'worktree', path: worktreePath, branch: restored.branch ?? '', git: restored })
      : openFolder(owner.run.location, { serverId: checkoutHost(owner.run), path: projectRoot }, { keepProject: isDispatch(owner.run) }))
    if (owner.session) {
      this.deps.refreshPluginCommands(projectRoot, owner.id)
      if (!restored) this.deps.refreshGitState({ sourceId: owner.id })
    }
    this.deps.refreshGitRefs(contextRun, projectRoot, repoCtx)
  }

  async switchToBranch(branch: string, sourceId?: string, options?: { create?: boolean }): Promise<boolean> {
    if (this.switchingBranch) return false
    this.switchingBranch = true
    try {
      const owner = this.ownerFor(sourceId)
      if (pendingClone(owner?.run)) return false
      const contextRun = owner?.run ?? this.deps.registry.activeSession?.run ?? this.deps.defaultRunConfig()
      const baseDir = checkoutRoot(contextRun)
      if (!baseDir || baseDir === '~') {
        toasts.error("Couldn't switch branch", { description: "No active Git repository" })
        return false
      }
      const projectRoot = worktreeProjectRoot(baseDir)
      const ctx = this.deps.ctxForDirectory(projectRoot)
      const api = this.deps.apiForRun(contextRun)
      const result = await api.gitCheckoutBranch(ctx, branch, options)
      if (!result.success || !result.gitContext) {
        toasts.error("Couldn't switch branch", { description: result.error })
        return false
      }
      if (owner) {
        owner.apply(chooseStart(owner.run.location, { kind: 'branch', git: result.gitContext }))
        if (owner.session) {
          owner.session.agentSessionId = null
          owner.session.run.provider = null
          owner.session.threadProvider = null
          owner.session.sessionChangedFiles.splice(0, owner.session.sessionChangedFiles.length)
          owner.session.pluginCommands = { global: [], project: [] }
          this.deps.refreshPluginCommands(projectRoot, owner.id)
          try {
            await api.resetSession(this.deps.ctx(owner.id))
          } catch (error) {
            toasts.error("Switched branch, but couldn't reset the tab session", {
              description: error instanceof Error ? error.message : String(error),
            })
          }
        }
      } else {
        this.deps.refreshPluginCommands(projectRoot)
        this.deps.openSessionDraft(projectRoot, false, result.gitContext)
      }
      this.deps.refreshGitRefs(contextRun, projectRoot, this.deps.ctxForDirectory(projectRoot))
      return true
    } catch (error) {
      toasts.error("Couldn't switch branch", {
        description: error instanceof Error ? error.message : String(error),
      })
      return false
    } finally {
      this.switchingBranch = false
    }
  }

  async setBaseDirectory(dir: string, sourceId?: string): Promise<void> {
    const owner = this.ownerFor(sourceId)
    if (!owner) {
      this.deps.openSessionDraft(dir, true)
      return
    }
    const api = this.deps.apiForRun(owner.run)
    owner.leaveTask()
    owner.apply(openFolder(owner.run.location, { serverId: checkoutHost(owner.run), path: dir }))
    if (!owner.session) {
      await this.pendingSessionStartTarget(owner.id)
      return
    }
    owner.session.agentSessionId = null
    owner.session.run.provider = null
    owner.session.threadProvider = null
    owner.session.readOnlyReason = null
    owner.session.pluginCommands = { global: [], project: [] }
    api.resetSession(this.deps.ctx(owner.id))
    this.deps.refreshPluginCommands(dir, owner.id)
    await this.trackSessionStartTargetResolution(
      owner.id,
      this.deps.refreshGitState({
        sourceId: owner.id,
        cwd: dir,
        worktreeRequested: startsWorktree(this.ownerFor(owner.id)?.run ?? owner.run),
      }),
    )
  }

  pendingSessionStartTarget(tabId?: string): Promise<void> | null {
    return this.sessionStartTargetResolutions.get(tabId ?? '') ?? null
  }

  refreshSessionStartTarget(
    sourceId: string,
    cwd: string | null,
    worktreeRequested: boolean,
  ): Promise<void> {
    return this.trackSessionStartTargetResolution(
      sourceId,
      this.deps.refreshGitState({ sourceId, cwd: cwd ?? undefined, worktreeRequested, force: false }),
    )
  }

  private async trackSessionStartTargetResolution(
    tabId: string | undefined,
    refresh: Promise<GitRefreshResult>,
  ): Promise<void> {
    const key = tabId ?? ''
    const resolution = refresh.then(() => {})
    this.sessionStartTargetResolutions.set(key, resolution)
    try {
      await resolution
    } finally {
      if (this.sessionStartTargetResolutions.get(key) === resolution) {
        this.sessionStartTargetResolutions.delete(key)
      }
    }
  }

  setDefaultModel(agentId: AgentId, modelId: string): void {
    this.deps.settings.setPersonal('defaultModels', withProviderDefault($state.snapshot(this.deps.settings.defaultModels), agentId, modelId))
  }

  refreshDefaultModel(agentId: AgentId): void {
    if (agentId === this.deps.settings.activeAgent) {
      this.globalDefaults.modelConfig = this.defaultModelConfigFor(agentId)
    }
  }

  threadRunFor(thread: SessionThread, run?: RunConfig): Pick<RunConfig, 'provider' | 'modelConfig' | 'sessionSkills'> {
    const { provider, model, reasoningEffort } = thread
    const runsModel = !!model
      && !!(this.deps.modelProfileFor?.(provider, model, run) ?? MODEL_PROFILES[provider]?.[model])
    const modelConfig = runsModel ? this.modelConfigFor(provider, model, run) : this.defaultModelConfigFor(provider, run)
    if (runsModel && reasoningEffort) modelConfig.reasoningEffort = reasoningEffort
    return { provider, modelConfig, sessionSkills: [] }
  }

  defaultModelConfigFor(agentId: AgentId, run?: RunConfig): ModelConfig {
    const metadata = this.deps.providerMetadataFor?.(agentId, run)
    const profiles = metadata?.modelProfiles ?? MODEL_PROFILES[agentId]
    if (!profiles) return { modelId: null, reasoningEffort: 'high', contextWindow: null, fastMode: false }
    const chosenId = this.deps.settings.defaultModels[agentId]
    const modelId = chosenId && (profiles[chosenId] || this.deps.modelProfileFor?.(agentId, chosenId))
      ? chosenId : Object.keys(profiles).find((id) => profiles[id].isDefault)
    if (!modelId) return { modelId: null, reasoningEffort: 'high', contextWindow: null, fastMode: false }
    return this.modelConfigFor(agentId, modelId, run)
  }

  defaultReasoningEffortFor(agentId: AgentId, modelId: string | null): ReasoningEffort {
    const modelDefault = modelId
      ? MODEL_PROFILES[agentId]?.[modelId]?.defaultReasoningEffort
      : null
    return modelDefault ?? this.defaultModelConfigFor(agentId).reasoningEffort
  }
}
