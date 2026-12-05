import type { PrDiffChangeType, PrDiffFileContents, PullRequest } from '@solus/contracts/providers'
import { Listeners } from '../../lib/listeners'
import type { HostConnection } from '../hosts/host-connections'
import { nextDiffCursor, retainPullRequestDiffPage, type PullRequestDiffPage } from './lib/pull-request-diff-pages'
import { memoryOfflineCacheDatabase, OfflineCache } from '@solus/client-core/offline-cache'
import { detailKey, type PullRequestDirectory, type PullRequestRef } from './pull-request-directory'
import { HostReads, IDLE, UNREACHABLE, type LoadState } from './pull-request-reads'


export interface PullRequestDiffRef extends PullRequestRef {
  commitSha?: string
}

export type PullRequestRevision = Pick<PullRequest, 'baseSha' | 'headSha'>

export interface PullRequestDiff {
  revision: PullRequestRevision
  pages: readonly PullRequestDiffPage[]
}

export interface DiffFile {
  oldPath: string
  newPath: string
  changeType: PrDiffChangeType
}

function diffKey(ref: PullRequestDiffRef): string {
  return `${detailKey(ref)}\u0000${ref.commitSha ?? ''}`
}

function diffCacheKey(ref: PullRequestDiffRef): string {
  return `diff:${ref.projectPath}:${ref.number}:${ref.commitSha ?? ''}`
}

export class PullRequestDiffs {
  readonly changes = new Listeners()
  private readonly diffs = new Map<string, LoadState<PullRequestDiff>>()
  private readonly reads: HostReads

  constructor(
    private readonly connectionFor: (hostId: string) => HostConnection | null,
    private readonly directory: Pick<PullRequestDirectory, 'prRef'>,
    private readonly cache: OfflineCache = new OfflineCache(memoryOfflineCacheDatabase()),
  ) {
    this.reads = new HostReads(this.changes, connectionFor, cache)
  }

  diffOf = (ref: PullRequestDiffRef): LoadState<PullRequestDiff> => this.diffs.get(diffKey(ref)) ?? IDLE

  async load(ref: PullRequestDiffRef, revision: PullRequestRevision): Promise<void> {
    await this.reads.read(this.diffs, diffKey(ref), ref.hostId, diffCacheKey(ref), async (connection) => {
      const slice = await connection.api.prGetDiff({ ...await this.directory.prRef(ref, connection), ...revision, commitSha: ref.commitSha })
      return { revision, pages: retainPullRequestDiffPage([], null, slice) }
    })
  }

  canLoadMore(ref: PullRequestDiffRef): boolean {
    const state = this.diffOf(ref)
    return state.kind === 'loaded' && nextDiffCursor(state.value.pages) !== null
  }

  async loadMore(ref: PullRequestDiffRef): Promise<void> {
    await this.reads.read(this.diffs, diffKey(ref), ref.hostId, diffCacheKey(ref), async (connection, previous) => {
      const cursor = previous ? nextDiffCursor(previous.pages) : null
      if (!previous || cursor === null) throw new Error('There are no more changes to read.')
      const slice = await connection.api.prGetDiff({ ...await this.directory.prRef(ref, connection), ...previous.revision, commitSha: ref.commitSha, cursor })
      return { revision: previous.revision, pages: retainPullRequestDiffPage(previous.pages, cursor, slice) }
    })
  }

  async fileContents(ref: PullRequestDiffRef, file: DiffFile): Promise<PrDiffFileContents> {
    const state = this.diffOf(ref)
    const diff = state.kind === 'loaded' ? state.value : state.kind === 'idle' ? null : state.previous
    if (!diff) throw new Error('Read the diff before its files.')
    const cacheKey = `contents:${ref.projectPath}:${ref.number}:${ref.commitSha ?? ''}:${diff.revision.headSha}:${file.oldPath}:${file.newPath}`
    const connection = this.connectionFor(ref.hostId)
    try {
      if (!connection) throw new Error(UNREACHABLE)
      const contents = await connection.api.prGetDiffFileContents({ ...await this.directory.prRef(ref, connection), ...diff.revision, commitSha: ref.commitSha, ...file })
      void this.cache.write(ref.hostId, cacheKey, contents)
      return contents
    } catch (error) {
      const kept = await this.cache.read<PrDiffFileContents>(ref.hostId, cacheKey)
      if (kept) return kept
      throw error
    }
  }

  forgetHost(hostId: string): void {
    this.reads.forgetHost(this.diffs, hostId)
    this.changes.notify()
  }
}
