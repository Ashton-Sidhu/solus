import { expect, mock, test } from 'bun:test'
import { DatabaseSync } from './helpers/bun-sqlite'
import type { CreateSessionOrder, OrchestratedRuntime, SpawnOrder } from '@solus/server/execution/orchestration/session-orders'
import { parseOrchestrationItems, type OrchestrationItem } from '@solus/contracts/session-exchange'
import type { AgentConversationUpdate, NormalizedEvent } from '@solus/contracts/types'
mock.module('node:sqlite', () => ({ DatabaseSync }))
const { SessionOrchestrator } = await import('@solus/server/execution/orchestration/session-orchestrator')

function harness() {
  const created: CreateSessionOrder[] = []
  const work: Promise<unknown>[] = []
  const stopped: string[] = []
  const repliesEnded: string[] = []
  const prompts: Array<{ sessionId: string; prompt: string }> = []
  const updates: AgentConversationUpdate[] = []
  const runtime: OrchestratedRuntime = {
    activeExchangeIdsFor: () => ['parent-exchange'], queuedExchanges: () => [], sessionMeta: () => null,
    createSession: async order => { created.push(order); return { sessionId: order.sessionId! } },
    promptSession: async (sessionId, prompt) => { prompts.push({ sessionId, prompt }); return { disposition: 'started' } }, stopSession: sessionId => { stopped.push(sessionId); return true },
    respondToPermission: () => false, pendingInputEvents: () => [], replaceQueuedPrompt: () => false,
    hasQueuedPrompt: () => false, cancelQueuedPrompt: () => false,
    turnEnding: async () => ({ outcome: 'completed', reply: 'Pinned workflow versions.\n\nThe long details follow here.' }),
    turnOrganization: async () => undefined, taskIdFor: async () => undefined, codebase: async () => null,
    emit: (_sessionId, event) => { if (event.type === 'agent_conversation_update') updates.push(event.update) }, invalidatePlanCaches: () => {}, recordActivity: async () => { throw new Error('No activity expected') },
    trackWork: promise => { work.push(promise); return promise },
    repliesEnded: sessionId => { repliesEnded.push(sessionId) },
    delegatedRequestChanged: () => {},
  }
  const orchestrator = new SessionOrchestrator(runtime, { findPullRequest: async () => null })
  /** Every report and notice the parent's model was sent. */
  const parentItems = (): OrchestrationItem[] => prompts.filter(({ sessionId }) => sessionId === 'parent')
    .flatMap(({ prompt }) => parseOrchestrationItems(prompt) ?? [])
  return { orchestrator, created, stopped, repliesEnded, prompts, updates, parentItems, drain: () => Promise.all(work) }
}

async function until(condition: () => boolean): Promise<void> {
  for (let tries = 0; !condition() && tries < 200; tries++) await new Promise(resolve => setTimeout(resolve, 1))
}
const order: SpawnOrder = { codebaseId: null, prompt: 'Do work', provider: 'codex', modelId: 'test', reasoningEffort: 'medium', contextWindow: null, cwd: '/fixture' }

test('only delegated children hold the parent open and belong to its stop tree', async () => {
  const { orchestrator, created, drain } = harness()
  const child = await orchestrator.spawn('parent', order, 0, 'child')
  const independent = await orchestrator.spawn('parent', { ...order, independent: true }, 0, 'independent')
  await drain()
  expect(created[0]?.delegation?.parentSessionId).toBe('parent')
  expect(created[1]?.delegation).toBeUndefined()
  expect(created[1]?.sourceSessionId).toBe('parent')
  expect(orchestrator.childrenAtWork('parent')).toEqual([child.sessionId])
  expect(orchestrator.readExchange('parent', child.exchangeId)?.parentExchangeIds).toEqual(['parent-exchange'])
  expect(orchestrator.readExchange('parent', independent.exchangeId)?.parentExchangeIds).toEqual([])
  expect(orchestrator.isWaitingForAgents('parent')).toBe(true)
  orchestrator.cancelSentBy('parent')
  expect(orchestrator.readExchange('parent', child.exchangeId)?.outcome).toBe('interrupted')
  expect(orchestrator.readExchange('parent', independent.exchangeId)?.outcome).toBeUndefined()
  expect(orchestrator.isWaitingForAgents('parent')).toBe(false)
})

test('a retry preserves child identity and cannot switch to an independent launch', async () => {
  const { orchestrator, created, drain } = harness()
  const first = await orchestrator.spawn('parent', order, 0, 'same')
  const retry = await orchestrator.spawn('parent', order, 0, 'same')
  expect(retry.sessionId).toBe(first.sessionId)
  await expect(orchestrator.spawn('parent', { ...order, independent: true }, 0, 'same')).rejects.toThrow()
  await drain()
  expect(created).toHaveLength(1)
})

test('children keep their parent links and stop with the parent', async () => {
  const { orchestrator, created, stopped, drain } = harness()
  const child = await orchestrator.spawn('parent', order)
  const grandchild = await orchestrator.spawn(child.sessionId, order)
  await orchestrator.spawn(child.sessionId, { ...order, independent: true })
  await drain()
  expect(created[0]?.delegation).toMatchObject({ parentSessionId: 'parent' })
  expect(created[1]?.delegation?.parentSessionId).toBe(child.sessionId)
  orchestrator.stopChildren('parent', orchestrator.childrenAtWork('parent'))
  expect(stopped).toEqual([child.sessionId, grandchild.sessionId])
})

