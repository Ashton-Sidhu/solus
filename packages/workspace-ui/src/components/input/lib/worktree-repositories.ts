import { fitsWorktreeDefault } from '@solus/client-core/projects'
import { PROJECT_WORKTREE_DEFAULT_MAX, type ProjectMemberFolder } from '@solus/contracts/projects'
import { hostPathKey, isWindowsHostPath, sameHostPath } from '@solus/contracts/host-path'


export const PLAIN_MEMBER_LINKS_NOTE = 'Not a repository. Edits here change the original files.'

export interface WorktreeRefusal {
  mark: string
  reason: string
}

const SUBMODULE: WorktreeRefusal = { mark: 'Submodule', reason: 'A submodule follows its parent repository, so it gets no worktree of its own.' }
const NO_COMMIT: WorktreeRefusal = { mark: 'No commit', reason: 'This repository has no commit, so it cannot get a worktree.' }
const OTHER_DRIVE: WorktreeRefusal = { mark: 'Other drive', reason: 'This repository is on a different drive from the working folder, so one task folder cannot hold both.' }

export interface WorktreeRepositoryRow {
  path: string
  name: string
  isChosen: boolean
  refusal: WorktreeRefusal | null
}

export interface WorktreeRepositoryChoice {
  working: { path: string; name: string; isRepository: boolean }
  rows: WorktreeRepositoryRow[]
  isDefault: boolean
  note: string | null
}

function driveOf(path: string): string {
  return isWindowsHostPath(path) ? hostPathKey(path).slice(0, 2) : ''
}

function refusalOf(member: ProjectMemberFolder, workingPath: string): WorktreeRefusal | null {
  if (member.submodule) return SUBMODULE
  if (!member.hasCommit) return NO_COMMIT
  if (driveOf(member.path) !== driveOf(workingPath)) return OTHER_DRIVE
  return null
}

export function worktreeRepositoryChoice(
  members: readonly ProjectMemberFolder[],
  workingPath: string,
  chosen: readonly string[] | null,
): WorktreeRepositoryChoice | null {
  const working = members.find((member) => member.state !== 'missing' && sameHostPath(member.path, workingPath))
  if (!working) return null
  const isRepository = working.state === 'git'
  const others = members
    .filter((member) => member.state === 'git' && !sameHostPath(member.path, working.path))
    .map((member) => ({ member, refusal: refusalOf(member, working.path) }))
    .sort((a, b) => a.member.name.localeCompare(b.member.name) || a.member.path.localeCompare(b.member.path))
  const candidates = others.filter((each) => !each.refusal)
  const fitsDefault = fitsWorktreeDefault(candidates.length, isRepository)
  const chosenKeys = chosen ? new Set(chosen.map(hostPathKey)) : null
  return {
    working: { path: working.path, name: working.name, isRepository },
    rows: others.map(({ member, refusal }) => ({
      path: member.path,
      name: member.name,
      isChosen: !refusal && (chosenKeys ? chosenKeys.has(hostPathKey(member.path)) : fitsDefault),
      refusal,
    })),
    isDefault: chosen === null,
    note: chosen === null && !fitsDefault
      ? `This work has more than ${PROJECT_WORKTREE_DEFAULT_MAX} repositories, so none gets a worktree unless you choose it.`
      : null,
  }
}

export function withWorktreeRepository(choice: WorktreeRepositoryChoice, path: string, isChosen: boolean): string[] {
  return choice.rows
    .filter((row) => !row.refusal && (sameHostPath(row.path, path) ? isChosen : row.isChosen))
    .map((row) => row.path)
}
