import { untrack } from 'svelte'

interface EnvironmentFolderReads {
  readonly active: boolean
  readonly serverId: string
  readonly codebaseId: string | null
  readonly treeSessionId: string | null
  codebases: { watch(): () => void; watchMembers(codebaseId: string): () => void }
  sessionTree: { retain(serverId: string, sessionId: string): () => void }
}

export function useEnvironmentFolderReads(reads: EnvironmentFolderReads): void {
  $effect(() => {
    if (reads.active && reads.codebaseId) return untrack(() => reads.codebases.watch())
  })

  $effect(() => {
    const { codebaseId } = reads
    if (reads.active && codebaseId) return untrack(() => reads.codebases.watchMembers(codebaseId))
  })

  $effect(() => {
    const { serverId, treeSessionId } = reads
    if (reads.active && treeSessionId) return untrack(() => reads.sessionTree.retain(serverId, treeSessionId))
  })
}
