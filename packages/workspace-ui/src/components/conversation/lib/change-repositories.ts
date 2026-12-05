import type { ChangedFileStat } from '@solus/contracts/git-types'
import { hostPathFrom, isAbsoluteHostPath, joinHostPath, normalizeHostPath } from '@solus/contracts/host-path'
import type { ChangeCounts, ChangedRepository, SessionChangeSummary, SessionDigest } from '@solus/contracts/session-digest'
import { locateSessionFile } from '../../../lib/session-paths'
import type { DiffRepository } from '../../diff/lib/diff-repositories'


export type RepositoryChange = ChangedRepository & ChangeCounts

export interface TurnWindow {
  from: number
  until: number | null
}

function rowsOf(repositories: readonly RepositoryChange[] | undefined): RepositoryChange[] {
  return (repositories ?? []).map(({ repositoryPath, name, filesChanged, additions, deletions }) =>
    ({ repositoryPath, name, filesChanged, additions, deletions }))
}

export function repositoryChanges(
  digest: Pick<SessionDigest, 'changes' | 'turns'> | null | undefined,
  turn?: TurnWindow | null,
): RepositoryChange[] {
  if (!digest) return []
  if (!turn) return rowsOf(digest.changes?.repositories)
  for (let index = digest.turns.length - 1; index >= 0; index--) {
    const ended = digest.turns[index]!
    if (ended.endedAt < turn.from) break
    if (ended.settled && (turn.until === null || ended.endedAt < turn.until)) return rowsOf(ended.changes?.repositories)
  }
  return []
}

export interface SummaryRepository {
  prefix: string
  name: string
  path: string
}

export function summaryRepositories(repositories: readonly DiffRepository[]): SummaryRepository[] {
  const workingDirectory = repositories[0]
  if (!workingDirectory || repositories.length === 1) return []
  return repositories.map((repository) => ({
    prefix: repository.isWorkingDirectory ? '' : hostPathFrom(workingDirectory.path, repository.path),
    name: repository.name,
    path: repository.path,
  }))
}

export function repositoryOfSummaryFile(
  path: string,
  repositories: readonly SummaryRepository[],
): { repository: SummaryRepository; path: string } | null {
  let holder: SummaryRepository | null = null
  for (const repository of repositories) {
    if (!repository.prefix || !path.startsWith(`${repository.prefix}/`)) continue
    if (!holder || repository.prefix.length > holder.prefix.length) holder = repository
  }
  if (holder) return { repository: holder, path: path.slice(holder.prefix.length + 1) }
  const workingDirectory = repositories.find((repository) => !repository.prefix)
  return workingDirectory && !isAbsoluteHostPath(path) && !path.startsWith('~') ? { repository: workingDirectory, path } : null
}

export function sessionFolderFiles(
  changes: SessionChangeSummary | null | undefined,
  repositories: readonly SummaryRepository[],
): ChangedFileStat[] {
  if (!changes || repositories.length === 0) return []
  return changes.files.filter((file) => !!repositoryOfSummaryFile(file.path, repositories)?.repository.prefix)
}

export function summaryPaths(
  changedFiles: string[] | undefined,
  repositories: readonly DiffRepository[],
  folderFiles: readonly ChangedFileStat[],
): string[] | undefined {
  const workingDirectory = repositories[0]
  if (!changedFiles || !workingDirectory || repositories.length === 1) return changedFiles
  const folders = repositories.slice(1)
  const paths = new Set<string>()
  for (const path of changedFiles) {
    const file = locateSessionFile(path, workingDirectory.path, folders)
    paths.add(file.folder ? file.sessionPath : path)
  }
  for (const file of folderFiles) paths.add(file.path)
  return [...paths]
}

export function summaryFilePath(path: string, repositories: readonly DiffRepository[]): string {
  const workingDirectory = repositories[0]
  if (!workingDirectory || repositories.length === 1 || isAbsoluteHostPath(path)) return path
  const file = locateSessionFile(path, workingDirectory.path, repositories.slice(1))
  return file.folder ? normalizeHostPath(joinHostPath(workingDirectory.path, path)) : path
}
