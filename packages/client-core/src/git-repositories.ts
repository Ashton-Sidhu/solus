import type { ProjectMemberFolder, SessionFolder, TaskFolder } from '@solus/contracts/projects'
import { hostPathBaseName, hostPathKey, sameHostPath } from '@solus/contracts/host-path'

export interface GitRepositoryRow {
  key: string
  path: string
  repositoryPath: string
  name: string
  isWorkingDirectory: boolean
  isIsolated: boolean
  isObserved: boolean
}

interface GitRepositoriesInput {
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

function gitRepositoryRows(input: GitRepositoriesInput): GitRepositoryRow[] {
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

function memberRepositoryFolders(members: readonly ProjectMemberFolder[]): GitRepositoriesInput['folders'] {
  return members
    .filter((member) => member.state === 'git')
    .map((member) => ({ path: member.path, repositoryPath: member.path, name: member.name, state: 'git' as const, granted: true }))
}

export function sessionGitRepositories(input: {
  working: GitRepositoriesInput['working']
  sessionFolders: GitRepositoriesInput['folders'] | null
  members: readonly ProjectMemberFolder[]
  taskFolder?: GitRepositoriesInput['taskFolder']
}): GitRepositoryRow[] {
  const folders = input.sessionFolders ?? memberRepositoryFolders(input.members)
  return gitRepositoryRows({ working: input.working, folders, taskFolder: input.sessionFolders ? input.taskFolder : null })
}
