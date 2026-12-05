import type { PrChecksSnapshot } from '@solus/contracts/checks-rpc-types'
import { createLogger } from '../../logger'
import type { Provider } from '../../providers/types'
import type { RepoRef } from '@solus/contracts/providers'
import { reviewTargetForRepo } from './provider-handlers'
import { prIndex } from '../../prs/pr-index'
import type { SolusServer } from '../server'

const log = createLogger('main', 'checks-handlers')
const STALE_MS = 30_000
const FORGET_MS = 10 * STALE_MS
const CACHE_CAPACITY = 64

interface RepoChecksCache {
  repo: RepoRef
  provider: Provider
  readAt: Map<number, number>
  reading: Map<number, Promise<boolean>>
}

const caches = new Map<string, RepoChecksCache>()

function ensureCache(repo: RepoRef, provider: Provider): RepoChecksCache {
  const key = repoKey(repo)
  const cache = caches.get(key) ?? { repo, provider, readAt: new Map(), reading: new Map() }
  caches.delete(key)
  caches.set(key, cache)
  const oldest = caches.keys().next()
  if (caches.size > CACHE_CAPACITY && !oldest.done) caches.delete(oldest.value)
  return cache
}

async function readChecks(cache: RepoChecksCache, numbers: readonly number[]): Promise<boolean> {
  const now = Date.now()
  for (const [number, readAt] of cache.readAt) if (now - readAt >= FORGET_MS) cache.readAt.delete(number)
  const stale = numbers.filter((number) =>
    !cache.reading.has(number) && now - (cache.readAt.get(number) ?? 0) >= STALE_MS)
  if (stale.length > 0) {
    const read = (async () => {
      try {
        const checks = await cache.provider.review.listChecks(cache.repo, stale)
        prIndex.absorbChecks(cache.repo, cache.provider, checks)
        const readAt = Date.now()
        for (const number of stale) cache.readAt.set(number, readAt)
        return false
      } catch (err) {
        log.warn('checks_read_failed', { key: repoKey(cache.repo), error: err instanceof Error ? err.message : String(err) })
        return true
      } finally {
        for (const number of stale) cache.reading.delete(number)
      }
    })()
    for (const number of stale) cache.reading.set(number, read)
  }
  const reads = new Set(numbers.flatMap((number) => cache.reading.get(number) ?? []))
  const failed = await Promise.all(reads)
  return failed.some(Boolean)
}

interface ChecksHandlersDeps {
  resolveReviewTarget?: typeof reviewTargetForRepo
}

export function registerChecksHandlers(server: SolusServer, deps: ChecksHandlersDeps = {}): void {
  const resolveReviewTarget = deps.resolveReviewTarget ?? reviewTargetForRepo
  server.register('prChecks', async (args) => {
    const [requestedRepo, numbers = []] = args
    const { repo, provider } = resolveReviewTarget(requestedRepo)
    const cache = ensureCache(repo, provider)
    const loadFailed = await readChecks(cache, numbers)
    return {
      repo: cache.repo,
      checks: prIndex.checksFor(cache.repo, numbers),
      loadFailed,
    } satisfies PrChecksSnapshot
  })
}

function repoKey(repo: RepoRef): string {
  return `${repo.host}/${repo.owner}/${repo.repo}`
}
