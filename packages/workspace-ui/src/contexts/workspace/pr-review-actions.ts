import type { IpcContext, PrReviewContext, RunConfig } from '@solus/contracts/types'
import { parseGitHubPullRequestUrl, type PrReviewTarget, type PullRequest } from '@solus/contracts/providers'
import type { Via } from '@solus/contracts/analytics-events'
import { buildConflictResolutionPrompt, buildConflictResolverCard, buildConflictResolverErrorCard } from '../../lib/pr-conflict-resolution'
import { buildPrCheckoutCard } from '../../lib/pr-checkout-card'
import type { PrReviewTab } from '../prs/pr-view.svelte'
import { prSurfaceError } from '../../components/prs/lib/pr-surface-error'
import { toasts } from '../../lib/toasts'
import { type OpenTarget } from './routing/location'
import { type RouteRef } from './routing/route-registry'
import { SessionDraft } from './session-draft.svelte'
import { uuid } from '@solus/contracts/uuid'
import { projectScopeOf, worktreeProjectRoot } from '@solus/contracts/types'
import { repositoryKeyOf } from '@solus/contracts/repository-key'
import { track } from '../../lib/analytics'
import { requestInputFocus } from '../../lib/inputFocus'
import { serverConnections } from '@solus/client-core/server-connections'
import { localApi } from '@solus/client-core/local-api'
import { prReviewGitCheckout } from './pr-review-checkout'
import { repositoryContext } from '../prs/linked-pr'
import type { PullRequestOpenTarget, WorkspaceContext } from './workspace.context.svelte'
import { checkoutGit, checkoutPlace, folderLocation, runHost } from './run-location'

type PrReviewActionsWorkspace = Pick<WorkspaceContext,
  | 'activeSession'
  | 'apiForContext'
  | 'createTab'
  | 'ctx'
  | 'ctxForDirectory'
  | 'dispatch'
  | 'drafts'
  | 'fallbackServerId'
  | 'openPrs'
  | 'pullRequests'
  | 'router'
  | 'serverIdForContext'
  | 'sessionFor'
  | 'sessions'
  | 'showPage'
>

export class PrReviewActions {
  constructor(private readonly workspace: PrReviewActionsWorkspace) {}

  async openReviewMode(
    items: Array<Pick<PullRequest, 'number'>>,
    ctx: IpcContext = this.workspace.ctx,
    serverId = this.workspace.serverIdForContext(ctx),
  ): Promise<void> {
    this.workspace.pullRequests.view.beginReviewMode(items.map((item) => item.number), ctx, serverId)
    this.workspace.showPage({ name: 'reviewMode', params: {} }, 'click', 'review')
  }

  async startConflictResolverSession(
    pr: { number: number; title: string },
    opts: { ctx?: IpcContext } = {},
  ): Promise<void> {
    const actionCtx = opts.ctx ?? this.workspace.ctx
    const activeFolder = checkoutPlace(this.workspace.activeSession?.run)?.path
    const placeholderDir = actionCtx.session.projectPath
      ?? actionCtx.session.workingDirectory
      ?? checkoutGit(this.workspace.activeSession?.run)?.repoRoot
      ?? (activeFolder && activeFolder !== '~' ? worktreeProjectRoot(activeFolder) : undefined)
    const tabId = await this.workspace.createTab(placeholderDir)
    const session = this.workspace.sessionFor(tabId)
    if (!session) return
    if (session) session.title = `Resolve #${pr.number}`
    session.statusCard = buildConflictResolverCard(pr.number, 'worktree')

    const promptMsgId = uuid()
    session.messages.push({
      id: promptMsgId,
      clientPromptId: promptMsgId,
      role: 'user',
      content: buildConflictResolutionPrompt({ number: pr.number, title: pr.title }),
      timestamp: Date.now(),
    })
    session.status = 'connecting'
    session.progress = null
    const abandonPrompt = () => {
      const idx = session.messages.findIndex((m) => m.id === promptMsgId)
      if (idx >= 0) session.messages.splice(idx, 1)
      session.status = 'idle'
    }

    session.statusCard = buildConflictResolverCard(pr.number, 'merge')
    const prepared = await this.workspace.apiForContext(actionCtx).prPrepareConflictResolution(actionCtx, pr.number).catch((err) => ({
      success: false as const,
      error: err instanceof Error ? err.message : String(err),
    }))
    if (!prepared.success || !prepared.review) {
      abandonPrompt()
      session.statusCard = buildConflictResolverErrorCard(
        pr.number,
        prepared.error ?? 'The conflict-resolution worktree could not be prepared.',
      )
      return
    }

    const review = prepared.review
    session.run.location = folderLocation(
      { serverId: runHost(session.run), path: worktreeProjectRoot(review.worktreePath) },
      { git: prReviewGitCheckout(review) },
    )
    session.run.permissionMode = 'full-access'
    session.prReview = review
    session.statusCard = buildConflictResolverCard(pr.number, 'session')
    const prompt = buildConflictResolutionPrompt({
      number: review.number,
      title: review.title,
      baseRef: review.baseRef,
      headRef: prepared.headRef,
      conflictFiles: prepared.conflictFiles,
    })
    const promptMsg = session.messages.find((m) => m.id === promptMsgId)
    if (promptMsg) promptMsg.content = prompt
    this.workspace.dispatch.promptTab(tabId, { prompt, displayPrompt: prompt, clientPromptId: promptMsgId })
    requestInputFocus()
  }

