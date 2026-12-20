import { cutText } from '@solus/contracts/text-cut'
import type { SessionRuntime } from '../session-runtime'
import { HOST_ACTOR, type AgentVia } from '../../admission/actor'
import { getIndexedSession } from '../../db/session-indexer'
import { ANY_ORGANIZATION } from '../../admission/principal'
import { toolCallActor } from '../../admission/workspace-tool-authority'
import { projectsFor } from '../../data/projects/projects'
import { workingTaskOfSession } from '../../data/tasks/task-sessions'
import { codeHostFor, pullRequestForHead, pushHeadFor } from '../../prs/code-host'
import { lastTurnEnding } from './exchange-reports'
import { SessionOrchestrator } from './session-orchestrator'

export function orchestrateSessions(sessionRuntime: SessionRuntime): SessionOrchestrator {
  const orchestrator = new SessionOrchestrator({
    activeExchangeIdsFor: (sessionId) => sessionRuntime.activeExchangeIdsFor(sessionId),
    queuedExchanges: () => sessionRuntime.scheduler.queuedExchanges(),
    sessionMeta: (sessionId) => getIndexedSession(sessionId),
    recordedSessionMeta: (sessionId) => sessionRuntime.history.sessionInfoOrRecord(sessionId),
    createSession: (order) => {
      const senderSessionId = order.sourceSessionId ?? order.delegation?.parentSessionId
      return sessionRuntime.dispatch.createSession(senderSessionId ? { ...order, sender: { kind: 'agent', ...senderAgent(senderSessionId), forwarded: order.forwarded } } : order)
    },
    promptSession: (sessionId, prompt, delivery, { senderSessionId, forwarded, ...order }) => sessionRuntime.dispatch.promptSession(sessionId, prompt, delivery, {
      ...order,
      actor: senderSessionId ? sessionRuntime.actorOfSession(senderSessionId) : toolCallActor(),
      sender: senderSessionId ? { kind: 'agent', ...senderAgent(senderSessionId), forwarded } : undefined,
    }),
    releaseRateLimit: (sessionId, senderSessionId) => sessionRuntime.rateLimitPark.releaseHeld(sessionId, (senderSessionId ? sessionRuntime.actorOfSession(senderSessionId) : toolCallActor()) ?? HOST_ACTOR),
    stopSession: (id, senderSessionId) => senderSessionId
      ? sessionRuntime.stopSession(id, sessionRuntime.actorOfSession(senderSessionId) ?? HOST_ACTOR, senderAgent(senderSessionId))
      : sessionRuntime.stopSession(id, toolCallActor() ?? HOST_ACTOR),
    respondToPermission: (askingSessionId, questionId, optionId, updatedPlan) => sessionRuntime.inputRequests.respondToPermission(askingSessionId, questionId, optionId, updatedPlan, HOST_ACTOR),
    pendingInputEvents: (sessionId) => sessionRuntime.inputRequests.pendingInputEventsForSession(sessionId),
    replaceQueuedPrompt: (sessionId, queueId, text, reportExchangeIds, exchangeIds) => sessionRuntime.scheduler.replaceQueuedPrompt(sessionId, queueId, text, reportExchangeIds, exchangeIds),
    hasQueuedPrompt: (sessionId, queueId) => sessionRuntime.scheduler.hasQueuedPrompt(sessionId, queueId),
    cancelQueuedPrompt: (sessionId, queueId) => sessionRuntime.scheduler.cancelQueued(sessionId, queueId),
    turnEnding: (provider, sessionId, projectScope) => lastTurnEnding((limit) => sessionRuntime.history.loadSession(provider, sessionId, projectScope, limit)),
    turnOrganization: (sessionId) => sessionRuntime.turnOrganization(sessionId),
    project: (projectId, senderSessionId) => {
      const actor = (senderSessionId ? sessionRuntime.actorOfSession(senderSessionId) : undefined) ?? HOST_ACTOR
      return projectsFor(actor).get(projectId)
    },
    taskIdFor: async (sessionId) => (await workingTaskOfSession(ANY_ORGANIZATION, sessionId))?.issueId,
    emit: (sessionId, event) => {
      sessionRuntime.publish(sessionId, event)
      const session = sessionRuntime.activeSessions.get(sessionId)
      if (session?.agentSessionId) sessionRuntime.backendFor(session.backendId).keepHostEvent?.(session.agentSessionId, event)
    },
    invalidatePlanCaches: (sessionId) => sessionRuntime.history.invalidatePlanCaches(sessionId),
    recordActivity: (subject, actor, kind) => sessionRuntime.recordActivity(subject, actor, kind),
    trackWork: (work) => sessionRuntime.trackUpdateWork(work),
    repliesEnded: (senderSessionId) => sessionRuntime.providerEvents.endBackgroundWait(senderSessionId),
    delegatedRequestChanged: (sessionId) => sessionRuntime.statuses.delegatedRequestChanged(sessionId),
    needsUserAction: (sessionId) => !!sessionRuntime.backgroundTasks.userAction(sessionId),
  }, {
    findPullRequest: async (checkout, projectScope) => {
      if (!checkout.branch) return null
      const scope = checkout.repoRoot ?? projectScope
      const host = await codeHostFor(scope)
      const pullRequest = host ? await pullRequestForHead(host, await pushHeadFor(host, scope, checkout.branch)) : undefined
      return pullRequest ? { number: pullRequest.number, url: pullRequest.url } : null
    },
  }, sessionRuntime.runLedger)
  sessionRuntime.useOrchestration(orchestrator)
  return orchestrator
}

function senderAgent(sessionId: string): AgentVia {
  const meta = getIndexedSession(sessionId)
  const agent: AgentVia = { sessionId }
  if (meta?.provider) agent.provider = meta.provider
  const title = meta?.customTitle || meta?.slug || (meta?.firstMessage && cutText(meta.firstMessage, 80))
  if (title) agent.title = title
  return agent
}
