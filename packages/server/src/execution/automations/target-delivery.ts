import type { Automation, AutomationRun } from '@solus/contracts/types'
import { ownerKeyOf, type Actor } from '../../admission/actor'
import { hostUserKey } from '../../host/host-user'
import { enforce, hostPolicies } from '../../host/policy/host-policy-store'
import { attachRunSession, automationHomeOf, automationTarget, loadAutomation } from '../../data/automations/automations-store'
import { resolveHomePath } from '../../platform/paths'
import type { SessionRuntime, SessionRunRequest } from '../session-runtime'
import type { QueuedRequest } from '../sessions/session-request-queue'

export function targetForOwner(automationId: string, sessionId: string, actor: Actor) {
  const home = automationHomeOf(automationId)
  const owner = actor.principal.kind === 'system' ? hostUserKey() : ownerKeyOf(actor)
  if (!home || home.ownerKey !== owner) throw new Error('The automation owner cannot use this session.')
  return { ...automationTarget(sessionId, owner, home.organizationId), organizationId: home.organizationId }
}

export function checkTargetDelivery(rt: SessionRuntime, run: SessionRunRequest): void {
  if (!run.actor || !run.automationId) throw new Error('The automation owner must resume this prompt.')
  rt.dispatch.assertSessionCurrent(run.sessionId)
  if (rt.sessionSync?.newerCopyOf(run.sessionId)) throw new Error('The target session has a newer copy on another host.')
  const target = targetForOwner(run.automationId, run.sessionId, run.actor)
  const { input } = run
  const active = rt.activeSessions.get(run.sessionId)
  if (target.provider !== input.provider || (active && active.backendId !== input.provider)
    || resolveHomePath(target.cwd) !== resolveHomePath(input.workingDirectory)) {
    throw new Error('The target session changed provider or folder. Check the automation before retrying.')
  }
  input.permissionMode = rt.sessionPermissionModes.get(run.sessionId) ?? input.permissionMode
  enforce(hostPolicies().forWork(target.organizationId).runDenial({ provider: input.provider, model: input.model, mode: input.permissionMode }))
}

export function markTargetDelivery(run: SessionRunRequest, queued: boolean): void {
  if (!run.automationId || !run.runId) return
  attachRunSession(run.automationId, run.runId, run.sessionId, undefined, undefined, {
    queued, provider: run.input.provider, cwd: run.input.workingDirectory,
  })
}

export async function queueAutomationTarget(rt: SessionRuntime, automation: Automation, run: AutomationRun,
  sessionId: string, cwd: string, prompt: string, actor: Actor, signal: AbortSignal): Promise<{ entry: QueuedRequest; done: Promise<{ output?: string }> }> {
  const target = targetForOwner(automation.id, sessionId, actor)
  if (resolveHomePath(target.cwd) !== cwd) throw new Error('The target session moved during the pre-run script.')
  const { input } = await rt.dispatch.unattendedRunInput(sessionId)
  input.rateLimitBehavior = 'queue'
  input.workingDirectory = resolveHomePath(input.workingDirectory)
  await rt.dispatch.admitTurn({ session: {
    sessionId, agentSessionId: input.agentSessionId, provider: input.provider,
    workingDirectory: input.workingDirectory, organizationId: target.organizationId,
  } }, actor)
  await rt.seatForTurn(actor, input.provider)
  const request: SessionRunRequest = {
    automationId: automation.id, runId: run.id, actor, input, sessionId, tools: [],
    target: { kind: 'session', sessionId },
    options: {
      prompt, displayPrompt: prompt, promptSource: 'automation', via: 'automation',
      clientPromptId: `automation:${run.id}`, delivery: automation.action.delivery ?? 'queue',
      sender: { kind: 'automation', automationId: automation.id, name: automation.name },
    },
  }
  if ((await loadAutomation(automation.id))?.updatedAt !== automation.updatedAt) throw new Error('The automation changed before delivery.')
  signal.throwIfAborted()
  if (rt.isShuttingDown || rt.workspaceMoves.has(sessionId)) throw new Error('The target session is not available.')
  checkTargetDelivery(rt, request)
  const { queueId, done } = rt.scheduler.enqueueRequest(request, { sessionId, reason: 'busy' })
  const entry = rt.scheduler.requestQueue.get(sessionId)?.find(item => item.queueId === queueId)
  if (!entry) throw new Error('The session could not queue the automation.')
  return { entry, done }
}
