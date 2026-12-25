import { dictation } from '../../lib/dictation.svelte'
import type { RunConfig, SessionSpec } from '@solus/contracts/types'
import type { Via } from '@solus/contracts/analytics-events'
import { SvelteMap, SvelteSet } from 'svelte/reactivity'
import { serversStore } from '../connections/servers.store.svelte'
import { toasts } from '../../lib/toasts'
import { activeSurface, type OpenTarget, type PaneId } from './routing/location'
import { CHAT_ROUTE } from './routing/route-registry'
import { SessionDraft, requestedTaskTarget } from './session-draft.svelte'
import { alignRunProvider, resolveNewRunConfig } from './run-config'
import { disposeGitActions } from '../../lib/git-actions.svelte'
import type { WorkspaceContext, PersistedSessionDrafts, CreateTabOptions } from './workspace.context.svelte'
import { checkoutGit, checkoutPlace, chooseStart, pendingClone, runHost, savedLocation, startsWorktree } from './run-location'
import type { DraftBalancer } from './draft-balancer'

type SessionDraftsWorkspace = Pick<WorkspaceContext,
  | 'activeTabId'
  | 'createSession'
  | 'defaultRunConfig'
  | 'dispatch'
  | 'focusedSourceId'
  | 'inheritedRunFor'
  | 'lifecycle'
  | 'opening'
  | 'refreshStartTarget'
  | 'rootTaskIdFor'
  | 'router'
  | 'sessionFor'
  | 'sessions'
  | 'settings'
  | 'issuesStore'
>

export class SessionDrafts {
  constructor(private readonly workspace: SessionDraftsWorkspace) {}

  private readonly startTargetReads = new Map<string, string>()

  private balancer: Promise<DraftBalancer> | null = null

  private newDraft(run: RunConfig, id?: string): SessionDraft {
    return new SessionDraft(run, {
      id,
      onMove: (draft) => {
        this.readStartTarget(draft)
        if (draft.balance) this.balance(draft, (balancer) => balancer.afterMove(draft))
      },
    })
  }

  private readStartTarget(draft: SessionDraft): void {
    if (this.sessionDrafts.get(draft.id) !== draft) return
    const run = draft.run
    if (checkoutGit(run)) {
      this.startTargetReads.delete(draft.id)
      return
    }
    const place = checkoutPlace(run)
    if (pendingClone(run) || !place || !place.path || place.path === '~') return
    const worktreeRequested = startsWorktree(run)
    const key = `${place.serverId}\0${place.path}\0${worktreeRequested}`
    if (this.startTargetReads.get(draft.id) === key) return
    this.startTargetReads.set(draft.id, key)
    void this.workspace.refreshStartTarget(draft.id, place.path, worktreeRequested)
  }

  private loadBalancer(): Promise<DraftBalancer> {
    return this.balancer ??= import('./draft-balancer').then((module) => new module.DraftBalancer(
      this.workspace.settings,
      this.sessionDrafts,
      (moved) => this.workspace.lifecycle.useAvailableProvider(moved.run, { fresh: true }),
    ))
  }

  balance(draft: SessionDraft, act: (balancer: DraftBalancer) => Promise<void>): void {
    void this.loadBalancer().then(act).catch(() => {
      this.balancer = null
      draft.balance = 'unavailable'
    })
  }

  useProviderHost(draft: SessionDraft): void {
    void this.loadBalancer().then((balancer) => balancer.useProviderHost(draft)).catch(() => {
      this.balancer = null
    })
  }

  rereadStartTargets(serverId: string): void {
    for (const draft of this.sessionDrafts.values()) {
      if (runHost(draft.run) !== serverId) continue
      this.startTargetReads.delete(draft.id)
      this.readStartTarget(draft)
    }
  }

  sessionDrafts = new SvelteMap<string, SessionDraft>()

  readonly dockedDraftIds = new SvelteSet<string>()

