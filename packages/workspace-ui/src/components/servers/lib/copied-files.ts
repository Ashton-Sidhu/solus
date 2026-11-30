import { COPIED_FILE_MAX_BYTES, type IgnoredProjectFile, type WorktreeIncludeChange } from '@solus/contracts/types'
import { hostPathBaseName, sameHostPath } from '@solus/contracts/host-path'
import type { CodebaseHostMembers } from '../../../contexts/codebases/codebases.store.svelte'

/** Env files are the ignored files people almost always want on another host. */
const SUGGESTED_FILE_NAME = /^(?:\.env(?:\..+)?|\.envrc|\.dev\.vars)$/

export function isCopyable(file: IgnoredProjectFile): boolean {
  return file.byteLength <= COPIED_FILE_MAX_BYTES
}

/**
 * What the list starts with: what `.worktreeinclude` names, or, for a project
 * with no `.worktreeinclude` yet, its env files. A suggestion is only saved
 * when the person saves.
 */
export function initialSelection(files: readonly IgnoredProjectFile[], hasIncludeFile: boolean): Set<string> {
  const chosen = hasIncludeFile
    ? files.filter((file) => file.included)
    : files.filter((file) => isCopyable(file) && SUGGESTED_FILE_NAME.test(file.path.split('/').at(-1) ?? file.path))
  return new Set(chosen.map((file) => file.path))
}

/** The changes Save writes: each file whose box differs from `.worktreeinclude`. */
export function includeChanges(files: readonly IgnoredProjectFile[], chosen: ReadonlySet<string>): WorktreeIncludeChange[] {
  return files
    .filter((file) => file.included !== chosen.has(file.path))
    .map((file) => ({ path: file.path, included: chosen.has(file.path) }))
}

/** One repository in the copied files dialog: its own `.worktreeinclude`. */
export interface CopiedFilesRepository {
  name: string
  cwd: string
}

/**
 * The repositories whose copied files the dialog edits: the project's own
 * checkout first, then each other member of its codebase on the same host
 * that Run on copies (docs/plans/run-on-codebases.md): a repository with a remote,
 * not a submodule, one time for each repository.
 */
export function copiedFilesRepositories(hosts: readonly CodebaseHostMembers[], serverId: string, cwd: string): CopiedFilesRepository[] {
  const working: CopiedFilesRepository = { name: hostPathBaseName(cwd) || cwd, cwd }
  const host = hosts.find((candidate) => candidate.serverId === serverId)
  const members = host?.roots.flatMap((root) => [...(root.member ? [root.member] : []), ...root.found]) ?? []
  const own = members.find((member) => sameHostPath(member.path, cwd))
  const seen = new Set(own?.repositoryKey ? [own.repositoryKey] : [])
  const others: CopiedFilesRepository[] = []
  for (const member of members) {
    if (member === own || member.submodule || member.state !== 'git' || !member.repositoryKey || seen.has(member.repositoryKey)) continue
    seen.add(member.repositoryKey)
    others.push({ name: member.name, cwd: member.path })
  }
  return [own ? { name: own.name, cwd } : working, ...others]
}
