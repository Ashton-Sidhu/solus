import { afterAll, afterEach, beforeAll, expect, mock, test } from 'bun:test'
import { DatabaseSync } from './helpers/bun-sqlite'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import type { SessionRunInput } from '@solus/contracts/types'
import type { QueuedRequest } from '@solus/server/execution/sessions/session-request-queue'
import type { SavedQueueEntry } from '@solus/server/data/sessions/run-ledger'
import { SessionPermissionStore } from '@solus/server/data/sessions/session-permission-store'
import { childPermissionMode } from '@solus/server/execution/sessions/child-permissions'
import { HandoffCarryStore } from '@solus/server/data/sessions/handoff-carry-store'

mock.module('node:sqlite', () => ({ DatabaseSync }))
const previousDataDir = process.env.SOLUS_DATA_DIR
let dataDir: string
let SessionRequestQueue: typeof import('@solus/server/execution/sessions/session-request-queue')['SessionRequestQueue']
let RunLedger: typeof import('@solus/server/data/sessions/run-ledger')['RunLedger']
let db: typeof import('@solus/server/db')
beforeAll(async () => {
  dataDir = mkdtempSync(join(tmpdir(), 'solus-queue-db-'))
  process.env.SOLUS_DATA_DIR = dataDir
  ;({ SessionRequestQueue } = await import('@solus/server/execution/sessions/session-request-queue'))
  ;({ RunLedger } = await import('@solus/server/data/sessions/run-ledger'))
  db = await import('@solus/server/db')
})
afterAll(() => {
  db.closeDb()
  rmSync(dataDir, { recursive: true, force: true })
  if (previousDataDir === undefined) delete process.env.SOLUS_DATA_DIR
  else process.env.SOLUS_DATA_DIR = previousDataDir
})

const roots: string[] = []
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
  db.getDb().exec('DELETE FROM run_queue')
})
function storage() {
  const root = mkdtempSync(join(tmpdir(), 'solus-queue-'))
  roots.push(root)
  return { root, store: new RunLedger() }
}
const input: SessionRunInput = {
  provider: 'claude-code', agentSessionId: 'native-1', workingDirectory: '/tmp/project', projectPath: '/tmp/project',
  model: 'claude-sonnet-5', preferredModel: 'claude-sonnet-5', permissionMode: 'supervised', reasoningEffort: 'medium',
  contextWindow: 200_000, fastMode: false, extraInstructions: '', forked: false, 
  rateLimitBehavior: 'ask', worktreeBaseBranch: null,
}
function entry(queueId: string, overrides: Partial<QueuedRequest> = {}): QueuedRequest {
  return { queueId, sessionId: 'session', prompt: queueId, enqueuedAt: 1, reason: 'busy', resolve() {}, reject() {},
    requestedInput: { ...input }, run: { sessionId: 'session', target: { kind: 'session', sessionId: 'session' }, input: { ...input }, tools: [],
      options: { prompt: queueId, clientPromptId: queueId } }, ...overrides }
}

test('restart preserves order, attachments and uncertain receipts, and holds all work', () => {
  const { store } = storage()
  const queue = new SessionRequestQueue(store)
  const first = entry('first')
  first.run.options.queueAttachments = [{ id: 'file', name: 'notes.md', type: 'file', hostPath: '/tmp/notes.md' }]
  queue.enqueue(first)
  queue.enqueue(entry('second'))
  expect(queue.claim('session')?.queueId).toBe('first')
  const restored = new SessionRequestQueue(store)
  expect(restored.get('session')?.map((item) => item.queueId)).toEqual(['first', 'second'])
  expect(restored.get('session')?.every((item) => item.held)).toBe(true)
  expect(restored.get('session')?.[0]?.error).toContain('after this entry started')
  expect(restored.get('session')?.[0]?.run.options.queueAttachments?.[0]?.name).toBe('notes.md')
  expect(restored.claim('session')).toBeUndefined()
  expect(restored.hasPrompt('session', 'first')).toBe(true)
  const saved = db.getDb().prepare('SELECT payload FROM run_queue').all().map((row) => JSON.stringify(row)).join('\n')
  expect(saved).toContain('notes.md')
  expect(saved).not.toContain('"tools"')
  expect(saved).not.toContain('"actor"')
  expect(saved).not.toContain('"resolve"')
})