  get composingDraftIds(): Set<string> {
    const ids = new Set<string>()
    const surfaces = [...this.workspace.router.panes.flatMap((pane) => pane.surfaces), ...this.workspace.router.storedSurfaces]
    for (const surface of surfaces) {
      if (surface.name === 'draft') ids.add(surface.params.draftId)
    }
    for (const draftId of this.dockedDraftIds) ids.add(draftId)
    return ids
  }

  leaveDraftInLead(): void {
    const pane = this.workspace.router.leadingPane
    if (this.workspace.router.destination.name !== 'draft') return
    this.releaseDraftIn(pane.id)
    this.workspace.router.navigate(CHAT_ROUTE)
  }

  private releaseDraftIn(paneId: PaneId, keepDraftId?: string): void {
    const pane = this.workspace.router.pane(paneId)
    const shown = pane ? activeSurface(pane) : null
    if (shown?.name !== 'draft' || shown.params.draftId === keepDraftId) return
    const draft = this.sessionDrafts.get(shown.params.draftId)
    if (!draft?.isEmpty || dictation.isMessageInFlight(`composer:${draft.id}`)) return
    this.dropDraft(draft.id)
    if (pane && pane !== this.workspace.router.leadingPane) {
      this.workspace.router.closeSurface(pane.activeSurfaceIndex)
    }
  }

  private get focusedTarget(): OpenTarget {
    return this.workspace.router.focusedPaneId === this.workspace.router.leadingPane.id ? 'leading' : 'companion'
  }

  openSessionDraft(options: CreateTabOptions = {}, cwd?: string): SessionDraft {
    const draft = this.createSessionDraft(options, cwd)
    if (!options.target) this.releaseDraftIn(this.workspace.router.focusedPaneId)
    this.workspace.router.navigate(
      { name: 'draft', params: { draftId: draft.id } },
      { via: options.via ?? 'click', target: options.target ?? this.focusedTarget },
    )
    return draft
  }

  createSessionDraft(options: CreateTabOptions, cwd?: string): SessionDraft {
    const sourceId = options.sourceId ?? this.workspace.focusedSourceId ?? this.workspace.activeTabId
    const run = resolveNewRunConfig(this.workspace.defaultRunConfig, this.workspace.inheritedRunFor(sourceId), {
      freshTask: options.freshTask,
      workingDirectory: cwd,
      gitContext: options.gitContext,
      serverId: options.serverId,
      taskServerId: options.taskServerId,
    })
    if (options.freshTask && !options.serverId && serversStore.readinessFor(runHost(run)).readiness !== 'ready') {
      this.workspace.opening.moveToRunOnHost(run)
    }
    this.workspace.lifecycle.useAvailableProvider(run, { fresh: true })
    const draft = this.newDraft(run)
    if (options.worktreeRequested) draft.moveTo(chooseStart(draft.run.location, { kind: 'new-worktree' }))
    draft.task = requestedTaskTarget(options, this.workspace.rootTaskIdFor(sourceId))
    draft.boundWorkId = options.workId ?? null
    this.sessionDrafts.set(draft.id, draft)
    this.readStartTarget(draft)
    if (options.freshTask && !options.serverId && !options.gitContext && !options.worktreeRequested) {
      if (this.workspace.settings.hostBalancing.enabled) {
        const from = draft.run.location
        draft.balance = 'checking'
        this.balance(draft, (balancer) => balancer.check(draft, from))
      } else {
        this.useProviderHost(draft)
      }
    }
    return draft
  }

  openDockedDraft(options: CreateTabOptions, cwd?: string): SessionDraft {
    const draft = this.createSessionDraft(options, cwd)
    this.dockedDraftIds.add(draft.id)
    return draft
  }

  undockDraft(draftId: string): void {
    this.dockedDraftIds.delete(draftId)
    const draft = this.sessionDrafts.get(draftId)
    if (draft?.isEmpty && !dictation.isMessageInFlight(`composer:${draftId}`)) this.dropDraft(draftId)
  }

