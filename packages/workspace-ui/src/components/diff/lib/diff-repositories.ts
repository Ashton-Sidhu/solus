import type { SessionFolder } from '@solus/contracts/codebases'
import { hostPathBaseName, sameHostPath } from '@solus/contracts/host-path'
import type { DiffComment, DiffScope, RunConfig, TurnSnapshot } from '@solus/contracts/types'
import { checkoutGit, workingPlace } from '../../../contexts/workspace/run-location'
import { locateSessionFile, sessionPathIn } from '../../../lib/session-paths'

export interface DiffRepository {
  path: string
  name: string
  isWorkingDirectory: boolean
}

export interface RepositorySession {
  run: Pick<RunConfig, 'location'>
  sessionFolders: readonly SessionFolder[]
}

export function diffRepositories(session: RepositorySession | null | undefined): DiffRepository[] {
  const workingDirectory = workingPlace(session?.run)?.path
  if (!session || !workingDirectory || workingDirectory === '~') return []
  const repositories: DiffRepository[] = [{
    path: workingDirectory,
    name: hostPathBaseName(checkoutGit(session.run)?.repoRoot ?? workingDirectory) || workingDirectory,
    isWorkingDirectory: true,
  }]
  for (const folder of session.sessionFolders) {
    if (folder.state !== 'git') continue
    if (repositories.some((repository) => sameHostPath(repository.path, folder.path))) continue
    repositories.push({ path: folder.path, name: folder.name, isWorkingDirectory: false })
  }
  return repositories
}

export function hasRepositoryChoice(repositories: readonly DiffRepository[]): boolean {
  return repositories.length > 1
}

export function chosenDiffRepository(
  repositories: readonly DiffRepository[],
  chosenPath: string | null | undefined,
): DiffRepository | null {
  const chosen = chosenPath ? repositories.find((repository) => sameHostPath(repository.path, chosenPath)) : undefined
  return chosen ?? repositories[0] ?? null
}

export function diffRepositoryNamed(
  session: RepositorySession | null | undefined,
  path: string,
): DiffRepository | null {
  const repositories = diffRepositories(session)
  const folder = session?.sessionFolders.find((each) =>
    each.state === 'git' && (sameHostPath(each.path, path) || sameHostPath(each.repositoryPath, path)))
  return chosenDiffRepository(repositories, folder?.path)
}

export function scopeInRepository(
  scope: DiffScope | undefined,
  fromTurns: readonly TurnSnapshot[],
  toTurns: readonly TurnSnapshot[],
): DiffScope | undefined {
  if (scope?.kind !== 'turn') return scope
  const traceId = fromTurns.find((turn) => turn.index === scope.index)?.traceId
  const sameTurn = traceId ? toTurns.find((turn) => turn.traceId === traceId) : undefined
  return sameTurn ? { kind: 'turn', index: sameTurn.index } : { kind: 'session' }
}

function folderEntries(repositories: readonly DiffRepository[]): DiffRepository[] {
  return repositories.filter((repository) => !repository.isWorkingDirectory)
}

export function sessionPathOfDiffFile(
  repository: DiffRepository | null,
  repositories: readonly DiffRepository[],
  path: string,
): string {
  const workingDirectory = repositories[0]
  if (!repository || repository.isWorkingDirectory || !workingDirectory) return path
  return sessionPathIn(repository, workingDirectory.path, path)
}

export interface DiffRepositoryFile {
  repository: DiffRepository | null
  path: string
}

export function diffFileOfSessionPath(
  repositories: readonly DiffRepository[],
  sessionPath: string,
): DiffRepositoryFile {
  const workingDirectory = repositories[0]
  if (!workingDirectory || repositories.length === 1) return { repository: workingDirectory ?? null, path: sessionPath }
  const file = locateSessionFile(sessionPath, workingDirectory.path, folderEntries(repositories))
  return { repository: file.folder ?? workingDirectory, path: file.path }
}

export function commentsOfRepository(
  comments: DiffComment[],
  repository: DiffRepository | null,
  repositories: readonly DiffRepository[],
): DiffComment[] {
  if (!repository || repositories.length <= 1) return comments
  const own: DiffComment[] = []
  for (const comment of comments) {
    const file = diffFileOfSessionPath(repositories, comment.filePath)
    if (file.repository !== repository) continue
    own.push(file.path === comment.filePath ? comment : { ...comment, filePath: file.path })
  }
  return own
}
