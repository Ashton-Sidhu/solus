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

/** The workspace members this controller reads or calls, and no others. */
type SessionDraftsWorkspace = Pick<WorkspaceContext,
  | 'activeTabId'
  | 'createSession'
  | 'defaultRunConfig'
  | 'dispatch'
  | 'focusedSourceId'
  | 'inheritedRunFor'
  | 'opening'
  | 'refreshStartTarget'
  | 'rootTaskIdFor'
  | 'router'
  | 'sessionFor'
  | 'sessions'
  | 'settings'
  | 'issuesStore'
>

/**
 * Prompts being written that have no session yet. A draft lives in a pane, is
 * listed in the sidebar once written in, survives reload, and becomes a
 * session when it is sent. Nothing else lists a draft after that moment.
 */
export class SessionDrafts {
  constructor(private readonly workspace: SessionDraftsWorkspace) {}

  /** The place each draft's checkout was last asked for, so a move reads it
   *  once and a Git answer, which keeps the place, reads nothing. */
  private readonly startTargetReads = new Map<string, string>()

  private balancer: Promise<DraftBalancer> | null = null

  /** Every draft is made here, so every draft tells this store when it moves. */
  private newDraft(inherit?: RunConfig | null, id?: string): SessionDraft {
    return new SessionDraft(this.workspace.defaultRunConfig, inherit, this.workspace.settings.modelOptionsByProvider, {
      id,
      onMove: (draft) => {
        this.readStartTarget(draft)
        if (draft.balance) this.balance(draft, (balancer) => balancer.afterMove(draft))
      },
    })
  }

