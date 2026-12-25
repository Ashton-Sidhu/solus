import type { PrListRevision, PrListStat, RepoRef } from '@solus/contracts/providers'
import type { HostApi } from './host-api'

interface Pending {
  revision: PrListRevision
  resolve: (row: PrListStat | undefined) => void
}

const queues = new WeakMap<HostApi, Map<string, Pending[]>>()

// Combine visibility notifications from the same scroll frame before crossing the host link.
export function requestPrListStat(api: HostApi, repo: RepoRef, revision: PrListRevision): Promise<PrListStat | undefined> {
  const groups = queues.get(api) ?? new Map<string, Pending[]>()
  queues.set(api, groups)
  const key = JSON.stringify([repo.host, repo.owner, repo.repo])
  const { number, headSha, baseSha } = revision
  return new Promise((resolve) => {
    const entry = { revision: { number, headSha, baseSha }, resolve }
    const group = groups.get(key)
    if (group) {
      group.push(entry)
      return
    }
    const pending = [entry]
    groups.set(key, pending)
    const target = { host: repo.host, owner: repo.owner, repo: repo.repo }
    setTimeout(() => {
      groups.delete(key)
      for (let i = 0; i < pending.length; i += 100) void send(api, target, pending.slice(i, i + 100))
    }, 40)
  })
}

async function send(api: HostApi, repo: RepoRef, pending: Pending[]): Promise<void> {
  const unique = new Map(pending.map(({ revision }) => [revision.number, revision]))
  let rows: PrListStat[]
  try {
    rows = await api.prListStats(repo, [...unique.values()])
  } catch {
    rows = []
  }
  const byNumber = new Map(rows.map((row) => [row.number, row]))
  for (const { revision, resolve } of pending) {
    const row = byNumber.get(revision.number)
    resolve(row && row.headSha === revision.headSha && row.baseSha === revision.baseSha ? row : undefined)
  }
}
