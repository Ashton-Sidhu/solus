import { INITIAL_HISTORY_TURNS, sameHistoryPage } from '@solus/client-core/session-history-page'
import { sessionHistoryCache } from '@solus/client-core/session-history-cache'
import type { SessionHistoryPage, SessionHistoryPageRequest } from '@solus/contracts/session-history'
import type { Message, Session } from '@solus/contracts/types'
import { materializeSessionTranscript } from './session-transcript'
import type { WorkspaceContext } from './workspace.context.svelte'
import type { SurfaceContext } from '../app/surface-context.svelte'

/** The workspace members a cached paint reads. */
type SeedWorkspace = Pick<WorkspaceContext, 'sessionFor' | 'ctxFor' | 'eventReducer'> & SurfaceContext

export interface SeededHistoryBox {
  page: SessionHistoryPage | null
}

/**
 * Whether a resting page already painted from device cache matches the host's
 * authoritative response and needs no DOM splice (skipping pages whose tool
 * cards depend on async automation or `html_path` artifact hydration).
 */
export function canReusePaintedPage(
  seeded: SessionHistoryPage | null,
  loaded: SessionHistoryPage | null,
  runningTurnStartedAt: number | undefined,
): boolean {
  if (!seeded || !loaded || runningTurnStartedAt !== undefined) return false
  if (!sameHistoryPage(seeded, loaded)) return false
  return !loaded.messages.some((row) =>
    row.role === 'tool'
    && (row.toolInput?.includes('"html_path"')
      || row.toolName?.endsWith('automation')
      || row.toolName?.endsWith('manage_automations')))
}

export interface SeedCachedSessionOptions {
  workspace: SeedWorkspace
  tabId: string
  serverId: string
  request: SessionHistoryPageRequest & { projectPath: string }
  displayCwd: string
  targetSession: Session
  requireLoadingHistory?: boolean
  applyMessages(session: Session, messages: Message[]): void
  onApplied?(session: Session, cached: SessionHistoryPage): void
}

/**
 * Paint a resting session immediately from L1 memory cache (synchronous) or L2
 * IndexedDB cache (async, before a remote host responds) while the host read
 * runs in parallel. Shared by sidebar opens and cold restored tab hydration.
 */
export function seedCachedSessionTranscript(options: SeedCachedSessionOptions): SeededHistoryBox {
  const { workspace, tabId, serverId, request, displayCwd, targetSession, requireLoadingHistory, applyMessages, onApplied } = options
  const box: SeededHistoryBox = { page: null }
  const canApply = (session: Session | undefined): session is Session =>
    !!session
    && session === targetSession
    && session.messages.length === 0
    && (!requireLoadingHistory || session.loadingHistory)

  const apply = (cached: SessionHistoryPage | null) => {
    if (!cached || cached.messages.length === 0) return
    const session = workspace.sessionFor(tabId)
    if (!canApply(session)) return
    const built = materializeSessionTranscript(workspace, {
      sessionId: request.sessionId,
      loadPath: request.projectPath,
      displayCwd,
      provider: request.provider,
      ctx: workspace.ctxFor(tabId),
      turnLimit: INITIAL_HISTORY_TURNS,
      serverId,
    }, cached)
    if (!canApply(workspace.sessionFor(tabId))) return
    applyMessages(session, built.messages)
    workspace.eventReducer.rebuildAgentConversations(session)
    session.progress = built.progress
    session.historyTruncated = built.truncated
    session.historyCursor = built.before
    session.historyPendingMessages = built.pendingMessages
    session.loadingHistory = false
    box.page = cached
    onApplied?.(session, cached)
  }

  const syncCached = sessionHistoryCache.getSync(serverId, request)
  if (syncCached) apply(syncCached)
  else void sessionHistoryCache.read(serverId, request).then(apply, () => null)
  return box
}