  /**
   * Ask the host that holds the draft's folder what checkout it will start in.
   * A draft names a directory before anything has read it, and until the host
   * answers the chips that describe the destination have nothing to show. A
   * clone has no folder until Send, and a run whose Git is known needs nothing.
   * A folder outside Git answers `null`, which keeps the place and so reads
   * nothing more.
   */
  private readStartTarget(draft: SessionDraft): void {
    // The read finds the run by the draft's id, so a draft not yet listed
    // reads when it is.
    if (this.sessionDrafts.get(draft.id) !== draft) return
    const run = draft.run
    // Git has answered for this place. A later move that drops the answer,
    // even back to the same folder, has to ask again.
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

  /** Loads on first use. If it cannot, the draft stays and says so. */
  balance(draft: SessionDraft, act: (balancer: DraftBalancer) => Promise<void>): void {
    this.balancer ??= import('./draft-balancer').then((module) => new module.DraftBalancer(this.workspace.settings, this.sessionDrafts))
    void this.balancer.then(act).catch(() => {
      this.balancer = null
      draft.balance = 'unavailable'
    })
  }

  /** A host connected: a read of a draft on it while it was away could not
   *  answer, so the drafts there that still have no Git ask again. */
  rereadStartTargets(serverId: string): void {
    for (const draft of this.sessionDrafts.values()) {
      if (runHost(draft.run) !== serverId) continue
      this.startTargetReads.delete(draft.id)
      this.readStartTarget(draft)
    }
  }

  /** Prompts being written that have no session and no tab. Keyed by the id the
   *  `draft` route carries; an entry is removed the moment it becomes a
   *  session, which is why nothing else ever lists one. */
  sessionDrafts = new SvelteMap<string, SessionDraft>()

  /** Drafts a page's docked composer is writing: no pane shows them, but the
   *  user is typing in them all the same. */
  readonly dockedDraftIds = new SvelteSet<string>()

  /** The drafts a pane is composing right now. A draft on screen is where the
   *  user is typing, not something they have set aside, so nothing lists it —
   *  moving the pane off it is the moment it becomes a draft they *have*. */
  get composingDraftIds(): Set<string> {
    const ids = new Set<string>()
    // A draft tab put away with another destination's strip is still one the
    // user is composing: it comes back when that destination does.
    const surfaces = [...this.workspace.router.panes.flatMap((pane) => pane.surfaces), ...this.workspace.router.storedSurfaces]
    for (const surface of surfaces) {
      if (surface.name === 'draft') ids.add(surface.params.draftId)
    }
    for (const draftId of this.dockedDraftIds) ids.add(draftId)
    return ids
  }

  /** Hand the leading pane back to the conversation when a draft is sitting in
   *  it. */
  leaveDraftInLead(): void {
    const pane = this.workspace.router.leadingPane
    if (this.workspace.router.destination.name !== 'draft') return
    this.releaseDraftIn(pane.id)
    this.workspace.router.navigate(CHAT_ROUTE)
  }

  /** Let go of the draft a pane is showing, before it shows something else. One
   *  that was never written in is dropped rather than left in the map — and in
   *  the persisted snapshot — with nothing listing it. One that was written in
   *  keeps its row in the sidebar's drafts, which is the way back to it.
   *
   *  `keepDraftId` is the draft the pane is about to show, so re-aiming a pane
   *  at what it already holds never drops it out from under itself. */
  private releaseDraftIn(paneId: PaneId, keepDraftId?: string): void {
    const pane = this.workspace.router.pane(paneId)
    const shown = pane ? activeSurface(pane) : null
    if (shown?.name !== 'draft' || shown.params.draftId === keepDraftId) return
    const draft = this.sessionDrafts.get(shown.params.draftId)
    if (!draft?.isEmpty || dictation.isMessageInFlight(`composer:${draft.id}`)) return
    this.dropDraft(draft.id)
    // A companion surface pointing at a dropped draft would render nothing.
    if (pane && pane !== this.workspace.router.leadingPane) {
      this.workspace.router.closeSurface(pane.activeSurfaceIndex)
    }
  }

  /** Which pane the focus is in, as a place a draft can open. */
  private get focusedTarget(): OpenTarget {
    return this.workspace.router.focusedPaneId === this.workspace.router.leadingPane.id ? 'leading' : 'companion'
  }

  /**
   * Open a prompt with nowhere to go yet, and point a pane at it. No session
   * and no tab exist until the first prompt is sent, so nothing lists it.
   */
  openSessionDraft(options: CreateTabOptions = {}, cwd?: string): SessionDraft {
    // Minted first: the draft the pane shows now is the source the new one
    // inherits its project from, and an empty one is dropped just below.
    const draft = this.createSessionDraft(options, cwd)
    // A pane already showing a draft lets go of it before the new one takes its
    // place. A written-in draft survives that — the sidebar lists it and can
    // bring it back — so several drafts can be open at once.
    if (!options.target) this.releaseDraftIn(this.workspace.router.focusedPaneId)
    this.workspace.router.navigate(
      { name: 'draft', params: { draftId: draft.id } },
      { via: options.via ?? 'click', target: options.target ?? this.focusedTarget },
    )
    // Boot seeds a draft so the workspace is never empty. Only a draft the user
    // asked for takes focus through the caller's reveal path.
    return draft
  }

  /** Mint a draft into the map without pointing any pane at it. The router's
   *  leading-pane home needs one this way: it is answering a close that is
   *  already placing the route, so navigating again would be a second move. */
  createSessionDraft(options: CreateTabOptions, cwd?: string): SessionDraft {
    const sourceId = options.sourceId ?? this.workspace.focusedSourceId ?? this.workspace.activeTabId
    const run = resolveNewRunConfig(this.workspace.defaultRunConfig, this.workspace.inheritedRunFor(sourceId), {
      freshTask: options.freshTask,
      workingDirectory: cwd,
      gitContext: options.gitContext,
      serverId: options.serverId,
      taskServerId: options.taskServerId,
    })
    // A new session (⌘N) keeps the focused session's project, model, and mode,
    // and starts in the project's main checkout. Its host is the focused one
    // while that host is up; when it is not, the run-on rule picks another
    // checkout of the project (docs/plans/project-model.md §6). New session in
    // task keeps everything.
    if (options.freshTask && !options.serverId && serversStore.readinessFor(runHost(run)).readiness !== 'ready') {
      this.workspace.opening.moveToRunOnHost(run)
    }
    const draft = this.newDraft(run)
    if (options.worktreeRequested) draft.moveTo(chooseStart(draft.run.location, { kind: 'new-worktree' }))
    draft.task = requestedTaskTarget(options, this.workspace.rootTaskIdFor(sourceId))
    draft.boundWorkId = options.workId ?? null
    this.sessionDrafts.set(draft.id, draft)
    this.readStartTarget(draft)
    if (options.freshTask && !options.serverId && !options.gitContext && !options.worktreeRequested && this.workspace.settings.hostBalancing.enabled) {
      const from = draft.run.location
      draft.balance = 'checking'
      this.balance(draft, (balancer) => balancer.check(draft, from))
    }
    return draft
  }

  /** Mint a draft for a page's docked composer. It counts as composed while
   *  docked, so no pane and no sidebar row claims it from under the page. */
  openDockedDraft(options: CreateTabOptions, cwd?: string): SessionDraft {
    const draft = this.createSessionDraft(options, cwd)
    this.dockedDraftIds.add(draft.id)
    return draft
  }

  /** The page let go of its docked composer. An empty draft goes; a written-in
   *  one stays, and the sidebar lists it as the way back to the words. */
  undockDraft(draftId: string): void {
    this.dockedDraftIds.delete(draftId)
    const draft = this.sessionDrafts.get(draftId)
    if (draft?.isEmpty && !dictation.isMessageInFlight(`composer:${draftId}`)) this.dropDraft(draftId)
  }

  /** Go back to a draft that was written in and left — what its sidebar row
   *  does. The pane it lands in lets go of whatever draft it was holding first,
   *  on the same rule every other route change uses. */
  openDraft(draftId: string, via: Via = 'click'): boolean {
    if (!this.sessionDrafts.has(draftId)) return false
    this.releaseDraftIn(this.workspace.router.focusedPaneId, draftId)
    this.workspace.router.navigate({ name: 'draft', params: { draftId } }, { via, target: this.focusedTarget })
    return true
  }

  /**
   * Turn a draft into a real session and mount its tab. The draft is dropped
   * the moment the session exists — there is only ever one of the two.
   */
  startSessionDraft(draftId: string, options: CreateTabOptions = {}): string | null {
    const draft = this.sessionDrafts.get(draftId)
    if (!draft) return null
    // A link to the draft keeps opening the same conversation after Send.
    const tabId = this.workspace.createSession(draft.spec, options, draftId)
    // The conversation keeps what the user opened beside its draft. A draft
    // sent in the background leaves its strip with the composer that stays.
    const sessionId = this.workspace.sessionFor(tabId)?.id
    if (sessionId && options.activate !== false) {
      this.workspace.router.carryStrip(`draft:${draftId}`, `session:${sessionId}`)
    }
    this.dropDraft(draftId)
    return tabId
  }

  /**
   * Send a draft without leaving the composer. The session starts in the
   * background — its tab mounts and the sidebar lists it, but nothing activates
   * and nothing takes the caret — and a fresh draft aimed at the same place
   * takes the pane the sent one held. That is the whole point: a run of prompts
   * fired one after another from one keyboard position, each starting its own
   * session, all of them working at once.
   *
   * Returns false when there is no draft or the send is refused, leaving the
   * pane where it is so the words are not lost.
   */
  startDraftInBackground(draftId: string, text: string, target: OpenTarget): boolean {
    const draft = this.sessionDrafts.get(draftId)
    if (!draft) return false
    const run = draft.run
    const boundWorkId = draft.boundWorkId
    const tabId = this.startSessionDraft(draftId, { activate: false, reveal: false, via: 'keybinding' })
    if (!tabId) return false
    const started = this.workspace.sessionFor(tabId)
    // Read the target back off the session rather than the draft: starting the
    // draft can change it (the task system switched off), and the next one in
    // the run must inherit what was sent.
    const task = started?.task ?? draft.task
    if (!this.workspace.dispatch.sendMessage(text, undefined, tabId)) return false
    // The draft's prompt object belongs to the started session now, and the
    // composer that sent it is about to clear whichever prompt its binding
    // resolves to — which, after the navigation below, is the new draft's. Clear
    // the sent text here so it is not left sitting in a background composer.
    if (started) started.prompt.text = ''

    const next = this.newDraft(run)
    // Every other new draft starts from app-level preferences, because it is a
    // new session started *from* somewhere else. This one is the same composing
    // act continued: the pane never moved, so the chips under it must not change
    // under the user between two presses.
    next.run.permissionMode = run.permissionMode
    next.run.modelConfig = { ...run.modelConfig }
    // Locations are replaced, never edited, so the two runs can share this one.
    next.moveTo(run.location)
    next.task = task
    next.boundWorkId = boundWorkId
    this.sessionDrafts.set(next.id, next)
    this.readStartTarget(next)
    this.workspace.router.navigate({ name: 'draft', params: { draftId: next.id } }, { via: 'keybinding', target, inPlace: true })
    toasts.success('Session started in the background')
    return true
  }

  /** Abandon a draft without starting anything, and close any pane that was
   *  composing it — a pane pointed at a draft that no longer exists renders
   *  nothing at all. A companion pane leaves the split; the leading pane rests
   *  on its home, which is a composer again when nothing has started. Returns
   *  what was discarded, so the surface that asked can offer it back. */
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

  /** The one way a draft leaves the map, so nothing keyed on it outlives it —
   *  a draft's project rail owns Git action state the same way a tab's does. */
  private dropDraft(draftId: string): void {
    dictation.releaseMessageConsumer(`composer:${draftId}`)
    this.sessionDrafts.delete(draftId)
    this.startTargetReads.delete(draftId)
    this.dockedDraftIds.delete(draftId)
    this.workspace.router.dropStrip(`draft:${draftId}`)
    disposeGitActions(draftId)
  }

  /** Rebuild the open drafts from the last snapshot, keeping their ids so the
   *  restored location's `draft/<id>` route still resolves. The host only seeds
   *  the shape; every field is then overwritten by what was saved. */
  restoreSessionDrafts(snapshot: { order: string[]; drafts: Record<string, SessionSpec> }): void {
    for (const draftId of snapshot.order) {
      const spec = snapshot.drafts[draftId]
      if (!spec) continue
      const draft = this.newDraft(undefined, draftId)
      draft.prompt = spec.prompt
      // Empty drafts are disposable UI state, not user work. Older snapshots
      // persisted the foreground empty composer and could therefore restore its
      // `draft/<id>` route over a real active session after reload.
      if (draft.isEmpty) continue
      draft.task = spec.task
      draft.boundWorkId = spec.boundWorkId ?? null
      draft.prReview = spec.prReview ?? null
      draft.applyRun(alignRunProvider({ ...spec.run, location: savedLocation(spec.run.location) }, this.workspace.defaultRunConfig.provider))
      this.sessionDrafts.set(draftId, draft)
      this.readStartTarget(draft)
    }
  }

  /** The plain shape the drafts persist as. */
  get sessionDraftsSnapshot(): PersistedSessionDrafts {
    // The same rule used when a pane leaves a draft: only words or attachments
    // make it durable. Persisting the empty foreground composer gives reload a
    // draft route with no user state to recover and hides the active session.
    const order = [...this.sessionDrafts.entries()]
      .filter(([, draft]) => !draft.isEmpty)
      .map(([draftId]) => draftId)
    return {
      version: 2,
      order,
      drafts: Object.fromEntries(order.flatMap((draftId) => {
        const draft = this.sessionDrafts.get(draftId)
        return draft ? [[draftId, $state.snapshot(draft.spec)]] : []
      })),
    }
  }
}
