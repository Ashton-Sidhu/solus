import { loadSessionHistoryPage } from '@solus/client-core/session-history-page'
import type { SessionHistoryPageRequest } from '@solus/contracts/session-history'
import type { Session, WatchSessionResult } from '@solus/contracts/types'
import { loadSessionTranscript, type SessionTranscriptLoadArgs } from './session-transcript'
import type { SurfaceContext } from '../app/surface-context.svelte'
import type { WorkspaceContext } from './workspace.context.svelte'

type FitWorkspace = SurfaceContext & Pick<WorkspaceContext, 'eventReducer' | 'apiFor' | 'sessionFor' | 'applyRuntimeAttach' | 'applyWatchReply'>

export interface OpenedTurns {
  pageTurn: number | undefined
  watchedTurn: number | undefined
}

export async function fitTranscriptToWatch(
  workspace: FitWorkspace, tabId: string, session: Session | null, turns: OpenedTurns,
  request: SessionHistoryPageRequest, transcriptArgs: Omit<SessionTranscriptLoadArgs, 'history'>,
): Promise<void> {
  if (!session || turns.pageTurn === turns.watchedTurn) return
  workspace.eventReducer.dropHeldEvents(session.id)
  let watched: WatchSessionResult | undefined
  const api = workspace.apiFor(tabId)
  const history = loadSessionHistoryPage(api, { ...request, openSession: true }, undefined, 0, {
    onOpened: (opened) => { watched = opened.resumedWatch },
  })
  const transcript = await loadSessionTranscript(workspace, { ...transcriptArgs, history })
  if (workspace.sessionFor(tabId) !== session) return
  session.messages.splice(0, session.messages.length, ...transcript.messages)
  workspace.eventReducer.rebuildAgentConversations(session)
  session.progress = transcript.progress
  session.historyTruncated = transcript.truncated
  session.historyCursor = transcript.before
  session.historyPendingMessages = transcript.pendingMessages
  if (!watched) return
  workspace.applyRuntimeAttach(tabId, watched.runtime)
  workspace.applyWatchReply(session, watched)
}
