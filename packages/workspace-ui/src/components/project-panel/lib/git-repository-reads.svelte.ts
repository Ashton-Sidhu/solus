import { untrack } from 'svelte'
import { taskFolderRootOf, type TaskFolder } from '@solus/contracts/codebases'
import { sameHostPath } from '@solus/contracts/host-path'

interface GitRepositoryReads {
  readonly active: boolean
  readonly serverId: string
  readonly pathsKey: string
  environment: { watchDetails(serverId: string, cwd: string): () => void }
}

interface DraftRepositoryReads {
  readonly active: boolean
  readonly codebaseId: string | null
  codebases: { watch(): () => void; watchMembers(codebaseId: string): () => void }
}

export function useDraftRepositoryReads(reads: DraftRepositoryReads): void {
  $effect(() => {
    const { codebaseId } = reads
    if (!reads.active || !codebaseId) return
    return untrack(() => {
      const stops = [reads.codebases.watch(), reads.codebases.watchMembers(codebaseId)]
      return () => { for (const stop of stops) stop() }
    })
  })
}

export function useGitRepositoryReads(reads: GitRepositoryReads): void {
  $effect(() => {
    if (!reads.active || !reads.pathsKey) return
    const { serverId } = reads
    const paths = reads.pathsKey.split('\n')
    return untrack(() => {
      const stops = paths.map((path) => reads.environment.watchDetails(serverId, path))
      return () => { for (const stop of stops) stop() }
    })
  })
}

interface TaskFolderRead {
  readonly active: boolean
  readonly path: string | null
  readonly foldersKey: string
  read(root: string): Promise<TaskFolder | null>
}

export function useTaskFolderRead(reads: TaskFolderRead): { readonly current: TaskFolder | null } {
  let answer = $state<{ root: string; taskFolder: TaskFolder | null } | null>(null)
  $effect(() => {
    const current = taskFolderRootOf(reads.path)
    void reads.foldersKey
    if (!reads.active || !current) return
    let isLive = true
    untrack(() => reads.read(current))
      .then((taskFolder) => { if (isLive) answer = { root: current, taskFolder } })
      .catch(() => { if (isLive) answer = { root: current, taskFolder: null } })
    return () => { isLive = false }
  })
  return {
    get current() {
      const root = taskFolderRootOf(reads.path)
      return answer && root && sameHostPath(answer.root, root) ? answer.taskFolder : null
    },
  }
}
