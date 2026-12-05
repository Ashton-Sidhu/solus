import { untrack } from 'svelte'
import { SvelteMap } from 'svelte/reactivity'
import type { WorkspaceContext } from '../../../contexts'
import type { SessionEnvironmentStore } from '../../../contexts/git/session-environment.store.svelte'
import { branchGuideIdentity, reviewGuideStore } from '../review-guide.store.svelte'

const shownSources = new SvelteMap<string, number>()

export function showBranchReviewGuide(sourceId: string): () => void {
  untrack(() => shownSources.set(sourceId, (shownSources.get(sourceId) ?? 0) + 1))
  return () => untrack(() => {
    const remaining = (shownSources.get(sourceId) ?? 1) - 1
    if (remaining > 0) shownSources.set(sourceId, remaining)
    else shownSources.delete(sourceId)
  })
}

export function trackBranchReviewGuides(
  workspace: Pick<WorkspaceContext, 'runFor' | 'apiFor' | 'serverIdFor' | 'ctxForEnvironment'>,
  environmentStore: Pick<SessionEnvironmentStore, 'environmentFor'>,
): void {
  const probedGuides = new Set<string>()
  $effect(() => {
    for (const sourceId of shownSources.keys()) {
      const environment = environmentStore.environmentFor(workspace.runFor(sourceId))
      const { cwd } = environment
      if (!cwd || !environment.repoRoot || !environment.branch) continue
      const probeKey = `${untrack(() => workspace.serverIdFor(sourceId))}::${environment.repoRoot}::${environment.branch}`
      if (probedGuides.has(probeKey)) continue
      probedGuides.add(probeKey)
      untrack(() => {
        const identity = branchGuideIdentity(environment)
        if (!identity) return
        void reviewGuideStore.load(
          workspace.apiFor(sourceId),
          workspace.serverIdFor(sourceId),
          workspace.ctxForEnvironment(cwd, environment.checkout, sourceId),
          identity,
          'branch',
        )
      })
    }
  })
}
