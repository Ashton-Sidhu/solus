import { untrack } from 'svelte'

interface EnvironmentFolderReads {
  readonly active: boolean
  readonly serverId: string
  readonly projectId: string | null
  readonly treeSessionId: string | null
  projects: { watch(): () => void }
  sessionTree: { retain(serverId: string, sessionId: string): () => void }
}

export function useEnvironmentFolderReads(reads: EnvironmentFolderReads): void {
  $effect(() => {
    if (reads.active && reads.projectId) return untrack(() => reads.projects.watch())
  })

  $effect(() => {
    const { serverId, treeSessionId } = reads
    if (reads.active && treeSessionId) return untrack(() => reads.sessionTree.retain(serverId, treeSessionId))
  })
}
