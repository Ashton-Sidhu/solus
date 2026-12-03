import { afterAll, beforeAll, describe, expect, mock, test } from 'bun:test'
import type { Message, PrReviewContext, QueuedPromptSnapshot, RunConfig, Session, WireNormalizedEvent } from '@solus/contracts/types'
import type { User } from '@solus/contracts/user'
import { folderLocation } from '@solus/workspace-ui/contexts/workspace/run-location'
import type { SessionEventReducerDeps } from '@solus/workspace-ui/contexts/workspace/session-event-reducer.svelte'
import type { TranscriptModel as TranscriptModelType } from '../../apps/mobile/solus-core/features/conversation/lib/transcript-model'

/**
 * docs/plans/turn-request.md decision 5: the host sends every user message to
 * every client, the one that sent it too, and `clientPromptId` is always the
 * turn's id. A client that already shows its own copy keeps one bubble; a
 * client that holds none (a sent suggestion, another device's prompt) adds
 * one; a replay adds nothing. Before, the host left the sender out, so a
 * client that composed nothing showed two replies joined into one.
 */

mock.module('@solus/workspace-ui/lib/analytics', () => ({ track: () => {} }))
mock.module('@solus/workspace-ui/lib/inputFocus', () => ({
  FOCUS_INPUT_EVENT: 'solus:focus-input',
  requestInputFocus: () => {},
  blurActiveTextInputOnMobile: () => {},
}))
mock.module('svelte-sonner', () => ({ toast: Object.assign(() => '', { success: () => '', error: () => '', dismiss: () => {} }) }))

const previousState = (globalThis as unknown as { $state?: unknown }).$state
let PrReviewActions: typeof import('@solus/workspace-ui/contexts/workspace/pr-review-actions')['PrReviewActions']
let SessionEventReducer: typeof import('@solus/workspace-ui/contexts/workspace/session-event-reducer.svelte')['SessionEventReducer']
let canEditQueuedPrompt: typeof import('@solus/workspace-ui/components/conversation/lib/queued-prompts')['canEditQueuedPrompt']
let TranscriptModel: typeof TranscriptModelType

beforeAll(async () => {
  ;(globalThis as unknown as { $state: unknown }).$state = Object.assign(
    <T>(value: T) => value,
    { snapshot: <T>(value: T) => value, raw: <T>(value: T) => value },
  )
  ;({ PrReviewActions } = await import('@solus/workspace-ui/contexts/workspace/pr-review-actions'))
  ;({ SessionEventReducer } = await import('@solus/workspace-ui/contexts/workspace/session-event-reducer.svelte'))
  ;({ canEditQueuedPrompt } = await import('@solus/workspace-ui/components/conversation/lib/queued-prompts'))
  ;({ TranscriptModel } = await import('../../apps/mobile/solus-core/features/conversation/lib/transcript-model'))
})

afterAll(() => {
  if (previousState === undefined) delete (globalThis as unknown as { $state?: unknown }).$state
  else (globalThis as unknown as { $state: unknown }).$state = previousState
})

const person = (accountId: string): User => ({ id: { kind: 'account', accountId }, displayName: accountId })
const ALICE = person('alice')
const GUEST = person('guest-gina')

function desktop(messages: Message[] = []) {
  const session = {
    status: 'running', messages, outboundPrompts: [], currentTurnStartedAt: 1,
    run: { location: folderLocation({ serverId: 'host-1', path: '~' }) },
  } as unknown as Session
  const reducer = new SessionEventReducer({
    registry: {},
    sessions: { byId: { session } },
    settings: { rateLimitBehavior: 'ask' },
    log: () => {},
  } as unknown as SessionEventReducerDeps)
  return { session, reducer }
}

const userMessages = (session: Session) => session.messages.filter((message) => message.role === 'user')

