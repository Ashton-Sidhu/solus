import { onMount } from 'svelte'
import { serverConnections } from '@solus/client-core/server-connections'
import { worktreeProjectRoot, type GitCheckout, type IpcContext } from '@solus/contracts/types'
import type { PullRequest } from '@solus/contracts/providers'
import type { PullRequestsContext } from '../../../contexts/prs/pull-requests.context.svelte'
import { checkoutGit, checkoutPlace, runHost } from '../../../contexts/workspace/run-location'
import type { WorkspaceContext } from '../../../contexts/workspace/workspace.context.svelte'
import { toasts } from '../../../lib/toasts'
import type { Command } from '../../command-palette/lib/commands'
import { GitPullRequestIcon } from '../../ui/octicons'

export const REVIEW_PR_PAGE = { id: 'review-pr', title: 'Review PR' }

const REVIEW_PR_EVENT = 'solus:review-pr'

export interface ReviewPrRequest {
  tabId?: string
  cwd?: string | null
  checkout?: GitCheckout | null
}

export interface PaletteGitTarget {
  tabId: string
  ctx: IpcContext
  projectRoot: string | null
}

export function requestPrReview(request: ReviewPrRequest): void {
  window.dispatchEvent(new CustomEvent<ReviewPrRequest>(REVIEW_PR_EVENT, { detail: request }))
}

export class ReviewPrPalette {
  target = $state.raw<PaletteGitTarget | null>(null)
  private pullRequests = $state.raw<PullRequest[]>([])
  private loadedRoot: string | null = null
  private readSequence = 0

  readonly projectRoot = $derived.by(() => {
    if (this.target) return this.target.projectRoot
    return this.projectRootOf(this.workspace.activeTabId)
  })

  readonly serverId = $derived.by(() => this.target
    ? this.workspace.serverIdFor(this.target.tabId)
    : runHost(this.workspace.activeSession?.run) ?? this.workspace.fallbackServerId)

  readonly command = $derived.by<Command | null>(() => {
    if (!this.target && !this.workspace.environment.environmentFor(this.workspace.activeSession?.run).checkout) return null
    const ctx = this.target?.ctx
    const serverId = serverConnections.resolveId(this.serverId)
    return {
      id: REVIEW_PR_PAGE.id,
      label: 'Review PR…',
      group: 'Git',
      icon: GitPullRequestIcon,
      keywords: ['git', 'pull request', 'pr', 'github', 'review'],
      children: this.pullRequests.map((pr) => ({
        id: `pr:${pr.number}`,
        label: pr.title,
        group: 'Pull requests',
        icon: GitPullRequestIcon,
        hint: `#${pr.number}`,
        keywords: ['pr', 'pull request', 'review', String(pr.number), pr.author],
        run: () => void this.workspace.prReview.openPullRequest(pr, { ctx, serverId, via: 'palette' }),
      })),
    }
  })

  constructor(
    private readonly workspace: WorkspaceContext,
    private readonly projects: PullRequestsContext['projects'],
  ) {}

  private projectRootOf(tabId: string): string | null {
    const run = this.workspace.sessionFor(tabId)?.run
    const directory = checkoutGit(run)?.repoRoot ?? checkoutPlace(run)?.path
    return directory && directory !== '~' ? worktreeProjectRoot(directory) : null
  }

  followRequests(open: (page: typeof REVIEW_PR_PAGE, target: PaletteGitTarget) => void): void {
    onMount(() => {
      const handler = (event: Event) => {
        if (!(event instanceof CustomEvent)) return
        const { tabId = this.workspace.activeTabId, cwd, checkout }: ReviewPrRequest = event.detail
        open(REVIEW_PR_PAGE, {
          tabId,
          ctx: cwd ? this.workspace.ctxForEnvironment(cwd, checkout ?? null, tabId) : this.workspace.ctxFor(tabId),
          projectRoot: cwd ? (cwd === '~' ? null : worktreeProjectRoot(cwd)) : this.projectRootOf(tabId),
        })
      }
      window.addEventListener(REVIEW_PR_EVENT, handler)
      return () => window.removeEventListener(REVIEW_PR_EVENT, handler)
    })
  }

  async load(): Promise<void> {
    const read = ++this.readSequence
    const { projectRoot, target } = this
    if (projectRoot !== this.loadedRoot) this.pullRequests = []
    this.loadedRoot = projectRoot
    if (!projectRoot) return
    const ctx = target?.ctx ?? this.workspace.ctx
    const serverId = serverConnections.resolveId(this.serverId)
    try {
      const { items } = await this.projects.get(serverConnections.apiFor(serverId), serverId, ctx).query({ state: 'open' })
      if (read === this.readSequence) this.pullRequests = items
    } catch (error) {
      if (read !== this.readSequence) return
      this.pullRequests = []
      if (target) toasts.error("Couldn't load pull requests", { description: error instanceof Error ? error.message : String(error) })
    }
  }
}
