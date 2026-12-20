import type {
  GitAction,
  GitActionPhase,
  GitActionProgressEvent,
  GitActionResult,
  IpcContext,
} from '@solus/contracts/types'
import type { WorkspaceContext, SessionEnvironmentStore } from '../contexts'
import type { SessionFolderPlace } from '../contexts/git/session-environment.store.svelte'
import { hosts } from '../contexts/hosts/hosts.svelte'
import { toasts } from './toasts'
import { requestInputFocus } from './inputFocus'
import type { HostApi } from '@solus/client-core/host-api'
import { serverConnections } from '@solus/client-core/server-connections'
import type { PrsStore } from '../contexts/prs/prs.store.svelte'
import { runHost } from '../contexts/workspace/run-location'
import { openWorkspaceTerminal } from './workspace-open'

function isCancellableAction(action: GitAction): boolean {
  return action === 'push' || action === 'commit_push'
}

function cancelledMessage(result: GitActionResult) {
  if (result.push.status === 'pushed') {
    return { message: 'The push already reached the remote', description: 'Cancel came too late to stop it.' }
  }
  if (result.push.status === 'unknown') {
    return { message: 'Push canceled', description: "Couldn't check whether the remote received it." }
  }
  if (result.commit.status === 'created') {
    return { message: 'Push canceled', description: 'The commit stays on this branch.' }
  }
  return { message: 'Push canceled', description: undefined }
}

function startingLabel(action: GitAction, createFeatureBranch: boolean): string {
  if (createFeatureBranch) return 'Preparing feature branch…'
  switch (action) {
    case 'commit':
      return 'Committing…'
    case 'commit_push':
      return 'Committing and pushing…'
    case 'push':
      return 'Pushing…'
    case 'create_pull_request':
    case 'commit_push_pull_request':
      return 'Opening pull request…'
  }
}

export class GitActions {
  running = $state(false)
  activeAction = $state<GitAction | null>(null)
  activePhase = $state<GitActionPhase | null>(null)
  activeLabel = $state<string | null>(null)
  lastResult = $state<GitActionResult | null>(null)
  actionError = $state<string | null>(null)
  discarding = $state(false)
  syncing = $state(false)
  synced = $state(false)
  syncError = $state<string | null>(null)
  prUrl = $state<string | null>(null)
  canCancel = $state(false)
  cancelling = $state(false)
  private activeActionId: string | null = null
  private activeApi: HostApi | null = null
  private activeProgress: ReturnType<typeof toasts.progress> | null = null
  private syncTimer: ReturnType<typeof setTimeout> | null = null
  private resultTimer: ReturnType<typeof setTimeout> | null = null

  constructor(
    private session: WorkspaceContext,
    private sourceId: string,
    private environmentStore: SessionEnvironmentStore,
    private pullRequests: PrsStore,
    private folder: SessionFolderPlace | null = null,
  ) {}

  private target() {
    const environment = this.environmentStore.environmentIn(this.session.runFor(this.sourceId), this.folder)
    const { cwd } = environment
    if (cwd === null) return null
    return {
      cwd,
      gitContext: environment.checkout,
      ctx: this.session.ctxForEnvironment(cwd, environment.checkout, this.sourceId),
    }
  }

  private api(): HostApi {
    return this.session.apiFor(this.sourceId)
  }

