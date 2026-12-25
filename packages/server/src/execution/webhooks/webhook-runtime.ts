import { NEW_CHAT_DIRECTORY } from '@solus/contracts/chat'
import { parseUserKey } from '@solus/contracts/user'
import { DEFAULT_EXECUTION_PREFERENCES } from '@solus/contracts/settings'
import { HOST_ACTOR, unattendedActorFor, type Actor } from '../../admission/actor'
import { ANY_ORGANIZATION } from '../../admission/principal'
import { toolActionRefusal } from '../../admission/workspace-tool-authority'
import { isHostUserKey } from '../../host/host-user'
import { chatFolderFor } from '../../workspace'
import { expandHome } from '../../files/host-path'
import { getSessionRecord } from '../../data/sessions/session-records'
import { SessionViewer } from '../../data/sessions/session-states'
import { loadAutomation } from '../../data/automations/automations-store'
import type { WebhookRecord } from '../../data/webhooks/webhook-store'
import { hasActiveRun, triggerAutomationRun } from '../automations/automation-runner'
import { withActorScope } from '../seats/acting-identity'
import type { SessionRuntime } from '../session-runtime'
import { createWebhookActionRunner, type WebhookActionDeps, type WebhookActionRunner } from './action-runner'
import { createWebhookReceiver, type WebhookReceiver, type WebhookReceiverDeps } from './receiver'


export type WebhookHostFacts = Pick<WebhookReceiverDeps, 'hostId' | 'forwarderSecret' | 'isPausedByAdmin' | 'organizationRefusal' | 'freshStanding'>

export function webhookActor(webhook: WebhookRecord): Actor {
  if (!webhook.ownerKey) return HOST_ACTOR
  if (isHostUserKey(webhook.ownerKey)) return HOST_ACTOR
  const user = webhook.createdBy.kind === 'user' ? webhook.createdBy.user : { id: parseUserKey(webhook.ownerKey), displayName: webhook.ownerKey }
  const actor = unattendedActorFor(user, webhook.organizationId, 'Webhook')
  if (!actor) throw new Error('Only the owner of this host, or a member of the organization of this cloud machine, runs a webhook here.')
  return actor
}

export function webhookActionDeps(runtime: SessionRuntime, facts: Pick<WebhookHostFacts, 'isPausedByAdmin'>, callApp: WebhookActionDeps['callApp']): WebhookActionDeps {
  return {
    actorFor: webhookActor,
    callApp,
    isPausedByAdmin: facts.isPausedByAdmin,
    startSession: ({ prompt, action, actor, webhookId, deliveryId, organizationId }) => withActorScope(actor, async () => {
      const cwd = action.cwd === NEW_CHAT_DIRECTORY ? chatFolderFor(crypto.randomUUID(), actor.principal) : expandHome(action.cwd)
      const gitContext = action.useWorktree
        ? await runtime.checkouts.createNamed(cwd, prompt, runtime, new AbortController().signal, DEFAULT_EXECUTION_PREFERENCES, organizationId)
        : null
      const session = await runtime.dispatch.startUnattendedSession({
        organizationId,
        prompt,
        startedBy: { kind: 'webhook', webhookId, deliveryId },
        provider: action.agentProvider,
        modelId: action.modelId,
        reasoningEffort: action.reasoningEffort,
        cwd,
        gitContext,
        actor,
      })
      void session.done.catch(() => {})
      return { sessionId: session.sessionId }
    }),
    sendToSession: async (sessionId, prompt, actor) => {
      if (await toolActionRefusal('webhook', actor.principal, 'drive.prompt', { kind: 'session', id: sessionId })) throw new Error('The target session does not exist.')
      return runtime.dispatch.promptSession(sessionId, prompt, 'queue', { actor })
    },
    sessionState: async (sessionId, webhook) => {
      if (!(await getSessionRecord(ANY_ORGANIZATION, sessionId))) return 'missing'
      const view = await new SessionViewer(sessionId, webhook.ownerKey).view()
      return view.archivedAt === null ? 'active' : 'archived'
    },
    runAutomation: async (automationId, context, actor) => {
      const refusal = await toolActionRefusal('webhook', actor.principal, 'drive', { kind: 'automation', id: automationId })
      const automation = refusal ? null : await loadAutomation(automationId)
      if (!automation || automation.archivedAt) throw new Error('The automation does not exist.')
      if (hasActiveRun(automationId)) return { status: 'busy' }
      const run = await triggerAutomationRun(automation, { context })
      return { status: 'started', runId: run.id }
    },
  }
}

export interface WebhookServices {
  receiver: WebhookReceiver
  actions: WebhookActionRunner
}

export function createWebhookServices(runtime: SessionRuntime, facts: WebhookHostFacts, callApp: WebhookActionDeps['callApp']): WebhookServices {
  const actions = createWebhookActionRunner(webhookActionDeps(runtime, facts, callApp))
  const receiver = createWebhookReceiver({
    ...facts,
    runDelivery: async (delivery) => { await actions.runDelivery(delivery) },
  })
  return { receiver, actions }
}
