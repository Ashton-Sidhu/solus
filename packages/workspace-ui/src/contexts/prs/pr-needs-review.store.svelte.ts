



import type { HostApi } from '@solus/client-core/host-api'
import type { PullRequest } from '@solus/contracts/providers'
import { projectScopeOf, type IpcContext } from '@solus/contracts/types'
import { untrack } from 'svelte'
import { SvelteMap } from 'svelte/reactivity'
import { projectPrsKey } from './project-prs.svelte'
import type { PrsStore } from './prs.store.svelte'

interface ShowingWorkspace {
  readonly ctx: IpcContext
  serverIdForContextOrNull(ctx: IpcContext): string | null
  apiForContext(ctx: IpcContext): HostApi
}

export class PrNeedsReviewStore {
  private readonly byProject = new SvelteMap<string, number[]>()

  constructor(private readonly prs: PrsStore) {
    prs.onChange((change, projects) => {
      if (!change.needsReview) return
      for (const project of projects) this.byProject.set(project.key, change.needsReview)
    })
  }

  itemsFor(serverId: string, ctx: IpcContext): PullRequest[] {
    const project = this.prs.at(serverId, projectScopeOf(ctx.session))
    const numbers = this.byProject.get(projectPrsKey(serverId, ctx)) ?? []
    return numbers.flatMap((number) => {
      const pr = project?.prFor(number)
      return pr && pr.state === 'open' ? [pr] : []
    })
  }

  countFor(serverId: string, ctx: IpcContext): number {
    return this.itemsFor(serverId, ctx).length
  }

  wantShown(workspace: ShowingWorkspace): (() => void) | undefined {
    const ctx = workspace.ctx
    const serverId = workspace.serverIdForContextOrNull(ctx)
    if (!serverId || !projectScopeOf(ctx.session)) return
    return untrack(() => this.prs.want(workspace.apiForContext(ctx), serverId, ctx, [{ kind: 'needs-review' }]))
  }
}