// The parent's status says it waits on its children, so its row does not read
// as done while they still work.
test('children hold the parent in background until the last one finishes', async () => {
  const { orchestrator, drain, repliesEnded } = harness()
  const first = await orchestrator.spawn('parent', order)
  const second = await orchestrator.spawn('parent', order)
  await drain()
  expect(orchestrator.isWaitingForAgents('parent')).toBe(true)

  orchestrator.received.runSettled({ runId: 'run-1', sessionId: first.sessionId, exchangeIds: [first.exchangeId], outcome: 'completed', provider: 'codex' })
  await drain()
  expect(orchestrator.isWaitingForAgents('parent')).toBe(true)

  orchestrator.received.runSettled({ runId: 'run-2', sessionId: second.sessionId, exchangeIds: [second.exchangeId], outcome: 'completed', provider: 'codex' })
  await drain()
  expect(orchestrator.isWaitingForAgents('parent')).toBe(false)
  // The wait ends once, so the parent settles out of background.
  await until(() => repliesEnded.length > 0)
  expect(repliesEnded).toEqual(['parent'])
})

test('an independent child does not hold the parent, so Stop always ends the wait', async () => {
  const { orchestrator, drain } = harness()
  await orchestrator.spawn('parent', { ...order, independent: true })
  await orchestrator.spawn('parent', { ...order, independent: true })
  await drain()
  expect(orchestrator.isWaitingForAgents('parent')).toBe(false)
})

// The parent tells the person about each child in its own words, so it must
// hear every one: the whole report when the child ends, and a notice at once
// when the child waits on the person. No caller flag can turn this off.
test('a child sends its parent its whole report when it finishes', async () => {
  const { orchestrator, parentItems, drain } = harness()
  const child = await orchestrator.spawn('parent', order)
  await drain()
  orchestrator.received.runSettled({ runId: 'run-1', sessionId: child.sessionId, exchangeIds: [child.exchangeId], outcome: 'completed', provider: 'codex' })
  await drain()
  await until(() => parentItems().length === 1)
  expect(parentItems()).toMatchObject([{ type: 'report', report: { sessionId: child.sessionId, status: 'completed', reply: 'Pinned workflow versions.\n\nThe long details follow here.' } }])
})

const QUESTION: NormalizedEvent = {
  type: 'question_request', questionId: 'q-1',
  questions: [{ question: 'Roll back silently, or show a toast?', options: [{ label: 'Roll back' }, { label: 'Toast' }], multiSelect: false }],
}

test('a child that asks the person sends its parent a notice, and an independent child does not', async () => {
  const { orchestrator, parentItems, drain } = harness()
  const child = await orchestrator.spawn('parent', order)
  const independent = await orchestrator.spawn('parent', { ...order, independent: true })
  await drain()
  for (const spawned of [child, independent]) {
    const run = { sessionId: spawned.sessionId, runId: `run-${spawned.sessionId}`, exchangeIds: [spawned.exchangeId] }
    orchestrator.received.runStarted(run)
    orchestrator.received.inputRequested(run, QUESTION)
  }
  await until(() => parentItems().length > 0)
  await new Promise(resolve => setTimeout(resolve, 20))
  expect(parentItems()).toMatchObject([{ type: 'notice', notice: { kind: 'question', sessionId: child.sessionId, questionId: 'q-1' } }])
})

test('an independent child and a stopped child send no report', async () => {
  const { orchestrator, prompts, drain } = harness()
  const independent = await orchestrator.spawn('parent', { ...order, independent: true })
  const child = await orchestrator.spawn('parent', order)
  await drain()
  orchestrator.cancelSentBy('parent')
  orchestrator.received.runSettled({ runId: 'run-1', sessionId: independent.sessionId, exchangeIds: [independent.exchangeId], outcome: 'completed', provider: 'codex' })
  await drain()
  await new Promise(resolve => setTimeout(resolve, 20))
  expect(orchestrator.readExchange('parent', child.exchangeId)?.outcome).toBe('interrupted')
  expect(prompts.filter(({ sessionId }) => sessionId === 'parent')).toEqual([])
})

// WHY: a report that a waiting tool call takes reaches the parent's model in
// that call's result, never in a prompt. The update says so, so each client
// shows the "From" line where the model read it (docs/plans/meta-thread.md).
test('a report that ends a waiting call says so, and one delivered as a prompt does not', async () => {
  const { orchestrator, updates, parentItems, drain } = harness()
  const waitedFor = await orchestrator.spawn('parent', order, 0)
  const waiting = orchestrator.spawn('parent', order, 60_000, 'waits')
  await until(() => updates.filter((update) => update.phase === 'dispatched').length === 2)
  await drain()
  const waited = updates.filter((update) => update.phase === 'dispatched').at(-1)!
  orchestrator.received.runSettled({ runId: 'run-w', sessionId: waited.sessionId, exchangeIds: [waited.messageId], outcome: 'completed', provider: 'codex' })
  expect((await waiting).waited).toMatchObject({ type: 'report' })
  orchestrator.received.runSettled({ runId: 'run-1', sessionId: waitedFor.sessionId, exchangeIds: [waitedFor.exchangeId], outcome: 'completed', provider: 'codex' })
  await drain()
  await until(() => updates.filter((update) => update.phase === 'settled').length === 2)
  const settled = updates.flatMap((update) => update.phase === 'settled' ? [[update.messageId, !!update.endedWait]] : [])
  expect(settled).toEqual([[waited.messageId, true], [waitedFor.exchangeId, false]])
  await until(() => parentItems().length === 1)
  expect(parentItems()).toMatchObject([{ type: 'report', report: { messageId: waitedFor.exchangeId } }])
})
