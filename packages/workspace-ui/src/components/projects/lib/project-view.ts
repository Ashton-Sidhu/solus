import type { ProjectTeam } from '@solus/contracts/shared-projects'
import type { ProjectRoot } from '@solus/contracts/projects'
import type { ProjectFolder } from '@solus/client-core/project-folders'
import { abbreviateHome } from '../../../lib/paths'
import { relativeTime } from '../../../lib/relative-time'
import type { ProjectItem } from '../../../contexts/projects/project-items'
import type { ShareChoice } from '../../../contexts/projects/project-drafts'

export type SetupTextPart = 'instructions' | 'setupScript'

export function setupDraftKey(projectId: string, part: SetupTextPart): string {
  return `project/${projectId}/${part}`
}

export function folderNamesText(item: Pick<ProjectItem, 'folders'>): string {
  return [...new Set(item.folders.map((folder) => folder.name))].join(', ') || 'No folders'
}

export function projectMetaLine(item: ProjectItem, teamName: string | null, now: number): string {
  const parts: string[] = []
  const shared = item.sharedProject
  if (shared) {
    if (teamName) parts.push(teamName)
    parts.push(`Made by ${shared.createdByName ?? 'a member'}`)
    parts.push(`Changed ${relativeTime(Date.parse(shared.updatedAt), now)}`)
  } else if (item.saved) {
    parts.push(item.isShared ? 'Shared project' : 'Only you')
    parts.push(`Changed ${relativeTime(item.saved.updatedAt, now)}`)
  } else if (item.folder) {
    parts.push('Only you')
  }
  return parts.join(' · ')
}

export function rootOnHost(folder: ProjectFolder, hostId: string | null): ProjectRoot | null {
  return folder.roots.find((root) => root.hostId === hostId) ?? null
}

export function folderNote(folder: ProjectFolder, hostIdHere: string | null, hostNameHere: string, hostNameOf: (hostId: string) => string | null): string {
  const here = rootOnHost(folder, hostIdHere)
  if (here) return abbreviateHome(here.path)
  if (folder.roots.length === 0) return `Not on ${hostNameHere}`
  return `On ${[...new Set(folder.roots.map((root) => hostNameOf(root.hostId) ?? 'an unknown computer'))].join(', ')}`
}

export function folderTitle(folder: ProjectFolder, hostNameOf: (hostId: string) => string | null): string {
  const places = folder.roots.map((root) => `${hostNameOf(root.hostId) ?? 'Unknown computer'}: ${root.path}`)
  return [[folder.repositoryKey, folder.repository?.defaultBranch].filter(Boolean).join(' · '), ...places].filter(Boolean).join('\n')
}

export function readOnlyReason(item: ProjectItem, teamName: string | null): string {
  if (!item.sharedProject) return 'Solus cannot read this project now'
  return item.visibility === 'team' && teamName ? `${teamName} can edit this` : 'Its maker and admins can edit this'
}

export interface ShareOption {
  key: string
  label: string
  choice: ShareChoice
}

export function shareChoiceKey(choice: ShareChoice): string {
  return choice.kind === 'team' ? `team:${choice.teamId}` : choice.kind
}

export function shareOptions(teams: readonly ProjectTeam[], canShare: boolean, organizationName: string): ShareOption[] {
  const choices: { label: string; choice: ShareChoice }[] = [{ label: 'Only you', choice: { kind: 'only-me' } }]
  if (canShare) {
    for (const team of teams) if (team.isMember) choices.push({ label: team.name, choice: { kind: 'team', teamId: team.id } })
    choices.push({ label: `Everyone at ${organizationName}`, choice: { kind: 'everyone' } })
  }
  return choices.map((option) => ({ ...option, key: shareChoiceKey(option.choice) }))
}