test('the queued editor context survives restart and is replaced with the edited revision', () => {
  const { store } = storage()
  const queue = new SessionRequestQueue(store)
  const first = entry('first')
  const composer = { text: 'edit this', contextJson: '{"version":1,"records":[]}' }
  first.run.options.queueComposer = composer
  queue.enqueue(first)
  const restored = new SessionRequestQueue(store)
  const queued = restored.get('session')![0]!
  expect(queued.run.options.queueComposer).toEqual(composer)
  const next = { ...composer, text: 'updated chip order' }
  restored.edit(queued, { kind: 'edit', queueId: 'first', revision: 0, text: 'first', composer: next })
  expect(new SessionRequestQueue(store).get('session')?.[0]?.run.options.queueComposer).toEqual(next)
  restored.edit(queued, { kind: 'edit', queueId: 'first', revision: 1, text: 'first', composer: null })
  expect(new SessionRequestQueue(store).get('session')?.[0]?.run.options.queueComposer).toBeUndefined()
})

test('settlement removes a receipt; a failed entry blocks following work', () => {
  const { store } = storage()
  const queue = new SessionRequestQueue(store)
  const first = entry('first')
  queue.enqueue(first)
  queue.claim('session')
  queue.settle(first)
  expect(new SessionRequestQueue(store).size).toBe(0)
  const failed = entry('failed')
  queue.enqueue(failed)
  queue.enqueue(entry('later'))
  queue.claim('session')
  queue.settle(failed, 'Required history cannot fit')
  expect(queue.get('session')?.map((item) => item.queueId)).toEqual(['failed', 'later'])
  expect(queue.claim('session')).toBeUndefined()
})

test('a new provider thread reaches only the queued prompts of that provider', () => {
  // WHY: a prompt keeps the provider it was sent with (plans/021). When the
  // session's thread changes, a prompt on that provider continues the new
  // thread; a prompt on another provider keeps its own.
  const queue = new SessionRequestQueue()
  const onCodex = entry('codex')
  onCodex.requestedInput = { ...input, provider: 'codex', model: 'gpt-6-astra', preferredModel: 'gpt-6-astra', agentSessionId: 'codex-thread' }
  queue.enqueue(entry('claude'))
  queue.enqueue(onCodex)
  queue.rebind('session', { ...input, agentSessionId: 'native-2' })
  expect(queue.get('session')?.map((item) => [item.run.input.provider, item.run.input.agentSessionId])).toEqual([
    ['claude-code', 'native-2'], ['codex', 'codex-thread'],
  ])
})

test('an explicit model edit survives reload', () => {
  const { store } = storage()
  const queue = new SessionRequestQueue(store)
  const prompt = entry('prompt')
  queue.enqueue(prompt)
  queue.edit(prompt, {
    kind: 'edit', queueId: prompt.queueId, revision: prompt.revision ?? 0, text: prompt.prompt,
    selection: {
      provider: 'codex',
      modelConfig: { modelId: 'gpt-6-astra', reasoningEffort: 'high', contextWindow: null, fastMode: false },
    },
  })
  const restored = new SessionRequestQueue(store)
  restored.rebind('session', input)
  expect(restored.get('session')?.[0]?.run.input).toMatchObject({
    provider: 'codex', model: 'gpt-6-astra', reasoningEffort: 'high',
  })
})

