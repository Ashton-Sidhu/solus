import { INITIAL_HISTORY_TURNS, sessionHistoryReader } from '@solus/client-core/session-history-page'
import { sessionHistoryCache } from '@solus/client-core/session-history-cache'
import { materializeSessionTranscript } from './session-transcript'
import { startupTranscript } from './startup-transcript'
import type { PersistedTabs } from './tab-persistence'
import type { WorkspaceContext } from './workspace.context.svelte'
import { checkoutGit, runDirectoryName, runHost } from './run-location'

/** Seed the selected conversation during component setup, before its first
 * render. No metadata requests, live watch, or secondary store loads belong here. */
export function materializeStartupTranscript(ctx: WorkspaceContext, snapshot: PersistedTabs): void {
  const tabId = ctx.activeTabId
  const saved = snapshot.tabs.find((tab) => tab.tabId === tabId)
  const session = ctx.sessionFor(tabId)
  if (!saved?.agentSessionId || !saved.provider || saved.pendingFork || !session) return
  const displayCwd = runDirectoryName(session.run)
  const loadPath = checkoutGit(saved)?.worktreePath || displayCwd
  const request = {
    sessionId: saved.sessionId || saved.agentSessionId,
    projectPath: loadPath,
    provider: saved.provider,
    turnLimit: INITIAL_HISTORY_TURNS,
    deferArtifactHtml: true,
    replyLayout: true,
  }
  const page = sessionHistoryReader.peekPrefetched(ctx.apiFor(tabId), request)
    ?? (saved.status !== 'running' && saved.status !== 'connecting'
      ? sessionHistoryCache.getSync(runHost(session.run), request) ?? undefined
      : undefined)
  if (!page) return
  const transcript = materializeSessionTranscript(ctx, {
    sessionId: saved.sessionId || saved.agentSessionId,
    loadPath,
    displayCwd,
    provider: saved.provider,
    ctx: ctx.ctxFor(tabId),
    turnLimit: INITIAL_HISTORY_TURNS,
  }, page)
  session.messages.splice(0, session.messages.length, ...transcript.messages)
  session.historyTruncated = transcript.truncated
  session.historyCursor = transcript.before
  session.historyPendingMessages = transcript.pendingMessages
  session.progress = transcript.progress
  ctx.eventReducer.rebuildAgentConversations(session)
  ctx.lifecycle.recomputeChangedFiles(tabId)
  session.loadingHistory = false
  if (transcript.endsInRefusedLogin) ctx.offerSignInAgain(session.id, session)
  if (session.messages.length) startupTranscript.markApplied(tabId)
}
