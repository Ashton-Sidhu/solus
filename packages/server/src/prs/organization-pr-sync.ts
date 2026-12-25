import type { PrSyncChange } from '@solus/contracts/providers'
import { SESSION_LIST_IDLE_MS } from '@solus/contracts/session-state'
import { liveSessionBranches } from '../data/sessions/session-records'
import { PrSync, type RepositoryReader } from './pr-sync'

export function organizationPrSync(publish: (change: PrSyncChange, organizationId: string) => void): PrSync {
  let running = new Set<string>()
  let readersByRepository = new Map<string, RepositoryReader>()
  return new PrSync({
    publish: (change, reader) => { if (reader) publish(change, reader.organizationId) },
    isSessionBusy: (sessionId) => running.has(sessionId),
    liveCheckouts: async (now) => {
      const live = await liveSessionBranches(now - SESSION_LIST_IDLE_MS)
      running = new Set(live.filter((session) => session.isRunning).map((session) => session.sessionId))
      readersByRepository = new Map(live.map((session) => [session.repositoryKey.toLowerCase(), { personKey: session.ownerKey, organizationId: session.organizationId }] as const))
      return live.map((session) => ({ projectScope: session.repositoryKey, branch: session.branch, sessionId: session.sessionId }))
    },
    repositoryReader: (repositoryKey) => readersByRepository.get(repositoryKey) ?? null,
    pollsForInterest: true,
  })
}
