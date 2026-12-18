import type { ProjectTeam } from '@solus/contracts/shared-projects'
import type { ProjectRoot } from '@solus/contracts/projects'
import type { ProjectFolder } from '@solus/client-core/project-folders'
import { abbreviateHome } from '../../../lib/paths'
import { relativeTime } from '../../../lib/relative-time'
import type { ProjectItem } from '../../../contexts/projects/project-items'
import type { ShareChoice } from '../../../contexts/projects/project-drafts'
import { folderPlaceOf, type FolderChoice } from '../../../contexts/projects/folder-choices'
import type { ProjectHost } from '../../../contexts/projects/project-copies.svelte'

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
  const kept = folderPlaceOf(folder) === 'kept' ? 'Kept in Solus · ' : ''
  if (here) return kept + abbreviateHome(here.path)
  if (folder.roots.length === 0) return `${kept}Not on ${hostNameHere}`
  return `${kept}On ${[...new Set(folder.roots.map((root) => hostNameOf(root.hostId) ?? 'an unknown computer'))].join(', ')}`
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

export function folderChoiceLabel(choice: FolderChoice, hostName: string): string {
  if (choice === 'keep-in-solus') return 'Keep in Solus'
  if (choice === 'publish') return 'Publish to GitHub'
  return `Keep on ${hostName} only`
}

export function folderChoiceNote(choice: FolderChoice, hostName: string): string {
  if (choice === 'keep-in-solus') return 'Each computer of the project gets it. Solus saves it after each turn.'
  if (choice === 'publish') return 'Solus makes a private repository in your GitHub account.'
  return `Only people who work on ${hostName} can use it.`
}

export function folderHostName(folder: ProjectFolder, hostNameOf: (hostId: string) => string | null): string {
  const hostId = folder.roots[0]?.hostId
  return (hostId && hostNameOf(hostId)) || 'this computer'
}

export interface FolderActions {
  canKeep: boolean
  canPublish: boolean
  canMoveToGithub: boolean
  startOn: { serverId: string; path: string; hostName: string } | null
}

export function folderActionsOf(item: ProjectItem, folder: ProjectFolder, hostIdHere: string | null, hostOf: (hostId: string) => ProjectHost | null): FolderActions {
  const place = folderPlaceOf(folder)
  const isReachable = folder.roots.some((root) => hostOf(root.hostId)?.isReady)
  const canChange = isReachable && item.canEdit
  const other = rootOnHost(folder, hostIdHere) ? null : folder.roots.map((root) => ({ root, host: hostOf(root.hostId) })).find(({ host }) => host?.isReady)
  return {
    canKeep: canChange && place === 'host' && item.sharedProject !== null,
    canPublish: canChange && place === 'host',
    canMoveToGithub: canChange && place === 'kept' && item.sharedProject !== null,
    startOn: other?.host ? { serverId: other.host.serverId, path: other.root.path, hostName: other.host.label } : null,
  }
}
