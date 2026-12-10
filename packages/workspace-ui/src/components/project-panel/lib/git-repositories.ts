import { isTaskFolderPath, type ProjectMemberFolder, type SessionFolder, type TaskFolder } from '@solus/contracts/projects'
import { hostPathBaseName, hostPathKey, sameHostPath } from '@solus/contracts/host-path'
import { isSolusWorktreePath, type GitState } from '@solus/contracts/types'
import type { ProjectHostFolders } from '../../../contexts/projects/project-copies.svelte'
import type { SessionFolderPlace } from '../../../contexts/git/session-environment.store.svelte'
import { changesRow } from './changes-row'
import { hasGitRowsBesideRepositories, isPanelItemShown, isSectionShown } from './panel-items'


const ISOLATED_NOTE = 'A worktree of this session: its changes stay out of the repository until they are merged.'
const OBSERVED_NOTE = 'The agent changed a file here, but the folder is not attached to the session.'

export interface GitRepositoryRow {
  key: string
  path: string
  repositoryPath: string
  name: string
  isWorkingDirectory: boolean
  isIsolated: boolean
  isObserved: boolean
}

export interface GitRepositoriesInput {
  working: {
    path: string
    repositoryPath: string | null
    projectPath: string | null
  }
  folders: readonly Pick<SessionFolder, 'path' | 'repositoryPath' | 'name' | 'state' | 'granted'>[]
  taskFolder?: Pick<TaskFolder, 'primaryPath' | 'primaryRepositoryPath' | 'primaryIsWorktree' | 'repositories'> | null
}

function taskFolderWorktrees(taskFolder: NonNullable<GitRepositoriesInput['taskFolder']>): { path: string; repositoryPath: string; name: string }[] {
  const primary = taskFolder.primaryIsWorktree
    ? [{ path: taskFolder.primaryPath, repositoryPath: taskFolder.primaryRepositoryPath, name: hostPathBaseName(taskFolder.primaryRepositoryPath) || taskFolder.primaryPath }]
    : []
  return [...primary, ...taskFolder.repositories.map((repository) => ({ path: repository.worktreePath, repositoryPath: repository.repositoryPath, name: repository.name }))]
}

export function gitRepositoryRows(input: GitRepositoriesInput): GitRepositoryRow[] {
  const { working } = input
  const rows: GitRepositoryRow[] = []
  if (input.taskFolder) {
    for (const worktree of taskFolderWorktrees(input.taskFolder)) {
      const key = hostPathKey(worktree.path)
      if (rows.some((row) => row.key === key)) continue
      rows.push({
        key,
        path: worktree.path,
        repositoryPath: worktree.repositoryPath,
        name: worktree.name,
        isWorkingDirectory: sameHostPath(worktree.path, working.path),
        isIsolated: true,
        isObserved: false,
      })
    }
  } else if (working.repositoryPath) {
    rows.push({
      key: hostPathKey(working.path),
      path: working.path,
      repositoryPath: working.repositoryPath,
      name: hostPathBaseName(working.projectPath ?? working.repositoryPath) || working.path,
      isWorkingDirectory: true,
      isIsolated: !sameHostPath(working.repositoryPath, working.path),
      isObserved: false,
    })
  }
  for (const folder of input.folders) {
    const key = hostPathKey(folder.path)
    if (folder.state !== 'git' || sameHostPath(folder.path, working.path) || rows.some((row) => row.key === key)) continue
    if (input.taskFolder && rows.some((row) => sameHostPath(row.repositoryPath, folder.repositoryPath))) continue
    rows.push({
      key,
      path: folder.path,
      repositoryPath: folder.repositoryPath,
      name: folder.name,
      isWorkingDirectory: false,
      isIsolated: !sameHostPath(folder.path, folder.repositoryPath),
      isObserved: !folder.granted,
    })
  }
  return rows
}

export function memberFoldersOn(groups: readonly ProjectHostFolders[], serverId: string): ProjectMemberFolder[] {
  return groups
    .filter((group) => group.serverId === serverId)
    .flatMap((group) => group.roots.flatMap((root) => [...(root.member ? [root.member] : []), ...root.found]))
}

function memberRepositoryFolders(members: readonly ProjectMemberFolder[]): GitRepositoriesInput['folders'] {
  return members
    .filter((member) => member.state === 'git')
    .map((member) => ({ path: member.path, repositoryPath: member.path, name: member.name, state: 'git' as const, granted: true }))
}

export function gitCardRepositories(input: {
  working: GitRepositoriesInput['working']
  sessionFolders: GitRepositoriesInput['folders'] | null
  members: readonly ProjectMemberFolder[]
  taskFolder?: GitRepositoriesInput['taskFolder']
}): GitRepositoryRow[] {
  const folders = input.sessionFolders ?? memberRepositoryFolders(input.members)
  return gitRepositoryRows({ working: input.working, folders, taskFolder: input.sessionFolders ? input.taskFolder : null })
}

export function showsRepositoryRows(rows: readonly GitRepositoryRow[]): boolean {
  return rows.length > 1 || (rows.length === 1 && !rows[0]!.isWorkingDirectory)
}

