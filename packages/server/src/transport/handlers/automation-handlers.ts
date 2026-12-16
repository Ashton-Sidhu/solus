import { enforce, hostPolicies } from '../../host/policy/host-policy-store'
import { LOCAL_ORGANIZATION_ID } from '../../host/machine-kind'
import type { HandlerCtx, SolusServer } from '../server'
import type { RpcMethod } from '@solus/contracts/rpc'
import type { Automation } from '@solus/contracts/types'
import { RpcAccessError } from '../../admission/access-policy'
import { knownExecutionPreferences } from '@solus/contracts/settings'
import { organizationForNew, recordScopeOf, type RecordScope } from '../../admission/principal'
import { attributionOf } from '../../admission/actor'
import {
  createAutomation,
  listAutomations,
  loadAutomation,
  readAutomation,
  updateAutomation,
  deleteAutomation,
  listRuns,
  listRecentRuns,
  loadRun,
  withAutomationRole,
} from '../../data/automations/automations-store'
import { triggerAutomationRun, cancelAutomationRun } from '../../execution/automations/automation-runner'
import { linkSessionOutput } from '../../data/tasks/task-attachments'
import { createLogger } from '../../logger'

const log = createLogger('main', 'automation-handlers')

async function linkAutomationToSessionTask(
  scope: RecordScope,
  automation: Awaited<ReturnType<typeof loadAutomation>>,
): Promise<void> {
  const sessionId = automation?.createdBy.kind === 'agent' ? automation.createdBy.sessionId : ''
  if (!automation || !sessionId) return
  await linkSessionOutput(scope, sessionId, {
    kind: 'automation',
    targetKey: automation.id,
    title: automation.name,
  }).catch((error) => {
    log.warn('task_automation_link_failed', {
      sessionId,
      automationId: automation.id,
      error: error instanceof Error ? error.message : String(error),
    })
  })
}

export function registerAutomationHandlers(server: SolusServer): void {
  server.register('automationCreate', async (args, ctx) => {
    const [name, action, enabled, trigger, executionPreferences] = args
    const preferences = executionPreferences && knownExecutionPreferences(executionPreferences).preferences
    if (action.targetSessionId && (ctx.principal.kind === 'guest' || ctx.principal.kind === 'runner')) {
      throw new RpcAccessError('automationCreate', ctx.principal.kind, 'Only the session owner can set a target.')
    }
    if (!action.targetSessionId) enforce(hostPolicies().forWork(organizationForNew(ctx.principal)).selectionDenial(action.agentProvider, action.modelId))
    const automation = await createAutomation(name, action, attributionOf(ctx.actor), enabled ?? true, trigger ?? { type: 'manual' }, preferences, organizationForNew(ctx.principal))
    await linkAutomationToSessionTask(recordScopeOf(ctx.principal), automation)
    return withAutomationRole(ctx.actor, automation)
  })

  server.register('automationList', async (_args, ctx) => listAutomations(ctx.actor))

  const readable = async (method: RpcMethod, ctx: HandlerCtx, id: string): Promise<Automation> => {
    const automation = await readAutomation(ctx.actor, id)
    if (!automation) throw new RpcAccessError(method, ctx.principal.kind, 'This automation is not shared with you')
    return automation
  }

  server.register('automationRead', ([id], ctx) => readable('automationRead', ctx, id))

  server.register('automationUpdate', async (args, ctx) => {
    const [id, patch] = args
    const { executionPreferences, ...rest } = patch
    if (rest.action) {
      const current = await loadAutomation(id)
      const next = { ...current?.action, ...rest.action }
      if (current && !next.targetSessionId && next.agentProvider) enforce(hostPolicies().forWork(current.organizationId ?? LOCAL_ORGANIZATION_ID).selectionDenial(next.agentProvider, next.modelId))
    }
    const automation = await updateAutomation(id, executionPreferences === undefined ? rest : { ...rest, executionPreferences: knownExecutionPreferences(executionPreferences).preferences }, ctx.actor)
    await linkAutomationToSessionTask(recordScopeOf(ctx.principal), automation)
    return withAutomationRole(ctx.actor, automation)
  })

  server.register('automationDelete', async (args) => {
    const [id] = args
    return deleteAutomation(id)
  })

  server.register('automationSetEnabled', async (args, ctx) => {
    const [id, enabled] = args
    const automation = await updateAutomation(id, { enabled }, ctx.actor)
    await linkAutomationToSessionTask(recordScopeOf(ctx.principal), automation)
    return withAutomationRole(ctx.actor, automation)
  })

  server.register('automationRun', async (args) => {
    const [id] = args
    const automation = await loadAutomation(id)
    if (!automation) return null
    if (!automation.enabled) return null
    return triggerAutomationRun(automation)
  })

  server.register('automationCancel', async (args) => {
    const [id] = args
    return cancelAutomationRun(id)
  })

  server.register('automationListRuns', async ([id], ctx) => {
    const runs = await listRuns(ctx.actor, id)
    if (!runs.length) await readable('automationListRuns', ctx, id)
    return runs
  })

  server.register('automationRecentRuns', async (args, ctx) => {
    const [perAutomation] = args
    return listRecentRuns(perAutomation, ctx.actor)
  })

  server.register('automationReadRun', async ([automationId, runId], ctx) => {
    const run = await loadRun(ctx.actor, automationId, runId)
    if (!run) await readable('automationReadRun', ctx, automationId)
    return run
  })
}
