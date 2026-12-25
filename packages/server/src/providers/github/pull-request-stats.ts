import type { PrListRevision, PrListStat, RepoRef } from '@solus/contracts/providers'
import { CachedField } from '../../prs/cached-field'
import { HostBatches, pullRequestByNumber } from './host-batches'
import type { GitHubClient } from './octokit'

const stats = new HostBatches<PrListStat>({
  operation: 'PrListStats',
  perDocument: 100,
  field: pullRequestByNumber(() => 'number headSha: headRefOid baseSha: baseRefOid additions deletions changedFiles'),
})

const cache = new WeakMap<GitHubClient, Map<string, CachedField<PrListStat | null>>>()

export async function readListStats(client: GitHubClient, repo: RepoRef, revisions: PrListRevision[]): Promise<PrListStat[]> {
  const fields = cache.get(client) ?? new Map<string, CachedField<PrListStat | null>>()
  cache.set(client, fields)
  const missing = new Set<number>()
  // CachedField calls its loader synchronously on a miss. Gather only those numbers into one read.
  const batch = Promise.resolve().then(() => missing.size ? stats.read(client, repo, [...missing]) : null)
  const rows = await Promise.all(revisions.map(({ number, headSha, baseSha }) => {
    const key = JSON.stringify([repo.host, repo.owner, repo.repo, number, headSha, baseSha])
    const field = fields.get(key) ?? new CachedField<PrListStat | null>(60_000)
    fields.set(key, field)
    if (fields.size > 1_000) fields.delete(fields.keys().next().value ?? '')
    return field.read(async () => {
      missing.add(number)
      const row = (await batch)?.[`p${number}`]
      return row && row.headSha === headSha && row.baseSha === baseSha ? row : null
    })
  }))
  return rows.filter((row) => row !== null)
}
