import { organizationOfSession } from '../../data/sessions/session-records'
import type { IpcContext } from '@solus/contracts/types'
import type { Actor } from '../../admission/actor'
import { resolveSessionLineageById } from '../../data/sessions/session-lineage'
import { resolveHomePath } from '../../platform/paths'
import { SPAN_SERVICES } from '../../data/insights/registries'
import { runInputFromContext } from '../agents/run-input'
import { actingPreferences } from '../person-settings'
import type { SessionRuntime } from '../session-runtime'
import { offersAdvertisedCommand } from './antigravity-goals'

function compactionTarget(rt: SessionRuntime, ctx: IpcContext) {
  const sessionId = ctx.session.sessionId
  const existing = rt.activeSessions.get(sessionId)
  const lineage = resolveSessionLineageById(sessionId)?.active
  const input = existing?.runInput ?? runInputFromContext(ctx, actingPreferences(ctx.session.organizationId))
  const provider = existing?.backendId ?? lineage?.provider ?? input.provider
  if (provider !== 'codex' && provider !== 'antigravity') throw new Error('Manual compaction is only supported for Codex and Antigravity sessions.')
  const threadId = existing ? existing.agentSessionId : lineage ? lineage.providerSessionId : input.agentSessionId
  if (!sessionId || !threadId || input.forked) {
    throw new Error('Send a first message before you compact this session.')
  }
  return { sessionId, threadId, input, provider }
}

export async function compactSession(rt: SessionRuntime, ctx: IpcContext, actor: Actor): Promise<void> {
  rt.assertNewWorkAllowed()
  const { sessionId, threadId, input, provider } = compactionTarget(rt, ctx)
  if (rt.workspaceMoves.has(sessionId)) throw new Error('Wait for the session to move before compacting its history.')
  const backend = rt.backendFor(provider)
  if (provider === 'antigravity'
    && !await offersAdvertisedCommand(backend, 'compact', resolveHomePath(input.workingDirectory), (await rt.seatForTurn(actor, provider)) ?? undefined)) {
    throw new Error('This Antigravity session does not offer /compact.')
  }
  const controllers = rt.launcher.pendingSetupControllers
  if (rt.statuses.isSessionBusy(sessionId) || controllers.has(sessionId)
    || backend.isSessionRunning(threadId) || backend.getPendingHandles().some((handle) => handle.agentSessionId === threadId)) {
    throw new Error('Wait for the current turn to finish before you compact this session.')
  }
  const controller = new AbortController()
  controllers.set(sessionId, controller)
  const turn = rt.turns.begin(sessionId)
  const releaseLaunch = turn.onStop(() => {
    controller.abort(new Error('Interrupted'))
    if (controllers.get(sessionId) === controller) controllers.delete(sessionId)
    return true
  })
  rt.agentSessionToSession.set(threadId, sessionId)
  let session = rt.activeSessions.get(sessionId)
  if (!session) {
    session = {
      sessionId, agentSessionId: threadId, backendId: provider,
      status: 'completed', pendingInputEvents: [],
      runInput: { ...input, provider, agentSessionId: threadId },
      lastActivityAt: Date.now(), promptCount: 0,
    }
    rt.activeSessions.set(sessionId, session)
  }
  session.lastActivityAt = Date.now()
  rt.statuses.refresh(sessionId)
  try {
    const seat = await rt.seatForTurn(actor, provider)
    const organizationId = await organizationOfSession(sessionId)
    if (controller.signal.aborted || rt.isShuttingDown) throw new Error('Interrupted')
    const run = rt.runAgent({
      organizationId,
      provider, prompt: provider === 'antigravity' ? '/compact' : '', operation: 'compact', tools: [],
      cwd: resolveHomePath(input.workingDirectory),
      permissionMode: input.permissionMode, model: input.model,
      persistence: 'session', service: SPAN_SERVICES.sessions,
      conversation: { kind: 'resume', threadId }, seat: seat ?? undefined,
    }, { sessionId })
    releaseLaunch()
    rt.launcher.stopsWithTurn(turn, sessionId, backend, run.handle)
    void run.done.catch(() => {})
  } catch (error) {
    if (rt.turns.current(sessionId) === turn) {
      rt.statuses.endTurn(sessionId, controller.signal.aborted ? 'interrupted' : 'failed', turn)
      rt.activeSessions.delete(sessionId)
    }
    turn.closeStop()
    throw error
  } finally {
    releaseLaunch()
    if (controllers.get(sessionId) === controller) controllers.delete(sessionId)
  }
}
