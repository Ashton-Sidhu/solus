import { sessionHistoryReader } from '@solus/client-core/session-history-page'
import { sessionLoadPageRequest } from '@solus/client-core/session-loader'
import { serverConnections } from '@solus/client-core/server-connections'
import { hostCatalog } from '@solus/client-core/host-catalog'
import { loadPersistedTabs } from './tab-persistence'
import { afterPaint } from '../../lib/after-paint'
import { checkoutPlace, runDirectoryName, runHost, workingPlace } from './run-location'

export class StartupTranscriptCoordinator {
  private startupTabId: string | undefined
  private readonly paintWaiters = new Set<() => void>()

  async afterPaint(): Promise<void> {
    await afterPaint()
    if (!this.startupTabId || performance.getEntriesByName('solus.boot.transcript.painted').length) return
    await new Promise<void>((resolve) => {
      const finish = () => {
        clearTimeout(timeout)
        this.paintWaiters.delete(finish)
        resolve()
      }
      const timeout = setTimeout(finish, 2_000)
      this.paintWaiters.add(finish)
    })
    await afterPaint()
  }

  prefetch(): Promise<void> | undefined {
    try {
      const snapshot = loadPersistedTabs()
      const tab = snapshot?.tabs.find((candidate) => candidate.tabId === snapshot.activeTabId)
      if (!tab?.agentSessionId || !tab.provider || tab.pendingFork || !checkoutPlace(tab)?.path) return
      const serverId = tab.serverHostId
        ? hostCatalog.hosts().find((server) => server.hostId === tab.serverHostId)?.id ?? runHost(tab)
        : runHost(tab)
      if (tab.runnerNotHere || serverConnections.presenceOf(serverId) === 'gone') return
      const api = serverConnections.apiFor(serverId)
      void sessionHistoryReader.cache.readKeys(serverId)
      this.startupTabId = tab.tabId
      performance.mark('solus.boot.transcript.requested')
      const pageRequest = sessionLoadPageRequest({
        serverId,
        source: 'host',
        sessionId: tab.sessionId || tab.agentSessionId,
        projectPath: workingPlace(tab)?.path ?? runDirectoryName(tab),
        provider: tab.provider,
      }, request => sessionHistoryReader.cache.savedAt(serverId, request) !== undefined, { allowCold: true, replyLayout: true })
      return sessionHistoryReader
        .prefetch(api, serverId, pageRequest, { maxAgeMs: 30_000 })
        .then(() => { performance.mark('solus.boot.transcript.received') })
        .catch(() => {})
    } catch {
    }
  }

  markApplied(tabId: string): void {
    if (tabId !== this.startupTabId) return
    performance.mark('solus.boot.transcript.applied')
  }

  observePaint(tabId: string): (() => void) | undefined {
    if (tabId !== this.startupTabId || !performance.getEntriesByName('solus.boot.transcript.applied').length
      || performance.getEntriesByName('solus.boot.transcript.painted').length) return
    let frame: number | undefined
    const stop = () => {
      if (frame !== undefined) cancelAnimationFrame(frame)
      document.removeEventListener('visibilitychange', schedule)
    }
    const schedule = () => {
      if (frame !== undefined) cancelAnimationFrame(frame)
      if (document.visibilityState !== 'visible') return
      frame = requestAnimationFrame(() => {
        frame = requestAnimationFrame(() => {
          if (document.visibilityState !== 'visible') return
          performance.mark('solus.boot.transcript.painted')
          for (const finish of this.paintWaiters) finish()
          stop()
        })
      })
    }
    document.addEventListener('visibilitychange', schedule)
    schedule()
    return stop
  }
}

export const startupTranscript = new StartupTranscriptCoordinator()
