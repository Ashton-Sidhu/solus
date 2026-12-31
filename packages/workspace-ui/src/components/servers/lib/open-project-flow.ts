import type { ProjectRepository } from '@solus/contracts/shared-projects'
import type { CreatedProject } from '../../../contexts/projects/projects.store.svelte'
import type { ProjectRef } from '../../../contexts/projects/project-catalog'

export type ProjectSource = 'local' | 'new' | 'palette'

export type OpenProjectStep = 'projects' | 'home' | 'browse' | 'new' | 'cloning'

export type BrowsePurpose = 'folder' | 'clone-parent' | 'project-parent'

export type FolderOutcome = 'opened' | 'cloned'

export interface HostOption {
  id: string
  label: string
  local: boolean
}

export interface ChosenFolder {
  serverId: string
  hostLabel: string
  hostIsLocal: boolean
  path: string
  outcome: FolderOutcome
  pushNote: string | null
}

export interface FolderRequest {
  target: string
  onlyServerId?: string
  onFolder: (path: string, serverId: string) => void
  onRepository?: (repository: ProjectRepository) => void
  onDismissed?: () => void
}

export interface OpenProjectRequest {
  tabId?: string
  serverId?: string
  source?: ProjectSource
  movesSource?: boolean
  onProjectOpened?: (project: ProjectRef) => void
  onProjectCreated?: (created: CreatedProject) => void
  onDismissed?: () => void
  folder?: FolderRequest
}

export function requestOpenProject(request: OpenProjectRequest): void {
  window.dispatchEvent(new CustomEvent<OpenProjectRequest>('solus:open-project', { detail: request }))
}
