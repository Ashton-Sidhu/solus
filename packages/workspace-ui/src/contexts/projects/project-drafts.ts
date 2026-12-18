import { repositoryKeyFromRemoteUrl } from '@solus/contracts/repository-key'
import type { ProjectRepository, ProjectVisibility } from '@solus/contracts/shared-projects'

export function repositoryFromUrl(url: string): ProjectRepository | null {
  const repositoryKey = repositoryKeyFromRemoteUrl(url)
  if (!repositoryKey) return null
  const name = repositoryKey.split('/').at(-1) ?? repositoryKey
  return { repositoryKey, name, defaultBranch: null }
}

export type ShareChoice = { kind: 'only-me' } | { kind: 'team'; teamId: string } | { kind: 'everyone' }

export interface ProjectAudience {
  visibility: ProjectVisibility
  teamId: string | null
}

export function visibilityOf(choice: ShareChoice): ProjectAudience {
  if (choice.kind === 'team') return { visibility: 'team', teamId: choice.teamId }
  if (choice.kind === 'everyone') return { visibility: 'organization', teamId: null }
  return { visibility: 'private', teamId: null }
}

export function usersLabel(visibility: ProjectVisibility | null, teamName: string | null, organizationName: string): string {
  if (visibility === 'team') return teamName ?? 'One team'
  if (visibility === 'organization') return `Everyone at ${organizationName}`
  return 'Only you'
}

export function editorsLabel(visibility: ProjectVisibility | null, isShared: boolean, teamName: string | null): string {
  if (!isShared) return 'Only you'
  if (visibility === 'team' && teamName) return `${teamName}, its maker, and organization admins`
  return 'Its maker and organization admins'
}
