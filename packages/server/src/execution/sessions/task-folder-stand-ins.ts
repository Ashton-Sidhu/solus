import type { ProjectMemberFolder, TaskFolder } from '@solus/contracts/projects'
import { isInsideRoot } from '../../paths'
import { realPathOf } from '../../paths'


export const NOT_A_FOLDER = Symbol('not a session folder')

export async function taskFolderStandIns(taskFolder: TaskFolder | null, members: readonly ProjectMemberFolder[]): Promise<(member: ProjectMemberFolder) => Promise<string | null | typeof NOT_A_FOLDER>> {
  if (!taskFolder) return async () => null
  const workingMember = await realPathOf(taskFolder.primaryRepositoryPath)
  const repositories = await Promise.all(members.filter((member) => member.state === 'git').map((member) => realPathOf(member.path)))
  return async (member) => {
    const memberPath = await realPathOf(member.path)
    if (memberPath === workingMember) return NOT_A_FOLDER
    if (member.state === 'git') return await worktreeOfMember(taskFolder, memberPath) ?? NOT_A_FOLDER
    return repositories.some((repository) => isInsideRoot(memberPath, repository)) ? NOT_A_FOLDER : null
  }
}

export async function worktreeOfMember(taskFolder: TaskFolder, repositoryPath: string): Promise<string | null> {
  const checkouts = [
    ...(taskFolder.primaryIsWorktree ? [{ repositoryPath: taskFolder.primaryRepositoryPath, worktreePath: taskFolder.primaryPath }] : []),
    ...taskFolder.repositories,
  ]
  for (const checkout of checkouts) {
    if (await realPathOf(checkout.repositoryPath) === repositoryPath) return checkout.worktreePath
  }
  return null
}