test('an edit changes the shown words and builds the agent text again, with its files and references', () => {
  // docs/plans/turn-request.md decision 6: the agent receives the edited words in
  // the place of the old ones, and keeps the files and the referenced plan.
  const queue = new SessionRequestQueue()
  const prompt = entry('prompt')
  prompt.run.options = {
    prompt: '[Attached file: /tmp/a.log]\n\nfix the plan\n\n[Referenced Plan: plan]\nfix the plan',
    displayPrompt: 'fix the plan', queueAttachmentContext: '[Attached file: /tmp/a.log]', clientPromptId: 'prompt',
  }
  queue.enqueue(prompt)
  queue.edit(prompt, { kind: 'edit', queueId: 'prompt', revision: 0, text: 'fix the parser' })
  expect(prompt.run.options).toMatchObject({
    prompt: '[Attached file: /tmp/a.log]\n\nfix the parser\n\n[Referenced Plan: plan]\nfix the plan',
    displayPrompt: 'fix the parser',
  })
  // New attachments take the place of the old files, and the words stay.
  queue.edit(prompt, { kind: 'edit', queueId: 'prompt', revision: 1, text: 'fix the parser', attachmentContext: '[Attached file: /tmp/b.log]' })
  expect(prompt.run.options.prompt).toBe('[Attached file: /tmp/b.log]\n\nfix the parser\n\n[Referenced Plan: plan]\nfix the plan')
})

test('an edit whose words the host cannot find in the agent text is refused, and nothing is lost', () => {
  // turnTextOf finds the words only as whole blocks. A prompt in another shape would
  // otherwise be rebuilt from the words alone, and its plan reference dropped unseen.
  const queue = new SessionRequestQueue()
  const prompt = entry('prompt')
  const agentText = 'Context: fix the plan carefully\n[Referenced Plan: plan]'
  prompt.run.options = { prompt: agentText, displayPrompt: 'fix the plan', clientPromptId: 'prompt' }
  queue.enqueue(prompt)
  expect(() => queue.edit(prompt, { kind: 'edit', queueId: 'prompt', revision: 0, text: 'fix the parser' })).toThrow(/Remove it and send it again/)
  expect(prompt.run.options).toMatchObject({ prompt: agentText, displayPrompt: 'fix the plan' })
  // A change of model alone keeps the words, so it still applies.
  queue.edit(prompt, { kind: 'edit', queueId: 'prompt', revision: 0, text: 'fix the plan', selection: { provider: 'codex', modelConfig: { modelId: 'gpt-6-astra', reasoningEffort: 'high', contextWindow: null, fastMode: false } } })
  expect(prompt.run.options.prompt).toBe(agentText)
})

test('a queued suggestion cannot be edited, only removed', () => {
  // docs/plans/turn-request.md §4: its words stay its guest's, and the agent's line still names them.
  const queue = new SessionRequestQueue()
  const suggestion = entry('suggestion')
  suggestion.run.options = {
    prompt: 'Message from guest Maya, sent by Alice:\n\ntry the other fix', displayPrompt: 'try the other fix',
    suggestedBy: { id: { kind: 'guest', guestId: 'g1' }, displayName: 'Maya' }, clientPromptId: 'suggestion',
  }
  queue.enqueue(suggestion)
  expect(() => queue.edit(suggestion, { kind: 'edit', queueId: 'suggestion', revision: 0, text: 'my own words' })).toThrow(/cannot be edited/)
  expect(suggestion.run.options.prompt).toBe('Message from guest Maya, sent by Alice:\n\ntry the other fix')
  expect(queue.remove('session', 'suggestion')?.queueId).toBe('suggestion')
})