  private prReviewRef(
    number: number,
    title: string | undefined,
    ctx: IpcContext,
    serverId: string,
    expectedRepo?: RouteRef<'prReview'>['params']['expectedRepo'],
  ): RouteRef<'prReview'> {
    return {
      name: 'prReview',
      params: {
        number,
        title,
        cwd: projectScopeOf(ctx.session) || undefined,
        serverId,
        expectedRepo,
      },
    }
  }

  private prReviewPlan(
    target: PullRequestOpenTarget,
    opts: { ctx?: IpcContext; serverId?: string },
  ) {
    const callerCtx = opts.ctx ?? this.workspace.ctx
    const serverId = opts.serverId ?? this.workspace.serverIdForContext(callerCtx)
    const api = opts.serverId ? serverConnections.apiFor(opts.serverId) : this.workspace.apiForContext(callerCtx)
    const namedRepo = target.expectedRepo
      ?? target.baseRepo
      ?? (target.url ? parseGitHubPullRequestUrl(target.url)?.baseRepo : undefined)
    const ctx = namedRepo
      ? this.scopeOfRepository(repositoryKeyOf(namedRepo), callerCtx, serverId, !!opts.ctx)
      : callerCtx
    const cachedPr = this.workspace.pullRequests.projects.at(serverId, projectScopeOf(ctx.session))?.prFor(target.number) ?? null
    const expectedRepo = namedRepo ?? cachedPr?.baseRepo
    const externalFallbackUrl = target.url?.trim() || cachedPr?.url
    return {
      ctx,
      serverId,
      api,
      externalFallbackUrl,
      ref: this.prReviewRef(target.number, target.title ?? cachedPr?.title, ctx, serverId, expectedRepo),
    }
  }

  private scopeOfRepository(repository: string, callerCtx: IpcContext, serverId: string, callerNamedProject: boolean): IpcContext {
    const projects = this.workspace.pullRequests.projects
    const callerRepository = projects.at(serverId, projectScopeOf(callerCtx.session))?.repositoryKey ?? null
    if (callerRepository === repository) return callerCtx
    const reading = projects.projectsReading(serverId, repository)
    const project = reading.find((candidate) => candidate.checkoutContext) ?? reading[0]
    if (project) return project.hostContext
    if (callerNamedProject && callerRepository === null) return callerCtx
    return repositoryContext(callerCtx, repository)
  }

  async openPullRequest(
    target: PullRequestOpenTarget,
    opts: {
      ctx?: IpcContext
      via?: Via
      serverId?: string
      tab?: PrReviewTab
    } = {},
  ): Promise<void> {
    const { ctx, serverId, api, ref, externalFallbackUrl } = this.prReviewPlan(target, opts)
    const number = target.number
    const tab = opts.tab ?? 'activity'
    this.workspace.pullRequests.view.tab = tab
    this.workspace.router.navigate(ref, { via: opts.via })
    track('surface_viewed', { surface: 'pr_review', via: opts.via })
    if (tab === 'activity') {
      this.workspace.pullRequests.projects.get(api, serverId, ctx).get(number).prefetchActivity()
    }
    try {
      await this.workspace.router.resolve(ref, {
        api,
        ipc: (cwd) => (cwd ? this.workspace.ctxForDirectory(cwd) : ctx),
      })
    } catch (err) {
      if (prSurfaceError(err).kind === 'github-auth') return
      this.workspace.router.dropResolved(ref)
      this.workspace.router.closeSurfacesWhere((surface) => surface.name === 'prReview' && surface.params.number === number)
      if (externalFallbackUrl) {
        void localApi.openExternal(externalFallbackUrl)
        return
      }
      toasts.error(`Couldn't open PR #${number}`, {
        description: err instanceof Error ? err.message : String(err),
      })
    }
  }