describe('desktop and web: one bubble for each user message', () => {
  test('the own prompt, echoed back, stays one bubble', () => {
    const own: Message = { id: 'turn-1', clientPromptId: 'turn-1', role: 'user', content: 'Fix the test', timestamp: 1 }
    const { session, reducer } = desktop([own])
    reducer.apply('session', { type: 'user_message', text: 'Fix the test', clientPromptId: 'turn-1', author: ALICE })
    expect(userMessages(session)).toEqual([own])
  })

  test('a sent suggestion this client did not compose shows once, named for the guest', () => {
    const { session, reducer } = desktop()
    const event: WireNormalizedEvent = { type: 'user_message', text: 'Try the cache', clientPromptId: 'turn-2', author: ALICE, suggestedBy: GUEST }
    reducer.apply('session', event)
    expect(userMessages(session)).toMatchObject([{ content: 'Try the cache', clientPromptId: 'turn-2', author: ALICE, suggestedBy: GUEST }])
    // A replay (a reconnect, a second watch) is the same turn, not a new one.
    reducer.apply('session', event)
    expect(userMessages(session)).toHaveLength(1)
  })

  test('the own queued prompt becomes one bubble when its turn starts', () => {
    const { session, reducer } = desktop()
    session.outboundPrompts.push({ clientPromptId: 'turn-3', queueId: 'q-3', text: 'Then the docs', state: 'queued', enqueuedAt: 1 })
    reducer.apply('session', { type: 'user_message', text: 'Then the docs', clientPromptId: 'turn-3' })
    reducer.apply('session', { type: 'user_message', text: 'Then the docs', clientPromptId: 'turn-3' })
    expect(session.outboundPrompts).toHaveLength(0)
    expect(userMessages(session)).toHaveLength(1)
  })

  test('the conflict resolver sends its prompt under the id of the bubble it shows', async () => {
    // WHY: this prompt is the one desktop sender that showed a bubble without
    // an id. With the host echoing every prompt, it showed the prompt twice.
    const review = { number: 7, title: 'Merge me', baseRef: 'main', branch: 'feature', worktreePath: '/code/app/.worktrees/pr-7' } as PrReviewContext
    const session = {
      status: 'idle', messages: [] as Message[], outboundPrompts: [], currentTurnStartedAt: null, progress: null,
      statusCard: null, prReview: null, title: '',
      run: { location: folderLocation({ serverId: 'local', path: '/code/app' }), permissionMode: 'default' } as unknown as RunConfig,
    } as unknown as Session
    const sent: Array<{ prompt: string; clientPromptId?: string }> = []
    const ctx = { session: { projectPath: '/code/app' } }
    const workspace = {
      ctx,
      activeSession: undefined,
      createTab: async () => 'tab-1',
      sessionFor: (tabId: string) => (tabId === 'tab-1' ? session : undefined),
      apiForContext: () => ({
        prPrepareConflictResolution: async () => ({ success: true, review, headRef: 'feature', conflictFiles: ['a.ts'] }),
      }),
      dispatch: { promptTab: (_tabId: string, options: { prompt: string; clientPromptId?: string }) => { sent.push(options) } },
    }
    await new PrReviewActions(workspace as never).startConflictResolverSession({ number: 7, title: 'Merge me' })

    expect(sent).toHaveLength(1)
    const bubble = userMessages(session)[0]
    expect(sent[0].clientPromptId).toBeDefined()
    expect(bubble?.clientPromptId).toBe(sent[0].clientPromptId)

    const reducer = new SessionEventReducer({
      registry: {}, sessions: { byId: { session } }, settings: { rateLimitBehavior: 'ask' }, log: () => {},
    } as unknown as SessionEventReducerDeps)
    reducer.apply('session', { type: 'user_message', text: sent[0].prompt, clientPromptId: sent[0].clientPromptId })
    expect(userMessages(session)).toHaveLength(1)
  })
})

describe('desktop and web: a queued suggestion names the guest and cannot be edited', () => {
  test('prompt_queued keeps the guest for a client that did not queue it', () => {
    const { session, reducer } = desktop()
    reducer.apply('session', { type: 'prompt_queued', text: 'Try the cache', queueId: 'q-1', clientPromptId: 'turn-4', enqueuedAt: 1, author: ALICE, suggestedBy: GUEST })
    expect(session.outboundPrompts).toMatchObject([{ queueId: 'q-1', author: ALICE, suggestedBy: GUEST }])
    expect(canEditQueuedPrompt(session.outboundPrompts[0])).toBe(false)
  })

  test('prompt_queued names the guest on the copy the sender already holds', () => {
    const { session, reducer } = desktop()
    session.outboundPrompts.push({ clientPromptId: 'turn-5', text: 'Try the cache', state: 'queueing', enqueuedAt: 1 })
    reducer.apply('session', { type: 'prompt_queued', text: 'Try the cache', queueId: 'q-5', clientPromptId: 'turn-5', enqueuedAt: 1, suggestedBy: GUEST })
    expect(session.outboundPrompts).toMatchObject([{ queueId: 'q-5', state: 'queued', suggestedBy: GUEST }])
  })

  test('the queue snapshot keeps the guest after a reconnect', () => {
    const { session, reducer } = desktop()
    const entry: QueuedPromptSnapshot = { queueId: 'q-6', clientPromptId: 'turn-6', text: 'Try the cache', enqueuedAt: 1, reason: 'busy', author: ALICE, suggestedBy: GUEST }
    reducer.apply('session', { type: 'session_queue', held: false, entries: [entry] })
    expect(session.outboundPrompts).toMatchObject([{ queueId: 'q-6', suggestedBy: GUEST }])
    expect(canEditQueuedPrompt(session.outboundPrompts[0])).toBe(false)
  })

  test('a member\'s own queued prompt keeps Edit', () => {
    expect(canEditQueuedPrompt({ suggestedBy: undefined })).toBe(true)
  })
})

