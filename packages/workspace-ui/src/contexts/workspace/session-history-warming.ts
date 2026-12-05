import { INITIAL_HISTORY_TURNS, sessionHistoryReader } from '@solus/client-core/session-history-page'
import { SessionHistoryWarmer } from '@solus/client-core/session-history-warmer'
import { serverConnections } from '@solus/client-core/server-connections'
import type { SessionHistoryPageRequest } from '@solus/contracts/session-history'
import type { SessionRecord } from '@solus/contracts/types'
import { hosts } from '../hosts/hosts.svelte'
import { findOpenTabForSession } from '../../lib/sessionUtils'
import { startupTranscript } from './startup-transcript'
import type { WorkspaceContext } from './workspace.context.svelte'

const LARGE_SESSION_BYTES = 16 * 1024 * 1024

function warmPageRequest(record: SessionRecord): SessionHistoryPageRequest {
  return {
    sessionId: record.sessionId,
    projectPath: record.projectPath || record.cwd || undefined,
    provider: record.provider,
    turnLimit: INITIAL_HISTORY_TURNS,
    deferArtifactHtml: true,
    replyLayout: true,
    knownHistoryBlocks: [],
  }
}

export function createSessionHistoryWarmer(workspace: Pick<WorkspaceContext, 'tabs' | 'sessions' | 'tabOrder'>): SessionHistoryWarmer<SessionRecord> {
  const isWarmable = (serverId: string) =>
    hosts.hasExecution(serverId) && serverConnections.readinessFor(serverId).readiness === 'ready'
  return new SessionHistoryWarmer<SessionRecord>({
    begin: (serverId) => isWarmable(serverId)
      ? () => isWarmable(serverId) && globalThis.document?.visibilityState !== 'hidden'
      : null,
    waitUntilReady: () => startupTranscript.afterPaint(),
    readKeys: (serverId) => sessionHistoryReader.cache.readKeys(serverId),
    savedAt: (serverId, record) => sessionHistoryReader.cache.savedAt(serverId, warmPageRequest(record)),
    skips: (serverId, record) => record.status === 'running'
      || (record.size ?? 0) >= LARGE_SESSION_BYTES
      || !!findOpenTabForSession(record.sessionId, workspace.tabs, workspace.sessions.byId, workspace.tabOrder, undefined, serverId),
    read: (serverId, record) => sessionHistoryReader.open(serverConnections.apiFor(serverId), serverId, warmPageRequest(record)),
  }, { maxSessions: 15, concurrency: 3, maxCharacters: 8 * 1024 * 1024 })
}

export function byRecentActivity(records: readonly SessionRecord[]): SessionRecord[] {
  return [...records].sort((left, right) => right.lastActivityAt - left.lastActivityAt)
}
