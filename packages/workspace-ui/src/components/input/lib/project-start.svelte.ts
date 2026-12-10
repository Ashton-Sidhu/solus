import { onMount, untrack } from 'svelte'
import type { Project } from '@solus/contracts/projects'
import type { Place, RunConfig, RunLocation } from '@solus/contracts/types'
import { isChat } from '@solus/contracts/chat'
import type { ProjectHost } from '../../../contexts/projects/project-copies.svelte'
import { checkoutPlace, chooseProject, projectIdOf, isDispatch, pendingClone, projectHome, refusesProject } from '../../../contexts/workspace/run-location'
import { automaticProject } from './project-choice'
import type { ProjectDecisions } from './project-selection'

interface ProjectStartReads {
  readonly sourceId: string
  readonly run: RunConfig | undefined
  readonly isStarted: boolean
  store: {
    readonly hosts: readonly Pick<ProjectHost, 'serverId' | 'status'>[]
    watch(): () => void
    refreshMembers(projectId: string): Promise<void>
    isDeleted(projectId: string): boolean
    projectsOfFolder(folder: Place): Project[]
  }
  decisions: Pick<ProjectDecisions, 'isDecided' | 'note'>
  applyLocation(next: RunLocation): void
  readonly needsBaseBranch: boolean
  openStartControl(): void
}

function decidableFolder(run: RunConfig | undefined, isStarted: boolean): Place | null {
  if (!run || isStarted || pendingClone(run) || refusesProject(run)) return null
  const folder = isDispatch(run) ? projectHome(run) : checkoutPlace(run)
  return folder && folder.path && folder.path !== '~' && !isChat(folder.path) ? folder : null
}

export function useProjectStart(reads: ProjectStartReads): void {
  $effect(() => untrack(() => reads.store.watch()))

  onMount(() => {
    const projectId = projectIdOf(reads.run)
    if (projectId) void reads.store.refreshMembers(projectId)
  })

  $effect(() => {
    const { run } = reads
    const projectId = projectIdOf(run)
    if (!run || !projectId || !reads.store.isDeleted(projectId)) return
    untrack(() => reads.applyLocation(chooseProject(run.location, null)))
  })

  $effect(() => {
    const { run, sourceId } = reads
    const folder = decidableFolder(run, reads.isStarted)
    if (!run || !folder || reads.decisions.isDecided(sourceId, folder)) return
    const isHostRead = reads.store.hosts.some((host) => host.serverId === folder.serverId && host.status === 'ready')
    const choice = automaticProject(projectIdOf(run), isHostRead ? reads.store.projectsOfFolder(folder) : null)
    if (choice === undefined) return
    untrack(() => {
      reads.decisions.note(sourceId, folder)
      if (choice) reads.applyLocation(chooseProject(run.location, choice))
    })
  })

  let neededBaseBranch: boolean | null = null
  $effect(() => {
    const needsBaseBranch = reads.needsBaseBranch
    if (needsBaseBranch && neededBaseBranch === false) untrack(() => reads.openStartControl())
    neededBaseBranch = needsBaseBranch
  })
}
