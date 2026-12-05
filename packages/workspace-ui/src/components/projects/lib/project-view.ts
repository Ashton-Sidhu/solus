import type { CodebaseRoot } from '@solus/contracts/codebases'
import type { CodebaseBadge } from '@solus/contracts/codebase-badge'
import type { ProjectRepository, ProjectSetUpResult, ProjectSetup, ProjectTeam } from '@solus/contracts/shared-projects'
import { taskSourceLabel } from '../../tasks/sources/lib/task-source-setup'
import { relativeTime } from '../../../lib/relative-time'
import type { FolderLine, NewProjectDraft, ProjectItem, ShareChoice } from '../../../contexts/project-list'

export function folderNamesText(item: Pick<ProjectItem, 'folderNames'>): string {
  return item.folderNames.length > 0 ? item.folderNames.join(', ') : 'No folders'
}

export function projectMetaLine(item: ProjectItem, teamName: string | null, now: number): string {
  const parts: string[] = []
  const shared = item.sharedProject
  if (shared) {
    if (teamName) parts.push(teamName)
    parts.push(`Made by ${shared.createdByName ?? 'a member'}`)
    parts.push(`Changed ${relativeTime(shared.updatedAt, now)}`)
  } else if (item.codebase) {
    parts.push(item.isShared ? 'Shared project' : 'Only you')
    parts.push(`Changed ${relativeTime(item.codebase.updatedAt, now)}`)
  } else if (item.folder) {
    parts.push('Only you')
  }
  return parts.join(' · ')
}

export interface FolderPlace {
  serverId: string
  path: string
}

export function folderLinePlace(line: FolderLine, serverIdHere: string | null): FolderPlace | null {
  if (!serverIdHere || line.kind === 'clone' || (line.kind === 'folder' && line.hostLabel)) return null
  return { serverId: serverIdHere, path: line.path }
}

export function draftFolderPlace(folder: DraftFolder, serverIdOf: (installationId: string) => string | null): FolderPlace | null {
  if (folder.kind === 'clone') return null
  const serverId = serverIdOf(folder.root.installationId)
  return serverId ? { serverId, path: folder.root.path } : null
}

export function folderDetail(line: FolderLine, hostNameHere: string): string {
  if (line.kind === 'folder') return line.hostLabel ? `On ${line.hostLabel}` : ''
  const parts = [line.repositoryKey, line.branch]
  if (line.kind === 'clone') parts.push(`Not on ${hostNameHere}`)
  return parts.filter(Boolean).join(' · ')
}

export function folderPath(line: FolderLine): string | null {
  return line.kind === 'clone' ? null : line.path
}

export interface SetupPreview {
  text: string
  isEmpty: boolean
}

export interface SetupPreviews {
  instructions: SetupPreview
  setupScript: SetupPreview
  mcpServers: SetupPreview
  issueBoards: SetupPreview
}

function preview(text: string, empty: string): SetupPreview {
  const trimmed = text.trim()
  return trimmed ? { text: trimmed, isEmpty: false } : { text: empty, isEmpty: true }
}

export function setupPreviews(setup: ProjectSetup): SetupPreviews {
  return {
    instructions: preview(setup.instructions, 'No instructions'),
    setupScript: preview(setup.setupScript, 'No setup script'),
    mcpServers: preview(setup.mcpServers.map((server) => server.name).join(', '), 'No MCP servers'),
    issueBoards: preview(setup.taskSources.map(taskSourceLabel).join(', '), 'No issue boards'),
  }
}

export function setUpProblems(result: ProjectSetUpResult): string[] {
  const rows = result.rows
    .filter((row) => row.state === 'error' || row.state === 'warning')
    .map((row) => `${row.name}: ${row.message ?? 'Solus could not set up this folder.'}`)
  if (result.script?.state === 'warning') rows.push(`The setup script did not complete. ${result.script.output.trim().split('\n').at(-1) ?? ''}`.trim())
  return rows
}

export type DraftFolder =
  | { kind: 'repository'; key: string; name: string; repositoryKey: string; root: CodebaseRoot }
  | { kind: 'folder'; key: string; name: string; root: CodebaseRoot }
  | { kind: 'clone'; key: string; name: string; repository: ProjectRepository }

export function draftFolderOfRoot(root: CodebaseRoot): DraftFolder {
  const key = `root:${root.installationId}:${root.path}`
  return root.repositoryKey
    ? { kind: 'repository', key, name: root.name, repositoryKey: root.repositoryKey, root }
    : { kind: 'folder', key, name: root.name, root }
}

export function draftFolderOfRepository(repository: ProjectRepository): DraftFolder {
  return { kind: 'clone', key: `repository:${repository.repositoryKey.toLowerCase()}`, name: repository.name, repository }
}

export function withDraftFolder(folders: readonly DraftFolder[], folder: DraftFolder): DraftFolder[] {
  const repositoryKey = folder.kind === 'clone' ? folder.repository.repositoryKey : folder.kind === 'repository' ? folder.repositoryKey : null
  const isHeld = folders.some((held) => held.key === folder.key
    || (!!repositoryKey && ((held.kind === 'clone' && held.repository.repositoryKey.toLowerCase() === repositoryKey.toLowerCase())
      || (held.kind === 'repository' && held.repositoryKey.toLowerCase() === repositoryKey.toLowerCase()))))
  return isHeld ? [...folders] : [...folders, folder]
}

export function draftFolderNote(folder: DraftFolder, share: ShareChoice): string {
  if (folder.kind === 'clone') return 'Clones when you create the project'
  if (folder.kind === 'folder' && share.kind !== 'only-me') return 'Only you see this folder'
  return folder.root.path
}

export function newProjectProblem(name: string, folders: readonly DraftFolder[]): string | null {
  if (!name.trim()) return 'Type a name.'
  if (folders.length === 0) return 'Add a folder, or paste a Git URL.'
  return null
}

export function newProjectDraft(fields: { name: string; description: string; badge: CodebaseBadge | undefined; folders: readonly DraftFolder[]; share: ShareChoice }): NewProjectDraft {
  return {
    name: fields.name.trim(),
    description: fields.description.trim(),
    badge: fields.badge,
    roots: fields.folders.flatMap((folder) => (folder.kind === 'clone' ? [] : [folder.root])),
    clones: fields.folders.flatMap((folder) => (folder.kind === 'clone' ? [folder.repository] : [])),
    share: fields.share,
  }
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