  openDraft(draftId: string, via: Via = 'click'): boolean {
    if (!this.sessionDrafts.has(draftId)) return false
    this.releaseDraftIn(this.workspace.router.focusedPaneId, draftId)
    this.workspace.router.navigate({ name: 'draft', params: { draftId } }, { via, target: this.focusedTarget })
    return true
  }

  startSessionDraft(draftId: string, options: CreateTabOptions = {}): string | null {
    const draft = this.sessionDrafts.get(draftId)
    if (!draft) return null
    const tabId = this.workspace.createSession(draft.spec, options, draftId)
    const sessionId = this.workspace.sessionFor(tabId)?.id
    if (sessionId && options.activate !== false) {
      this.workspace.router.carryStrip(`draft:${draftId}`, `session:${sessionId}`)
    }
    this.dropDraft(draftId)
    return tabId
  }

  startDraftInBackground(draftId: string, text: string, target: OpenTarget): boolean {
    const draft = this.sessionDrafts.get(draftId)
    if (!draft) return false
    const run = draft.run
    const boundWorkId = draft.boundWorkId
    const tabId = this.startSessionDraft(draftId, { activate: false, reveal: false, via: 'keybinding' })
    if (!tabId) return false
    const started = this.workspace.sessionFor(tabId)
    const task = started?.task ?? draft.task
    if (!this.workspace.dispatch.sendMessage(text, undefined, tabId)) return false
    if (started) started.prompt.text = ''

    const next = this.newDraft(resolveNewRunConfig(this.workspace.defaultRunConfig, run))
    next.run.permissionMode = run.permissionMode
    next.moveTo(run.location)
    this.workspace.lifecycle.useAvailableProvider(next.run, { fresh: true })
    next.task = task
    next.boundWorkId = boundWorkId
    this.sessionDrafts.set(next.id, next)
    this.readStartTarget(next)
    this.workspace.router.navigate({ name: 'draft', params: { draftId: next.id } }, { via: 'keybinding', target, inPlace: true })
    toasts.success('Session started in the background')
    return true
  }

  discardSessionDraft(draftId: string): SessionSpec | null {
    const spec = this.sessionDrafts.get(draftId)?.spec
    const discarded = spec ? $state.snapshot(spec) : null
    this.dropDraft(draftId)
    if (this.workspace.router.destination.name === 'draft' && this.workspace.router.destination.params.draftId === draftId) {
      this.workspace.router.closePane(this.workspace.router.leadingPane.id)
    }
    this.workspace.router.closeSurfacesWhere((ref) => ref.name === 'draft' && ref.params.draftId === draftId)
    return discarded
  }

  private dropDraft(draftId: string): void {
    dictation.releaseMessageConsumer(`composer:${draftId}`)
    this.sessionDrafts.delete(draftId)
    this.startTargetReads.delete(draftId)
    this.dockedDraftIds.delete(draftId)
    this.workspace.router.dropStrip(`draft:${draftId}`)
    disposeGitActions(draftId)
  }

  restoreSessionDrafts(snapshot: { order: string[]; drafts: Record<string, SessionSpec> }): void {
    for (const draftId of snapshot.order) {
      const spec = snapshot.drafts[draftId]
      if (!spec) continue
      const run = alignRunProvider({ ...spec.run, location: savedLocation(spec.run.location) }, this.workspace.defaultRunConfig.provider)
      const draft = this.newDraft(run, draftId)
      draft.prompt = spec.prompt
      if (draft.isEmpty) continue
      draft.task = spec.task
      draft.boundWorkId = spec.boundWorkId ?? null
      draft.prReview = spec.prReview ?? null
      this.sessionDrafts.set(draftId, draft)
      this.readStartTarget(draft)
    }
  }

  get sessionDraftsSnapshot(): PersistedSessionDrafts {
    const order: string[] = []
    const drafts: PersistedSessionDrafts['drafts'] = {}
    for (const [draftId, draft] of this.sessionDrafts) {
      if (draft.isEmpty) continue
      order.push(draftId)
      drafts[draftId] = draft.snapshot
    }
    return { version: 2, order, drafts }
  }
}
