import type { PrSyncChange } from '@solus/contracts/providers'
import { SESSION_LIST_IDLE_MS } from '@solus/contracts/session-state'
import { liveSessionBranches } from '../data/sessions/session-records'
import { PrSync } from './pr-sync'

export function organizationPrSync(publish: (change: PrSyncChange, organizationId: string) => void): PrSync {
  let running = new Set<string>()
  let readers = new Map<string, string>()
  const readerKey = (organizationId: string, repository: string) => `${organizationId}\0${repository.toLowerCase()}`
  return new PrSync({
    publish: (change, organizationId) => { if (organizationId) publish(change, organizationId) },
    isSessionBusy: (sessionId) => running.has(sessionId),
    liveCheckouts: async (now) => {
      const live = await liveSessionBranches(now - SESSION_LIST_IDLE_MS)
      running = new Set(live.filter((session) => session.isRunning).map((session) => session.sessionId))
      readers = new Map(live.map((session) => [readerKey(session.organizationId, session.repositoryKey), session.ownerKey] as const))
      return live.map((session) => ({ organizationId: session.organizationId, projectScope: session.repositoryKey, branch: session.branch, sessionId: session.sessionId }))
    },
    organizationReader: (organizationId, repository) => readers.get(readerKey(organizationId, repository)) ?? null,
    pollsForInterest: true,
  })
}