test('a failed disk write cannot consume or silently change an accepted prompt', () => {
  class FailingStore extends RunLedger {
    fail = false
    override saveQueue(sessionId: string, entries: readonly SavedQueueEntry[]): void {
      if (this.fail) throw new Error('Disk full')
      super.saveQueue(sessionId, entries)
    }
  }
  const store = new FailingStore()
  const queue = new SessionRequestQueue(store)
  const pending = entry('first')
  queue.enqueue(pending)
  store.fail = true
  expect(() => queue.claim('session')).toThrow('Disk full')
  expect(() => queue.remove('session', 'first')).toThrow('Disk full')
  expect(() => queue.edit(pending, {
    kind: 'edit', queueId: 'first', revision: 0, text: 'Changed',
    selection: {
      provider: 'codex',
      modelConfig: { modelId: 'gpt-6-astra', reasoningEffort: 'high', contextWindow: 1_050_000, fastMode: true },
    },
  })).toThrow('Disk full')
  expect(pending.requestedInput).toEqual(input)
  expect(pending.hasEditedModel).toBeUndefined()
  expect(queue.get('session')?.[0]?.run.options.prompt).toBe('first')
  expect(queue.get('session')?.[0]?.revision).toBe(0)
  expect(() => queue.rebind('session', { ...input, provider: 'codex', model: 'gpt-6-astra' })).toThrow('Disk full')
  expect(pending.run.input.provider).toBe('claude-code')
  expect(pending.revision).toBe(0)
  store.fail = false
  queue.claim('session')
  store.fail = true
  expect(() => queue.settle(pending)).toThrow('Disk full')
  expect(queue.hasPrompt('session', 'first')).toBe(true)
  expect(() => queue.settle(pending, 'Delivery failed')).toThrow('Disk full')
  expect(queue.get('session')).toBeUndefined()
  expect(pending.held).toBeUndefined()
  expect(queue.hasPrompt('session', 'first')).toBe(true)
  queue.holdUncertain(pending, 'Check history before resuming')
  expect(queue.get('session')?.[0]?.held).toBe(true)
  expect(queue.claim('session')).toBeUndefined()
  expect(new SessionRequestQueue(store).get('session')?.[0]?.error).toContain('after this entry started')
  store.fail = false
  queue.remove('session', 'first')
  expect(new SessionRequestQueue(store).size).toBe(0)
})

test('child policies can inherit or restrict access, never enlarge it', () => {
  expect(childPermissionMode('supervised')).toBe('supervised')
  expect(childPermissionMode('full-access', 'accept-edits')).toBe('accept-edits')
  expect(childPermissionMode('auto', 'supervised')).toBe('supervised')
  expect(childPermissionMode('accept-edits', 'plan')).toBe('plan')
  expect(() => childPermissionMode('plan', 'supervised')).toThrow('cannot change permissions')
  expect(() => childPermissionMode('supervised', 'full-access')).toThrow('cannot change permissions')
  expect(() => childPermissionMode('auto', 'accept-edits')).toThrow('cannot change permissions')
})

test('permission limits survive process release and host restart', () => {
  const { root } = storage()
  const file = join(root, 'permissions.json')
  new SessionPermissionStore(file).set('child', 'plan')
  expect(new SessionPermissionStore(file).get('child')).toBe('plan')
})

test('interrupted public work survives restart without reasoning, tools, or child output', () => {
  const { root } = storage()
  const carry = new HandoffCarryStore(join(root, 'carry'))
  carry.settle('thread', 'interrupted', [
    { type: 'user_message', text: 'Fix the parser' },
    { type: 'text_chunk', text: 'The first ' }, { type: 'text_chunk', text: 'file is changed.' },
    { type: 'thinking', state: 'stop', text: 'Private reasoning' },
    { type: 'text_chunk', text: 'Child output', parentToolUseId: 'child' },
  ], 100)
  const restored = new HandoffCarryStore(join(root, 'carry'))
  expect(restored.get('thread')?.status).toBe('interrupted')
  expect(restored.merge('thread', [{ role: 'user', content: 'Fix the parser', timestamp: 1 }])).toEqual([
    { role: 'user', content: 'Fix the parser', timestamp: 1 }, { role: 'assistant', content: 'The first file is changed.', timestamp: 100 },
  ])
  restored.settle('thread', 'completed', [], 101)
  expect(new HandoffCarryStore(join(root, 'carry')).get('thread')).toBeUndefined()
})


test('merged reports restore their complete dependency set with the same prompt', () => {
  const { store } = storage()
  const queue = new SessionRequestQueue(store)
  const report = entry('reports')
  queue.enqueue(report)
  queue.edit(report, { kind: 'edit', queueId: 'reports', revision: 0, text: 'Both child results' },
    { reportExchangeIds: ['child-one', 'child-two'], exchangeIds: ['parent-request'] })
  const restored = new SessionRequestQueue(store).get('session')![0]!
  expect(restored.run).toMatchObject({ reportExchangeIds: ['child-one', 'child-two'], exchangeIds: ['parent-request'] })
  expect(restored.run.options.prompt).toBe('Both child results')
  expect(restored.held).toBe(true)
})