  warmPullRequest(target: PullRequestOpenTarget, opts: { ctx?: IpcContext; serverId?: string } = {}): void {
    const { ctx, api, ref } = this.prReviewPlan(target, opts)
    void this.workspace.router.resolve(ref, {
      api,
      ipc: (cwd) => (cwd ? this.workspace.ctxForDirectory(cwd) : ctx),
    }).catch(() => {})
  }

  async preparePrReview(number: number, opts: { ctx?: IpcContext; serverId?: string } = {}): Promise<{ pr: PrReviewTarget }> {
    const ctx = opts.ctx ?? this.workspace.ctx
    const api = opts.serverId ? serverConnections.apiFor(opts.serverId) : this.workspace.apiForContext(ctx)
    const serverId = opts.serverId ?? this.workspace.serverIdForContext(ctx)
    const pr = await this.workspace.pullRequests.projects.get(api, serverId, ctx).get(number).openReview()
    return { pr }
  }

  openPrReviewDraft(
    pr: PrReviewContext,
    opts: {
      prompt?: string
      serverId?: string
      target?: OpenTarget
      task: 'new' | 'none'
    },
  ): SessionDraft {
    const serverId = opts.serverId ?? this.workspace.router.params('prReview')?.serverId ?? this.workspace.fallbackServerId
    const workingDirectory = worktreeProjectRoot(pr.worktreePath)
    const gitContext = prReviewGitCheckout(pr)
    const draft = this.workspace.drafts.openSessionDraft(
      {
        target: opts.target,
        freshTask: opts.task === 'new',
        withoutTask: opts.task === 'none',
        gitContext,
        serverId,
        via: 'click',
      },
      workingDirectory,
    )
    this.aimAtPrCheckout(draft, pr, serverId)
    if (opts.prompt) draft.prompt.text = opts.prompt
    return draft
  }

  aimAtPrCheckout(target: { run: RunConfig; prReview: PrReviewContext | null }, pr: PrReviewContext, serverId: string): void {
    target.run.location = folderLocation(
      { serverId, path: worktreeProjectRoot(pr.worktreePath) },
      { git: prReviewGitCheckout(pr) },
    )
    target.run.permissionMode = 'full-access'
    target.prReview = pr
  }

  async sendAfterPrCheckout(
    tabId: string,
    prompt: string,
    pr: { number: number; serverId: string; prepare: () => Promise<PrReviewContext> },
  ): Promise<void> {
    const session = this.workspace.sessionFor(tabId)
    if (!session) return
    session.status = 'connecting'
    session.currentTurnStartedAt = Date.now()
    session.statusCard = buildPrCheckoutCard(pr.number, 'checkout')
    const returnPrompt = () => {
      if (!session.prompt.text) session.prompt.text = prompt
    }
    try {
      const review = await pr.prepare()
      if (this.workspace.sessionFor(tabId) !== session) return
      if (session.status !== 'connecting') {
        session.statusCard = null
        returnPrompt()
        return
      }
      this.aimAtPrCheckout(session, review, pr.serverId)
      session.statusCard = buildPrCheckoutCard(pr.number, 'ready')
      session.status = 'idle'
      if (!this.workspace.dispatch.sendMessage(prompt, undefined, tabId)) returnPrompt()
    } catch (error) {
      if (this.workspace.sessionFor(tabId) !== session) return
      session.status = 'idle'
      session.currentTurnStartedAt = null
      session.statusCard = buildPrCheckoutCard(
        pr.number,
        'checkout',
        error instanceof Error ? error.message : String(error),
      )
      returnPrompt()
      requestInputFocus({ tabId })
    }
  }

  openPrDiff(number: number, ctx: IpcContext = this.workspace.ctx): void {
    this.workspace.router.navigate({
      name: 'prDiff',
      params: {
        number,
        cwd: projectScopeOf(ctx.session) || undefined,
        serverId: runHost(this.workspace.sessions.byId[ctx.session.sessionId]?.run),
      },
    })
  }

  closePrDiff(): void {
    this.workspace.router.close('prDiff')
  }

  exitPrReview(): void {
    this.workspace.router.close('prDiff')
    this.workspace.router.close('prReview')
  }
}
