import path from 'node:path'
import { fitsWorktreeDefault } from '@solus/client-core/projects'
import type { ProjectMemberFolder } from '@solus/contracts/projects'
import { hostPathKey, isWindowsHostPath, sameHostPath } from '@solus/contracts/host-path'


export interface TaskFolderPlanInput {
  projectId: string | null
  workingMember: string
  members: readonly ProjectMemberFolder[]
  repositories: readonly string[] | null
}

export interface TaskFolderPlanRepository {
  path: string
  name: string
}

export interface TaskFolderPlan {
  projectId: string | null
  anchor: string
  workingMember: string
  workingMemberIsRepository: boolean
  repositories: TaskFolderPlanRepository[]
  otherRepositories: string[]
}

type PathRules = typeof path.posix

function pathRulesOf(sample: string): PathRules {
  return isWindowsHostPath(sample) ? path.win32 : path
}

function holds(rules: PathRules, folder: string, target: string): boolean {
  const fromFolder = rules.relative(folder, target)
  return fromFolder === '' || (fromFolder !== '..' && !fromFolder.startsWith(`..${rules.sep}`) && !rules.isAbsolute(fromFolder))
}

function commonAncestorOf(paths: readonly string[]): string | null {
  const rules = pathRulesOf(paths[0])
  let ancestor = rules.resolve(paths[0])
  for (const each of paths.slice(1)) {
    while (!holds(rules, ancestor, each)) {
      const parent = rules.dirname(ancestor)
      if (parent === ancestor) return null
      ancestor = parent
    }
  }
  return ancestor
}

export function planTaskFolder(input: TaskFolderPlanInput): TaskFolderPlan | null {
  const working = input.members.find((member) => sameHostPath(member.path, input.workingMember))
  if (!working || working.state === 'missing') throw new Error(`The working folder ${input.workingMember} is not a folder on this host.`)
  const workingMemberIsRepository = working.state === 'git'

  const isOther = (member: ProjectMemberFolder) => !sameHostPath(member.path, working.path)
  const canHaveWorktree = (member: ProjectMemberFolder) => member.state === 'git' && member.hasCommit && !member.submodule
  const sharesFolder = (member: ProjectMemberFolder) => commonAncestorOf([working.path, member.path]) !== null

  let chosen: ProjectMemberFolder[]
  if (input.repositories === null) {
    const all = input.members.filter((member) => isOther(member) && canHaveWorktree(member) && sharesFolder(member))
    chosen = fitsWorktreeDefault(all.length, workingMemberIsRepository) ? all : []
  } else {
    chosen = input.repositories.map((named) => {
      const member = input.members.find((each) => sameHostPath(each.path, named))
      if (!member) throw new Error(`${named} is not a folder of this session's project.`)
      if (isOther(member) && member.state !== 'git') throw new Error(`${named} is not a Git repository, so it cannot get a worktree.`)
      if (!sharesFolder(member)) throw new Error(`${named} and ${working.path} share no folder, so one task folder cannot hold both.`)
      return member
    }).filter((member) => isOther(member) && canHaveWorktree(member))
  }
  const byPath = new Map(chosen.map((member) => [hostPathKey(member.path), member]))
  if (byPath.size === 0 && workingMemberIsRepository) return null
  if (workingMemberIsRepository && !working.hasCommit) {
    throw new Error(`${working.path} has no commit, so it cannot get a worktree. Make a first commit, then start the session again.`)
  }

  const repositories = [...byPath.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([, member]) => ({ path: member.path, name: member.name }))
  const anchor = commonAncestorOf([working.path, ...repositories.map((repository) => repository.path)])
  if (anchor === null) throw new Error(`The repositories of this session share no folder with ${working.path}.`)
  return {
    projectId: input.projectId,
    anchor,
    workingMember: working.path,
    workingMemberIsRepository,
    repositories,
    otherRepositories: input.members
      .filter((member) => member.state === 'git' && isOther(member) && !byPath.has(hostPathKey(member.path)))
      .map((member) => member.path),
  }
}
