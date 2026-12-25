import type { SessionLoadTarget } from '@solus/client-core/session-loader'
import type { SessionHistoryPage } from '@solus/contracts/session-history'
import { isSessionBusyStatus, type Session, type WatchSessionResult } from '@solus/contracts/types'
import { applyReloadedTranscript, fitTranscriptToWatch } from './running-turn-fit'
import { checkoutGit, runDirectoryName, runHost } from './run-location'
import { sessionListStore } from './session-list.store.svelte'
import { loadSessionTranscript } from './session-transcript'
import { followThreadProvider } from './session.utils'
import type { WorkspaceContext } from './workspace.context.svelte'

export function applyWatch(ctx: WorkspaceContext, tabId: string, session: Session, watched: WatchSessionResult): void {
  const serverId = runHost(session.run)
  if (watched.view) sessionListStore.adoptReadState(serverId, session.id, watched.view)
  if (watched.execution) ctx.sessions.adoptExecution(serverId, session.id, watched.execution)
  ctx.applyRuntimeAttach(tabId, watched.runtime ?? null)
  ctx.applyWatchReply(session, watched)
  if (watched.runtime || ctx.dispatch.unsentPrompt(session)) return
  if (isSessionBusyStatus(session.status)) session.status = 'idle'
  session.rateLimitInfo = null
  session.providerStartup = null
  session.currentActivity = ''
  session.currentTurnStart = null
  session.currentTurnStartedAt = null
}

export async function reloadMissedHistory(ctx: WorkspaceContext, tabId: string, session: Session): Promise<void> {
  const serverId = runHost(session.run)
  const displayCwd = runDirectoryName(session.run)
  const target: SessionLoadTarget = {
    sessionId: session.id,
    serverId,
    source: 'host',
    provider: session.threadProvider ?? session.run.provider ?? ctx.settings.activeAgent,
    projectPath: checkoutGit(session.run)?.worktreePath || displayCwd,
  }
  let opened: Pick<SessionHistoryPage, 'openingDescription' | 'resumedWatch'> | undefined
  ctx.eventReducer.holdEvents(session.id, serverId)
  try {
    // The host may still send this client live events, and opening replays the running turn: without this they show twice.
    await ctx.apiFor(tabId).unwatchSession(session.id)
    ctx.eventReducer.dropHeldEvents(session.id)
    const { request, page } = ctx.sessionLoader.fetchPage(target, {
      allowCold: true, openSession: true, onOpened: (reply) => { opened = reply },
    })
    const loadedPage = await page
    const watched = opened?.resumedWatch
    if (!watched) throw new Error('The host did not attach the session.')
    const isCurrent = () => ctx.sessionFor(tabId) === session
    const transcriptArgs = {
      sessionId: session.id, loadPath: request.projectPath ?? displayCwd, displayCwd,
      provider: target.provider, ctx: ctx.ctxFor(tabId), turnLimit: request.turnLimit, serverId,
    }
    const transcript = await loadSessionTranscript(ctx, { ...transcriptArgs, history: Promise.resolve(loadedPage), shouldApply: isCurrent })
    if (!isCurrent()) return
    const active = opened?.openingDescription?.lineage?.active
    if (active) {
      followThreadProvider(session, active.provider)
      session.agentSessionId = active.providerSessionId
      session.handoffPending = !active.providerSessionId
    }
    const pageTurn = loadedPage.runningTurnStartedAt
    const hasNoSavedTurn = transcript.messages.length === 0 && pageTurn === undefined
    if (!hasNoSavedTurn) {
      applyReloadedTranscript(session, transcript, ctx.dispatch.unsentPrompt(session))
      ctx.eventReducer.rebuildAgentConversations(session)
      ctx.lifecycle.recomputeChangedFiles(tabId)
      for (const planId of transcript.planIds) void ctx.planStore.hydrateAnnotations(planId)
      if (transcript.endsInRefusedLogin) ctx.offerSignInAgain(session.id, session)
    }
    const refitted = await fitTranscriptToWatch(ctx, tabId, session, { pageTurn, watchedTurn: watched.runningTurnStartedAt }, request, transcriptArgs)
    if (isCurrent()) applyWatch(ctx, tabId, session, refitted ?? watched)
  } finally {
    ctx.eventReducer.releaseEvents(session.id)
  }
}
