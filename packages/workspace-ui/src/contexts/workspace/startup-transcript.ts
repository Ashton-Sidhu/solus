import { INITIAL_HISTORY_TURNS, sessionHistoryReader } from '@solus/client-core/session-history-page'
import type { SessionHistoryPageRequest } from '@solus/contracts/session-history'
import { serverConnections } from '@solus/client-core/server-connections'
import { hostCatalog } from '@solus/client-core/host-catalog'
import { loadPersistedTabs } from './tab-persistence'
import { afterPaint } from '../../lib/after-paint'
import { checkoutPlace, runDirectoryName, runHost, workingPlace } from './run-location'

/**
 * Coordinates boot-time prefetching and first-paint signaling for the restored
 * active conversation without importing the workspace or component graph.
 */
export class StartupTranscriptCoordinator {
  private startupTabId: string | undefined
  private readonly paintWaiters = new Set<() => void>()

  /** Background stores wait for the restored transcript, with recovery for an
   * empty/failed restore or a hidden client that cannot report a paint. */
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
      const serverId = tab.serverInstallationId
        ? hostCatalog.hosts().find((server) => server.installationId === tab.serverInstallationId)?.id ?? runHost(tab)
        : runHost(tab)
      // A tab on a gone host, or on a host that is not its session's machine,
      // restores read-only, from its copy in Solus Cloud (`hydrateTab`).
      if (tab.runnerNotHere || serverConnections.presenceOf(serverId) === 'gone') return
      const api = serverConnections.apiFor(serverId)
      this.startupTabId = tab.tabId
      performance.mark('solus.boot.transcript.requested')
      const pageRequest: SessionHistoryPageRequest = {
        sessionId: tab.sessionId || tab.agentSessionId,
        projectPath: workingPlace(tab)?.path ?? runDirectoryName(tab),
        provider: tab.provider,
        turnLimit: INITIAL_HISTORY_TURNS,
        deferArtifactHtml: true,
        replyLayout: true,
        knownHistoryBlocks: [],
      }
      return sessionHistoryReader
        .prefetch(api, serverId, pageRequest, { maxAgeMs: 30_000 })
        .then(() => { performance.mark('solus.boot.transcript.received') })
        .catch(() => {})
    } catch {
      // A stale snapshot must never stop boot. Normal restoration owns errors and
      // reconnect retries.
    }
  }

  markApplied(tabId: string): void {
    if (tabId !== this.startupTabId) return
    performance.mark('solus.boot.transcript.applied')
  }

  /** Called by the visible conversation only after its rows are in the DOM.
   * Two frames include a paint opportunity; this is not a GPU presentation timestamp. */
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
