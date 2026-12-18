import { untrack } from 'svelte'
import { taskFolderRootOf, type TaskFolder } from '@solus/contracts/projects'
import { sessionGitRepositories } from '@solus/client-core/git-repositories'
import type { RunConfig, Session } from '@solus/contracts/types'
import { getSessionEnvironmentStore, getWorkspaceContext, projectsStore } from '../../../contexts'
import { isDispatch, projectIdOf, projectRoot } from '../../../contexts/workspace/run-location'
import { hasSessionStarted } from '../../../lib/sessionUtils'
import { memberFoldersOn } from './git-repositories'

interface GitRepositoryReads {
  readonly active: boolean
  readonly serverId: string
  readonly pathsKey: string
  environment: { watchDetails(serverId: string, cwd: string): () => void }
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

export function useGitRepositories(input: {
  readonly active: boolean
  readonly run: RunConfig | undefined
  readonly session: Session | undefined
}) {
  const workspace = getWorkspaceContext()
  const environments = getSessionEnvironmentStore()
  const active = $derived(!!input.run && input.active)
  const environment = $derived(input.run ? environments.environmentFor(input.run) : null)
  const serverId = $derived(input.run ? workspace.serverIdForRun(input.run) : null)
  const folders = $derived(hasSessionStarted(input.session) ? input.session?.sessionFolders ?? [] : null)
  const draftProjectId = $derived(folders === null ? projectIdOf(input.run) : null)
  const root = $derived(folders !== null ? taskFolderRootOf(environment?.cwd) : null)
  const foldersKey = $derived(folders?.map((folder) => folder.path).join('\n'))
  let answer = $state.raw<{ serverId: string; root: string; taskFolder: TaskFolder | null } | null>(null)

  $effect(() => {
    if (active && draftProjectId) return untrack(() => projectsStore.watch())
  })

  $effect(() => {
    if (!active || !root || !serverId) return
    void foldersKey
    const host = serverId
    const path = root
    let isLive = true
    untrack(() => workspace.apiForRun(input.run).taskFolderOf(path))
      .then((taskFolder) => { if (isLive) answer = { serverId: host, root: path, taskFolder } })
      .catch(() => { if (isLive) answer = null })
    return () => { isLive = false }
  })

  const rows = $derived.by(() => {
    if (!environment?.cwd || !serverId) return []
    const { cwd, repoRoot } = environment
    return sessionGitRepositories({
      working: {
        path: cwd,
        repositoryPath: repoRoot,
        projectPath: isDispatch(input.run) ? repoRoot ?? cwd : projectRoot(input.run),
      },
      sessionFolders: folders,
      members: draftProjectId ? memberFoldersOn(projectsStore.membersOf(draftProjectId), serverId) : [],
      taskFolder: answer?.serverId === serverId && answer.root === root ? answer.taskFolder : null,
    })
  })
  return { get rows() { return rows } }
}