export interface GitCardView {
  isShown: boolean
  showsRepositories: boolean
  showsGitRows: boolean
  hiddenRepositoryName: string | null
}

export function gitCardView(input: {
  hiddenItems: readonly string[]
  rows: readonly GitRepositoryRow[]
  hasCheckout: boolean
  hasStarted: boolean
  canSetUp: boolean
}): GitCardView {
  const { hiddenItems, rows, hasCheckout } = input
  const isSectionOn = isSectionShown(hiddenItems, 'git')
  const hasRepositoryRows = showsRepositoryRows(rows)
  const showsRepositories = isSectionOn && hasRepositoryRows && isPanelItemShown(hiddenItems, 'git.repositories')
  const hasGitTarget = hasRepositoryRows
    ? hasCheckout || input.hasStarted
    : hasCheckout || (input.canSetUp && isPanelItemShown(hiddenItems, 'git.setup'))
  const showsGitRows = isSectionOn && hasGitRowsBesideRepositories(hiddenItems) && hasGitTarget
  return {
    isShown: showsRepositories || showsGitRows,
    showsRepositories,
    showsGitRows,
    hiddenRepositoryName: showsGitRows && hasRepositoryRows && !showsRepositories ? rows[0]!.name : null,
  }
}

export const GIT_REPOSITORY_ROWS_FOLDED = 4

export interface GitRepositoryFold {
  visible: readonly GitRepositoryRow[]
  toggleLabel: string | null
  isExpanded: boolean
}

export function foldGitRepositoryRows(rows: readonly GitRepositoryRow[], chosenKey: string | null, isExpanded: boolean): GitRepositoryFold {
  if (rows.length <= GIT_REPOSITORY_ROWS_FOLDED) return { visible: rows, toggleLabel: null, isExpanded: false }
  if (isExpanded) return { visible: rows, toggleLabel: 'Show less', isExpanded: true }
  const first = rows.slice(0, GIT_REPOSITORY_ROWS_FOLDED)
  const chosen = chosenKey === null ? undefined : rows.find((row) => row.key === chosenKey)
  const visible = !chosen || first.includes(chosen) ? first : [...first.slice(0, GIT_REPOSITORY_ROWS_FOLDED - 1), chosen]
  return { visible, toggleLabel: `Show ${rows.length - visible.length} more`, isExpanded: false }
}

export function chosenGitRepository(rows: readonly GitRepositoryRow[], chosenPath: string | null | undefined): GitRepositoryRow | null {
  const chosen = chosenPath ? rows.find((row) => sameHostPath(row.path, chosenPath)) : undefined
  return chosen ?? rows[0] ?? null
}

export function gitRepositoryChoice(rows: readonly GitRepositoryRow[], row: GitRepositoryRow): string | null {
  return rows[0]?.key === row.key ? null : row.path
}

export function gitFolderOf(row: GitRepositoryRow | null): SessionFolderPlace | null {
  return row && !row.isWorkingDirectory ? { path: row.path, repositoryPath: row.repositoryPath } : null
}

export interface GitRepositoryReading {
  badge: string | undefined
  diffStat: { insertions: number; deletions: number } | undefined
  tooltip: string
}

export function gitRepositoryReading(row: GitRepositoryRow, status: GitState | null | undefined): GitRepositoryReading {
  const branch = status?.branch ? `Branch ${status.branch}` : status ? 'Detached HEAD' : null
  const changes = changesRow(status)
  const facts = [
    row.path,
    row.isIsolated ? ISOLATED_NOTE : null,
    row.isObserved ? OBSERVED_NOTE : null,
    branch,
    changes.tooltip ?? null,
  ].filter((fact): fact is string => !!fact)
  return {
    badge: row.isObserved ? 'Not attached' : undefined,
    diffStat: changes.lines,
    tooltip: facts.join(' · '),
  }
}

export function gitRepositoryRowLabel(row: GitRepositoryRow, isChosen: boolean): string {
  const place = row.isWorkingDirectory ? `${row.name}, the working directory` : row.name
  return isChosen ? `${place}: the Git actions below work in this repository` : `${place}: work in this repository with the Git actions below`
}

export type AddRepositoryPlace = 'task-folder' | 'worktree' | 'folder'

export function addRepositoryPlace(cwd: string): AddRepositoryPlace {
  if (isTaskFolderPath(cwd)) return 'task-folder'
  return isSolusWorktreePath(cwd) ? 'worktree' : 'folder'
}

export const SINGLE_WORKTREE_NOTE = 'This session works in one worktree inside its repository, which cannot hold a second repository. Start a new worktree session to work in more than one.'

export function addRepositoryTooltip(place: AddRepositoryPlace): string {
  if (place === 'task-folder') return 'Make a worktree of one more repository, on the branch of this session'
  if (place === 'folder') return 'Choose a repository on this host for the session to work in'
  return SINGLE_WORKTREE_NOTE
}

export function candidateRows(candidates: readonly ProjectMemberFolder[]): { path: string; name: string }[] {
  return candidates
    .map((member) => ({ path: member.path, name: member.name }))
    .sort((a, b) => a.name.localeCompare(b.name) || a.path.localeCompare(b.path))
}
