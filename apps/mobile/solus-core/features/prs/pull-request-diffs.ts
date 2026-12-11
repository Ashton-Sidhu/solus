import type { PrDiffChangeType, PrDiffFileContents, PullRequest } from '@solus/contracts/providers'
import { memoryOfflineCacheDatabase, OfflineCache } from '@solus/client-core/offline-cache'
import { HostQuery, shownValue } from '../../lib/host-query'
import type { Listeners } from '../../lib/listeners'
import type { HostConnection } from '../hosts/host-connections'
import { nextDiffCursor, retainPullRequestDiffPage, type PullRequestDiffPage } from './lib/pull-request-diff-pages'
import type { PullRequestDirectory, PullRequestRef } from './pull-request-directory'

export type PullRequestRevision = Pick<PullRequest, 'baseSha' | 'headSha'>

export interface PullRequestDiffRef extends PullRequestRef {
  commitSha?: string
  path?: string
}

export interface PullRequestDiffTarget {
  projectPath: string
  number: number
  baseSha: string
  headSha: string
  commitSha: string | null
  path: string | null
}

export interface PullRequestDiff {
  revision: PullRequestRevision
  pages: readonly PullRequestDiffPage[]
}

export interface DiffFile {
  oldPath: string
  newPath: string
  changeType: PrDiffChangeType
}

export interface PullRequestDiffsDeps {
  connectionFor: (hostId: string) => HostConnection | null
  connectionChanges: Pick<Listeners, 'subscribe'>
  scope: () => string
  directory: Pick<PullRequestDirectory, 'prRef'>
  cache?: OfflineCache
}

export class PullRequestDiffs {
  readonly diffs: HostQuery<PullRequestDiffTarget, PullRequestDiff>
  private readonly cache: OfflineCache

  constructor(private readonly deps: PullRequestDiffsDeps) {
    this.cache = deps.cache ?? new OfflineCache(memoryOfflineCacheDatabase())
    this.diffs = new HostQuery({
      connectionFor: deps.connectionFor,
      connectionChanges: deps.connectionChanges,
      scope: deps.scope,
      staleTimeMs: 60_000,
      cache: { store: this.cache, key: (target) => `diff:${target.projectPath}:${target.number}:${target.commitSha ?? ''}:${target.path ?? ''}` },
      read: async (connection, target) => {
        const revision = { baseSha: target.baseSha, headSha: target.headSha }
        const slice = await connection.api.prGetDiff({ ...await this.request(connection, target), ...revision })
        return { revision, pages: retainPullRequestDiffPage([], null, slice) }
      },
    })
  }

  diffKey(ref: PullRequestDiffRef, revision: PullRequestRevision): string {
    return this.diffs.key(ref.hostId, {
      projectPath: ref.projectPath,
      number: ref.number,
      baseSha: revision.baseSha,
      headSha: revision.headSha,
      commitSha: ref.commitSha ?? null,
      path: ref.path ?? null,
    })
  }

  canLoadMore(key: string): boolean {
    const state = this.diffs.stateOf(key)
    return state.kind === 'ready' && nextDiffCursor(state.value.pages) !== null
  }

  loadMore(key: string): Promise<void> {
    return this.diffs.readWith(key, async (connection, target, { previous }) => {
      const cursor = previous ? nextDiffCursor(previous.pages) : null
      if (!previous || cursor === null) throw new Error('There are no more changes to read.')
      const slice = await connection.api.prGetDiff({ ...await this.request(connection, target), ...previous.revision, cursor })
      return { revision: previous.revision, pages: retainPullRequestDiffPage(previous.pages, cursor, slice) }
    })
  }

  async fileContents(ref: PullRequestDiffRef, revision: PullRequestRevision, file: DiffFile): Promise<PrDiffFileContents> {
    const diff = shownValue(this.diffs.stateOf(this.diffKey(ref, revision)))
    if (!diff) throw new Error('Read the diff before its files.')
    const cacheKey = JSON.stringify([this.deps.scope(), `contents:${ref.projectPath}:${ref.number}:${ref.commitSha ?? ''}:${diff.revision.headSha}:${file.oldPath}:${file.newPath}`])
    const connection = this.deps.connectionFor(ref.hostId)
    try {
      if (!connection) throw new Error('This host cannot be reached now.')
      const contents = await connection.api.prGetDiffFileContents({ ...await this.deps.directory.prRef(ref, connection), ...diff.revision, commitSha: ref.commitSha, ...file })
      void this.cache.write(ref.hostId, cacheKey, contents)
      return contents
    } catch (error) {
      const kept = await this.cache.read<PrDiffFileContents>(ref.hostId, cacheKey)
      if (kept) return kept
      throw error
    }
  }

  forgetHost(hostId: string): void {
    this.diffs.forgetHost(hostId)
  }

  forgetScope(): void {
    this.diffs.forgetScope()
  }

  private async request(connection: HostConnection, target: PullRequestDiffTarget) {
    const pr = await this.deps.directory.prRef({ hostId: connection.hostId, projectPath: target.projectPath, number: target.number }, connection)
    return { ...pr, commitSha: target.commitSha ?? undefined, path: target.path ?? undefined }
  }
}
