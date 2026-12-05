import { hostPathKey, isInsideHostPath, sameHostPath } from '@solus/contracts/host-path'
import type { GithubPublishRepositoryResult } from '@solus/contracts/types'

export function publishFailureStage(result: GithubPublishRepositoryResult): 'repository' | 'remote' | 'push' | null {
  if (result.repository.status === 'failed') return 'repository'
  if (result.remote.status === 'failed') return 'remote'
  if (result.push.status === 'failed') return 'push'
  return null
}

export function publishFailureMessage(result: GithubPublishRepositoryResult): string | null {
  if (result.repository.status === 'failed') return result.repository.error
  if (result.remote.status === 'failed') return result.remote.error
  if (result.push.status === 'failed') return result.push.error
  return null
}

export function publishRepositoryUrl(result: GithubPublishRepositoryResult): string | null {
  return result.repository.status === 'failed' ? null : result.repository.url
}

interface FolderFact {
  path: string
  state: 'git' | 'plain' | 'missing'
}

export function repositoriesInFolder(cwd: string | null | undefined, sessionFolders: readonly FolderFact[], members: readonly FolderFact[]): number {
  if (!cwd || cwd === '~') return 0
  const inside = new Set<string>()
  for (const folder of [...sessionFolders, ...members]) {
    if (folder.state === 'git' && isInsideHostPath(cwd, folder.path) && !sameHostPath(cwd, folder.path)) inside.add(hostPathKey(folder.path))
  }
  return inside.size
}
