import type { CodebaseFolderScan, CodebaseRoot } from '@solus/contracts/codebases'
import { repositoryKeyFromRemoteUrl } from '@solus/contracts/repository-key'
import type { ProjectRepository, ProjectTeam, ProjectVisibility, SharedProject, SharedProjectDraft } from '@solus/contracts/shared-projects'
import { rootFor } from '@solus/client-core/codebases'

export function sharedDraftOf(project: SharedProject): SharedProjectDraft {
  const draft: SharedProjectDraft = {
    name: project.name,
    description: project.description,
    visibility: project.visibility,
    teamId: project.teamId,
    repositories: project.repositories.map((repository) => ({ ...repository })),
    setup: structuredClone(project.setup),
  }
  if (project.badge) draft.badge = structuredClone(project.badge)
  return draft
}

export function repositoryFromUrl(url: string): ProjectRepository | null {
  const repositoryKey = repositoryKeyFromRemoteUrl(url)
  if (!repositoryKey) return null
  const name = repositoryKey.split('/').at(-1) ?? repositoryKey
  return { repositoryKey, name, defaultBranch: null }
}

export function scannedRepositoryKey(scan: Pick<CodebaseFolderScan, 'path' | 'state' | 'members'>): string | null {
  if (scan.state !== 'git') return null
  return scan.members.find((member) => !member.discovered && member.repositoryKey)?.repositoryKey ?? null
}

export function scannedRoot(installationId: string, scan: Pick<CodebaseFolderScan, 'path' | 'state' | 'members'>): CodebaseRoot {
  const root = rootFor(installationId, scan)
  const repositoryKey = scannedRepositoryKey(scan)
  return repositoryKey ? { ...root, repositoryKey } : root
}

export function repositoryOfRoot(root: CodebaseRoot): ProjectRepository | null {
  return root.repositoryKey ? { repositoryKey: root.repositoryKey, name: root.name, defaultBranch: null } : null
}

export function withRepository(repositories: readonly ProjectRepository[], repository: ProjectRepository): ProjectRepository[] {
  const key = repository.repositoryKey.toLowerCase()
  return repositories.some((held) => held.repositoryKey.toLowerCase() === key) ? [...repositories] : [...repositories, repository]
}

export function withoutRepository(repositories: readonly ProjectRepository[], repositoryKey: string): ProjectRepository[] {
  const key = repositoryKey.toLowerCase()
  return repositories.filter((held) => held.repositoryKey.toLowerCase() !== key)
}

export type ShareChoice = { kind: 'only-me' } | { kind: 'team'; teamId: string } | { kind: 'everyone' }

export function defaultShareChoice(teams: readonly ProjectTeam[], canShare: boolean): ShareChoice {
  if (!canShare) return { kind: 'only-me' }
  const team = teams.find((candidate) => candidate.isMember)
  return team ? { kind: 'team', teamId: team.id } : { kind: 'everyone' }
}

export interface ProjectAudience {
  visibility: ProjectVisibility
  teamId: string | null
}

export function visibilityOf(choice: ShareChoice): ProjectAudience {
  if (choice.kind === 'team') return { visibility: 'team', teamId: choice.teamId }
  if (choice.kind === 'everyone') return { visibility: 'organization', teamId: null }
  return { visibility: 'private', teamId: null }
}

export function usersSentence(visibility: ProjectVisibility | null, teamName: string | null, organizationName: string): string {
  if (visibility === 'team') return `${teamName ?? 'One team'} can use this project.`
  if (visibility === 'organization') return `Everyone in ${organizationName} can use this project.`
  return 'Only you can use this project.'
}

export function editorsSentence(visibility: ProjectVisibility | null, isShared: boolean, teamName: string | null): string {
  if (!isShared) return 'Only you can edit it.'
  const owners = visibility === 'team' && teamName ? `${teamName}, the person who made it,` : 'The person who made it'
  return `${owners} and the owners and admins of the organization can edit it.`
}
