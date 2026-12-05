import { COPIED_FILE_MAX_BYTES, type IgnoredProjectFile, type WorktreeIncludeChange } from '@solus/contracts/types'
import { hostPathBaseName, sameHostPath } from '@solus/contracts/host-path'
import type { CodebaseHostMembers } from '../../../contexts/codebases/codebases.store.svelte'

const SUGGESTED_FILE_NAME = /^(?:\.env(?:\..+)?|\.envrc|\.dev\.vars)$/

export function isCopyable(file: IgnoredProjectFile): boolean {
  return file.byteLength <= COPIED_FILE_MAX_BYTES
}

export function initialSelection(files: readonly IgnoredProjectFile[], hasIncludeFile: boolean): Set<string> {
  const chosen = hasIncludeFile
    ? files.filter((file) => file.included)
    : files.filter((file) => isCopyable(file) && SUGGESTED_FILE_NAME.test(file.path.split('/').at(-1) ?? file.path))
  return new Set(chosen.map((file) => file.path))
}

export function includeChanges(files: readonly IgnoredProjectFile[], chosen: ReadonlySet<string>): WorktreeIncludeChange[] {
  return files
    .filter((file) => file.included !== chosen.has(file.path))
    .map((file) => ({ path: file.path, included: chosen.has(file.path) }))
}

export interface CopiedFilesRepository {
  name: string
  cwd: string
}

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