describe('mobile: one bubble for each user message', () => {
  const users = (model: TranscriptModelType) => model.order.map((id) => model.items.get(id)).filter((item) => item?.kind === 'user')

  test('the own prompt, echoed back, stays one bubble', () => {
    const model = new TranscriptModel('s')
    model.addOptimisticUser('turn-1', 'Fix the test')
    model.apply({ type: 'user_message', text: 'Fix the test', clientPromptId: 'turn-1', author: ALICE })
    expect(users(model)).toMatchObject([{ id: 'turn-1', text: 'Fix the test', delivery: 'sent' }])
  })

  test('a sent suggestion this phone did not compose shows once, named for the guest', () => {
    const model = new TranscriptModel('s')
    const event: WireNormalizedEvent = { type: 'user_message', text: 'Try the cache', clientPromptId: 'turn-2', author: ALICE, suggestedBy: GUEST }
    model.apply(event)
    model.apply(event)
    expect(users(model)).toMatchObject([{ id: 'turn-2', text: 'Try the cache', suggestedBy: GUEST }])
  })
})

/**
 * docs/plans/turn-request.md decision 8: a client starts a turn at
 * `turn_started`. When a client misses the user message between two turns,
 * the second reply is its own message, not text joined to the first one
 * ("Hi! What can I help you with?Test message received.").
 */
describe('desktop and web: a turn starts at turn_started', () => {
  const replies = (session: Session) => session.messages.filter((message) => message.role === 'assistant').map((message) => message.content)

  test('two turns with no user message between them are two replies', () => {
    const { session, reducer } = desktop()
    reducer.apply('session', { type: 'turn_started', turnId: 'turn-1', startedAt: 1 })
    reducer.apply('session', { type: 'text_chunk', text: 'Hi! What can I help you with?' })
    reducer.apply('session', { type: 'turn_started', turnId: 'turn-2', startedAt: 2 })
    reducer.apply('session', { type: 'text_chunk', text: 'Test message received.' })
    expect(replies(session)).toEqual(['Hi! What can I help you with?', 'Test message received.'])
  })

  test('a reply that comes whole, with nothing streamed, is not dropped as the turn before\'s', () => {
    const { session, reducer } = desktop([{ id: 'u', role: 'user', content: 'Hi', timestamp: 1 }])
    reducer.apply('session', { type: 'text_chunk', text: 'Hi! What can I help you with?' })
    reducer.apply('session', { type: 'assistant_message', text: '', textStreamed: true })
    reducer.apply('session', { type: 'turn_started', turnId: 'turn-2', startedAt: 2 })
    reducer.apply('session', { type: 'assistant_message', text: 'Test message received.' })
    expect(replies(session)).toEqual(['Hi! What can I help you with?', 'Test message received.'])
  })

  test('within one turn, prose keeps joining the open reply', () => {
    const { session, reducer } = desktop()
    reducer.apply('session', { type: 'turn_started', turnId: 'turn-1', startedAt: 1 })
    reducer.apply('session', { type: 'text_chunk', text: 'One ' })
    reducer.apply('session', { type: 'text_chunk', text: 'reply.' })
    expect(replies(session)).toEqual(['One reply.'])
  })
})

describe('mobile: a turn starts at turn_started', () => {
  const replies = (model: TranscriptModelType) => model.order.map((id) => model.items.get(id)).flatMap((item) => (item?.kind === 'assistant' ? [item.text] : []))

  test('two turns with no user message between them are two replies', () => {
    const model = new TranscriptModel('s')
    model.apply({ type: 'turn_started', turnId: 'turn-1', startedAt: 1 })
    model.apply({ type: 'text_chunk', text: 'Hi! What can I help you with?' })
    model.apply({ type: 'turn_started', turnId: 'turn-2', startedAt: 2 })
    model.apply({ type: 'text_chunk', text: 'Test message received.' })
    expect(replies(model)).toEqual(['Hi! What can I help you with?', 'Test message received.'])
  })

  test('a reply that comes whole after a streamed one shows too', () => {
    const model = new TranscriptModel('s')
    model.apply({ type: 'text_chunk', text: 'Hi! What can I help you with?' })
    model.apply({ type: 'turn_started', turnId: 'turn-2', startedAt: 2 })
    model.apply({ type: 'assistant_message', text: 'Test message received.' })
    expect(replies(model)).toEqual(['Hi! What can I help you with?', 'Test message received.'])
  })
})