  async run(
    action: GitAction,
    options: { createFeatureBranch?: boolean; filePaths?: string[]; commitMessage?: string } = {},
  ): Promise<void> {
    const target = this.target()
    if (this.running || !target?.gitContext || !target.cwd || target.cwd === '~') return
    const api = this.api()
    const actionId = globalThis.crypto?.randomUUID?.()
      ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`
    this.running = true
    this.activeAction = action
    this.activePhase = null
    this.activeLabel = null
    if (this.resultTimer) {
      clearTimeout(this.resultTimer)
      this.resultTimer = null
    }
    this.lastResult = null
    this.actionError = null
    const progress = toasts.progress(startingLabel(action, options.createFeatureBranch === true))
    const serverId = this.session.serverIdFor(this.sourceId)
    this.activeActionId = actionId
    this.activeApi = api
    this.activeProgress = progress
    const unsubscribe = serverConnections.eventsFor(serverId).subscribe(
      'git.actionProgressed',
      (event: GitActionProgressEvent) => {
        if (event.actionId !== actionId) return
        if (event.kind === 'started') {
          if (isCancellableAction(action) && hosts.get(serverId).supports('gitCancelAction')) {
            this.canCancel = true
            progress.setAction({ label: 'Cancel', onAction: () => void this.cancel() })
          }
        } else if (event.kind === 'phase_started') {
          this.activePhase = event.phase
          this.activeLabel = this.cancelling ? 'Canceling…' : event.label
          if (!this.cancelling) progress.update(event.label)
        } else if (event.kind === 'failed') {
          this.actionError = event.message
        }
      },
    )
    try {
      const request: Parameters<typeof api.gitRunAction>[1] = {
        actionId,
        action,
      }
      if (options.createFeatureBranch) request.createFeatureBranch = true
      if (options.filePaths) request.filePaths = options.filePaths
      if (options.commitMessage) request.commitMessage = options.commitMessage
      const result = await api.gitRunAction($state.snapshot(target.ctx), request)
      this.lastResult = result
      this.refreshPushedPullRequest(api, target.ctx, result)
      const pullRequest = result.pullRequest
      if (result.cancelled) {
        const { message, description } = cancelledMessage(result)
        progress.info(message, { description })
      } else if (pullRequest.status !== 'skipped') {
        this.prUrl = pullRequest.url
        this.pullRequests
          .get(api, this.session.serverIdFor(this.sourceId), target.ctx)
          .absorbCreated(pullRequest)
        progress.success(pullRequest.status === 'created' ? 'Pull request created' : 'Pull request is ready', {
          description: pullRequest.title,
        })
      } else if (result.push.status === 'pushed') {
        progress.success(result.commit.status === 'created' ? 'Committed and pushed' : 'Pushed', {
          description: result.commit.status === 'created' ? result.commit.subject : undefined,
        })
      } else if (result.commit.status === 'created') {
        progress.success('Committed', { description: result.commit.subject })
      } else if (result.commit.status === 'skipped_no_changes') {
        progress.info('Nothing to commit.')
      } else {
        progress.dismiss()
      }
    } catch (error) {
      this.actionError = error instanceof Error ? error.message : String(error)
      progress.error('Git action failed', { description: this.actionError })
    } finally {
      unsubscribe()
      this.activeActionId = null
      this.activeApi = null
      this.activeProgress = null
      this.canCancel = false
      this.cancelling = false
      await this.environmentStore.refreshEnvironment(this.session, {
        sourceId: this.sourceId,
        cwd: target.cwd,
        level: 'details',
      }).catch(() => null)
      this.prUrl = this.environmentStore.statusFor(this.session.serverIdFor(this.sourceId), target.cwd)?.prUrl || this.prUrl
      this.running = false
      this.activeAction = null
      this.activePhase = null
      this.activeLabel = null
      if (this.lastResult) {
        this.resultTimer = setTimeout(() => {
          this.lastResult = null
          this.resultTimer = null
        }, 1800)
      }
      requestInputFocus()
    }
  }

  async cancel(): Promise<void> {
    const actionId = this.activeActionId
    const api = this.activeApi
    if (!this.canCancel || this.cancelling || !actionId || !api) return
    this.cancelling = true
    this.activeLabel = 'Canceling…'
    this.activeProgress?.update('Canceling…')
    this.activeProgress?.setAction(null)
    try {
      const accepted = await api.gitCancelAction(actionId)
      if (!accepted && this.activeActionId === actionId) this.activeProgress?.update('Finishing…')
    } catch (error) {
      if (this.activeActionId !== actionId) return
      this.cancelling = false
      this.activeLabel = null
      toasts.error("Couldn't cancel the push", {
        description: error instanceof Error ? error.message : String(error),
      })
      this.activeProgress?.setAction({ label: 'Cancel', onAction: () => void this.cancel() })
    }
    requestInputFocus()
  }

  private refreshPushedPullRequest(api: HostApi, ctx: IpcContext, result: GitActionResult): void {
    if (result.push.status !== 'pushed') return
    void this.pullRequests
      .get(api, this.session.serverIdFor(this.sourceId), ctx)
      .prForCheckout(this.prUrl)
      ?.refreshDetail()
      .catch(() => {})
  }

  async discard(): Promise<void> {
    const target = this.target()
    if (this.discarding || !target?.gitContext) return
    this.discarding = true
    try {
      const result = await this.api().gitDiscard(target.ctx)
      if (result.success) {
        toasts.success(result.discarded === 0
          ? 'Nothing to discard.'
          : `Discarded ${result.discarded} change${result.discarded === 1 ? '' : 's'}.`)
      } else {
        toasts.error("Couldn't discard changes", { description: result.error || 'Discard failed' })
      }
    } catch (error) {
      toasts.error("Couldn't discard changes", {
        description: error instanceof Error ? error.message : String(error),
      })
    } finally {
      if (target.cwd) {
        await this.environmentStore.refreshEnvironment(this.session, {
          sourceId: this.sourceId,
          cwd: target.cwd,
          level: 'full',
        }).catch(() => null)
      }
      this.discarding = false
      requestInputFocus()
    }
  }

  async sync(): Promise<void> {
    const target = this.target()
    if (this.syncing || !target?.gitContext) return
    this.syncing = true
    this.synced = false
    this.syncError = null
    const progress = toasts.progress('Syncing with remote…')
    try {
      const result = await this.api().gitSync(target.ctx)
      if (result.success) {
        this.synced = true
        progress.success('Synced with remote')
        if (this.syncTimer) clearTimeout(this.syncTimer)
        this.syncTimer = setTimeout(() => {
          this.synced = false
          this.syncTimer = null
        }, 1800)
      } else {
        this.syncError = result.error || 'Sync failed'
        progress.error("Couldn't sync with remote", { description: this.syncError })
      }
    } catch (error) {
      this.syncError = error instanceof Error ? error.message : String(error)
      progress.error("Couldn't sync with remote", { description: this.syncError })
    } finally {
      if (target.cwd) {
        await this.environmentStore.refreshEnvironment(this.session, {
          sourceId: this.sourceId,
          cwd: target.cwd,
          level: 'details',
        }).catch(() => null)
      }
      this.syncing = false
      requestInputFocus()
    }
  }

  openTerminal(): void {
    const serverId = runHost(this.session.runFor(this.sourceId))
    if (!serverId) return
    const target = this.target()
    if (!target) return
    const { ctx } = target
    const cwd = ctx.session.gitContext?.worktreePath || ctx.session.workingDirectory || '~'
    void openWorkspaceTerminal({
      serverId,
      cwd,
      sessionId: ctx.session.sessionId,
      fallbackTerminalId: this.session.settings.fallbackTerminal,
    })
    requestInputFocus()
  }
}

const actions = new Map<string, GitActions>()

function actionsKey(sourceId: string, folder: SessionFolderPlace | null): string {
  return folder ? `${sourceId}\n${folder.path}` : sourceId
}

export function gitActionsFor(
  sourceId: string,
  session: WorkspaceContext,
  environmentStore: SessionEnvironmentStore,
  pullRequests: PrsStore,
  folder: SessionFolderPlace | null = null,
): GitActions {
  const key = actionsKey(sourceId, folder)
  let existing = actions.get(key)
  if (!existing) {
    existing = new GitActions(session, sourceId, environmentStore, pullRequests, folder ? { path: folder.path, repositoryPath: folder.repositoryPath } : null)
    actions.set(key, existing)
  }
  return existing
}

export function disposeGitActions(sourceId: string): void {
  for (const key of actions.keys()) {
    if (key === sourceId || key.startsWith(`${sourceId}\n`)) actions.delete(key)
  }
}
