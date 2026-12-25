import { loadSessionHistoryPage } from '@solus/client-core/session-history-page'
import type { SessionHistoryPageRequest } from '@solus/contracts/session-history'
import type { Message, Session, WatchSessionResult } from '@solus/contracts/types'
import { sameMessageContent, sameMessagePrefixItem } from './session-open-cache'
import { loadSessionTranscript, type SessionTranscriptLoadArgs, type SessionTranscriptLoadResult } from './session-transcript'
import type { SurfaceContext } from '../app/surface-context.svelte'
import type { WorkspaceContext } from './workspace.context.svelte'

type FitWorkspace = SurfaceContext & Pick<WorkspaceContext, 'eventReducer' | 'dispatch' | 'apiFor' | 'sessionFor' | 'applyRuntimeAttach' | 'applyWatchReply'>

const SEND_CLOCK_SKEW_MS = 60_000

function localRowsToKeep(session: Session, incoming: readonly Message[], unsent: Message | undefined): Message[] {
  const incomingIds = new Set(incoming.map((message) => message.id))
  const activityIds = new Set(incoming.flatMap((message) => message.activity ? [message.activity.id] : []))
  const newest = incoming.at(-1)?.timestamp ?? -Infinity
  const failure = session.terminalFailure
  return session.messages.filter((message) => {
    if (incomingIds.has(message.id)) return false
    if (message === unsent) {
      return !incoming.some((row) => row.role === 'user' && row.content === message.content
        && row.timestamp >= message.timestamp - SEND_CLOCK_SKEW_MS)
    }
    if (message.timestamp < newest) return false
    if (message.activity) return !activityIds.has(message.activity.id)
    return !!failure && message.role === 'system' && message.content === failure.content
  })
}

export function applyReloadedTranscript(session: Session, transcript: SessionTranscriptLoadResult, unsent?: Message): void {
  const { messages: incoming } = transcript
  const kept = localRowsToKeep(session, incoming, unsent)
  const shown = session.messages
  const sharesFirstRow = !transcript.truncated && !session.historyTruncated
  const anchor = sharesFirstRow ? 0 : incoming.length > 0 ? shown.findIndex((message) => sameMessagePrefixItem(message, incoming[0])) : -1
  const start = Math.max(anchor, 0)
  let shared = 0
  if (anchor >= 0) {
    while (shared < incoming.length && start + shared < shown.length && sameMessageContent(shown[start + shared], incoming[shared])) shared++
  }
  shown.splice(start + shared, shown.length, ...incoming.slice(shared), ...kept)
  session.progress = transcript.progress
  if (start > 0) return
  session.historyTruncated = transcript.truncated
  session.historyCursor = transcript.before
  session.historyPendingMessages = transcript.pendingMessages
}

export interface OpenedTurns {
  pageTurn: number | undefined
  watchedTurn: number | undefined
}

export async function fitTranscriptToWatch(
  workspace: FitWorkspace, tabId: string, session: Session | null, turns: OpenedTurns,
  request: SessionHistoryPageRequest, transcriptArgs: Omit<SessionTranscriptLoadArgs, 'history'>,
): Promise<WatchSessionResult | undefined> {
  if (!session || turns.pageTurn === turns.watchedTurn) return
  workspace.eventReducer.dropHeldEvents(session.id)
  let watched: WatchSessionResult | undefined
  const api = workspace.apiFor(tabId)
  const history = loadSessionHistoryPage(api, { ...request, openSession: true }, undefined, 0, {
    onOpened: (opened) => { watched = opened.resumedWatch },
  })
  const transcript = await loadSessionTranscript(workspace, { ...transcriptArgs, history })
  if (workspace.sessionFor(tabId) !== session) return
  applyReloadedTranscript(session, transcript, workspace.dispatch.unsentPrompt(session))
  workspace.eventReducer.rebuildAgentConversations(session)
  if (!watched) return
  workspace.applyRuntimeAttach(tabId, watched.runtime)
  workspace.applyWatchReply(session, watched)
  return watched
}
