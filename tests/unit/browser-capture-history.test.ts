import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from 'bun:test'
import { DatabaseSync } from './helpers/bun-sqlite'
import { EventEmitter } from 'node:events'
import type { Activity, ActivityKind } from '@solus/contracts/activity'
import type { BrowserRecordingRef, BrowserSnapshotRef } from '@solus/contracts/browser-types'
import type { WireSessionLoadMessage } from '@solus/contracts/session-history'
import type { BackendSession, IpcContext, Message, NormalizedEvent, Session } from '@solus/contracts/types'
import type { User } from '@solus/contracts/user'
import type { AgentBackend } from '@solus/server/execution/agents/agent-backend'
import type { SessionRuntime } from '@solus/server/execution/session-runtime'
import type { WorkspaceContext } from '@solus/workspace-ui/contexts/workspace/workspace.context.svelte'
import { groupMessages } from '@solus/workspace-ui/components/conversation/lib/turns'
import type { SessionEventReducerDeps } from '@solus/workspace-ui/contexts/workspace/session-event-reducer.svelte'
import { folderLocation } from '@solus/workspace-ui/contexts/workspace/run-location'
import { TranscriptModel } from '../../apps/mobile/solus-core/features/conversation/lib/transcript-model'
import { singleHostServerConnections } from './helpers/server-connections-mock'

mock.module('node:sqlite', () => ({ DatabaseSync }))
// The reducer's imports make module-level runes; this test reads plain objects.
const previousState = Object.getOwnPropertyDescriptor(globalThis, '$state')
Object.defineProperty(globalThis, '$state', { configurable: true, value: <T>(value: T): T => value })
const connections = singleHostServerConnections()
mock.module('@solus/client-core/server-connections', () => ({ serverConnections: connections }))
const { materializeSessionTranscript } = await import('@solus/workspace-ui/contexts/workspace/session-transcript')
const { SessionEventReducer } = await import('@solus/workspace-ui/contexts/workspace/session-event-reducer.svelte')

let ProviderEvents: typeof import('@solus/server/execution/sessions/provider-events')['ProviderEvents']
beforeAll(async () => {
  ;({ ProviderEvents } = await import('@solus/server/execution/sessions/provider-events'))
})

// WHY: an agent's browser capture is a card in the conversation, and the
// provider transcript does not hold it. Before, only the client that watched
// the capture drew the card: a reload, a reconnect, a conversation that left
// the mounted pool, or a second client lost it. The host now keeps each capture
// as an activity, so every one of those reads shows the same card.

afterEach(() => connections.reset())
afterAll(() => {
  if (previousState) Object.defineProperty(globalThis, '$state', previousState)
  else delete (globalThis as unknown as { $state?: unknown }).$state
})

const ALICE: User = { id: { kind: 'account', accountId: 'alice' }, displayName: 'Alice Moreau' }
const SESSION = 'solus-session'
const THREAD = 'codex-thread'

const snapshot: BrowserSnapshotRef = {
  browserPageId: 'page-1', assetId: 'a1b2c3.png', url: 'http://localhost:5173/', title: 'Home',
  viewport: 'Desktop 1440×900', appearance: 'dark', elementCount: 12, consoleErrors: 0, capturedAt: 10,
}
const recording: BrowserRecordingRef = {
  browserPageId: 'page-1', assetId: 'd4e5f6.mp4', hostPath: '/data/assets/d4e5f6.mp4', url: 'http://localhost:5173/', title: 'Home',
  viewport: 'Desktop 1440×900', durationMs: 4000, sizeBytes: 2048, capturedAt: 20,
}

/** The record the host keeps. The agent took it in Alice's turn, so Alice is the reader who caused it. */
function captured(kind: ActivityKind, id: string, at: number): Activity {
  return { ...kind, id, subject: { kind: 'session', id: SESSION }, at, by: { kind: 'agent', sessionId: SESSION, provider: 'codex', for: ALICE } }
}
const snapshotActivity = captured({ kind: 'browser_captured', snapshot }, 'capture-1', 10)
const recordingActivity = captured({ kind: 'browser_recorded', recording }, 'capture-2', 20)

describe('the host keeps a browser capture', () => {
  function setup() {
    const published: NormalizedEvent[] = []
    const recorded: Array<{ subject: { kind: string; id: string }; kind: ActivityKind; via: unknown }> = []
    const activeSessions = new Map<string, BackendSession>([[SESSION, {
      sessionId: SESSION, agentSessionId: THREAD, backendId: 'codex', status: 'running',
      pendingInputEvents: [], lastActivityAt: 0, promptCount: 1,
    }]])
    const runtime = {
      activeSessions,
      agentSessionToSession: new Map([[THREAD, SESSION]]),
      activeRunRequests: new Map([[SESSION, { actor: { user: ALICE } }]]),
      launcher: { pendingStarts: new Map() },
      turns: { ofRun: () => undefined, current: () => undefined },
      handoffs: { previousThreads: new Set<string>() },
      inputRequests: { stampTurnAuthor: () => {} },
      sessionEmitter: { onEvent: () => {} },
      activity: { observe: () => {} },
      sessionFolders: { observe: () => {} },
      publish: (_sessionId: string, event: NormalizedEvent) => published.push(event),
      recordActivity: async (subject: { kind: string; id: string }, _actor: unknown, kind: ActivityKind, _at: unknown, via: unknown) => {
        recorded.push({ subject, kind, via })
      },
    }
    const backend = Object.assign(new EventEmitter(), { id: 'codex' as const, getSessionHandle: () => undefined, getPendingHandles: () => [] })
    // SAFETY: the provider events read only the members above on this path.
    new ProviderEvents(runtime as unknown as SessionRuntime).wire(backend as unknown as AgentBackend)
    const emit = (event: NormalizedEvent) => backend.emit('normalized', THREAD, event)
    return { published, recorded, emit }
  }

  test('a capture event from the browser tools becomes a stored activity by the agent, and is not sent raw', () => {
    const { published, recorded, emit } = setup()
    emit({ type: 'browser_snapshot_captured', snapshot })
    emit({ type: 'browser_recording_captured', recording })

    expect(recorded).toEqual([
      { subject: { kind: 'session', id: SESSION }, kind: { kind: 'browser_captured', snapshot }, via: { sessionId: SESSION, provider: 'codex' } },
      { subject: { kind: 'session', id: SESSION }, kind: { kind: 'browser_recorded', recording }, via: { sessionId: SESSION, provider: 'codex' } },
    ])
    // The activity record sends the row live. A raw event too would draw the card twice.
    expect(published.map((event) => event.type)).toEqual([])
  })
})

function reloaded(history: WireSessionLoadMessage[]): Message[] {
  connections.registerPrimary('transcript-host', {})
  const ctx = {
    apiForSession: () => connections.apiFor('transcript-host'),
    presence: { currentUserId: () => ALICE.id },
  } as unknown as WorkspaceContext
  return materializeSessionTranscript(ctx, {
    sessionId: SESSION, loadPath: '/code/shop', displayCwd: '/code/shop', provider: 'codex',
    ctx: { session: { sessionId: 'tab' } } as IpcContext,
  }, history).messages
}

const history: WireSessionLoadMessage[] = [
  { role: 'user', content: 'check the home page', messageId: 'prompt', timestamp: 1 },
  { role: 'assistant', content: '', timestamp: 10, activity: snapshotActivity },
  { role: 'assistant', content: '', timestamp: 20, activity: recordingActivity },
  { role: 'assistant', content: 'The page looks right.', messageId: 'reply', timestamp: 30 },
]

describe('desktop and web draw a kept capture', () => {
  test('a reload draws the capture and the recording as their cards, also for the reader whose turn took them', () => {
    const messages = reloaded(history)
    expect(messages.find((message) => message.browserSnapshot)?.browserSnapshot).toEqual(snapshot)
    expect(messages.find((message) => message.browserRecording)?.browserRecording).toEqual(recording)
    expect(groupMessages(messages).map((item) => item.kind)).toEqual(['user', 'browser-snapshot', 'browser-recording', 'assistant'])
  })

  test('the live row is the row a reload draws, and a replay of the same activity adds no second card', () => {
    const session = {
      status: 'running', run: { location: folderLocation({ serverId: 'host-1', path: '/code/shop' }) },
      messages: [{ id: 'prompt', role: 'user', content: 'check the home page', timestamp: 1 }],
      sessionFolders: [], outboundPrompts: [], currentTurnStartedAt: 1, permissionQueue: [], questionQueue: [], rateLimitInfo: null,
    } as unknown as Session
    const reducer = new SessionEventReducer({
      registry: {},
      sessions: { byId: { [SESSION]: session } },
      settings: { rateLimitBehavior: 'ask' },
      planStore: { plans: {}, setStatus: () => {} },
      currentUserId: () => ALICE.id,
      playNotificationIfHidden: () => {},
      closePlanModal: () => {},
      log: () => {},
    } as unknown as SessionEventReducerDeps)
    reducer.apply(SESSION, { type: 'activity', activity: snapshotActivity })
    reducer.apply(SESSION, { type: 'activity', activity: snapshotActivity })

    const live = session.messages.filter((message) => message.browserSnapshot)
    expect(live).toHaveLength(1)
    const fromHistory = reloaded(history).find((message) => message.browserSnapshot)
    expect(live[0]).toMatchObject({ id: fromHistory?.id, role: fromHistory?.role, browserSnapshot: snapshot })
  })
})

describe('mobile draws a kept capture', () => {
  const cards = (model: TranscriptModel) => model.order.map((id) => model.items.get(id)!)
    .filter((item) => item.kind === 'browser_snapshot' || item.kind === 'browser_recording')

  test('history and a live activity give the same cards, and a replay adds none', () => {
    const saved = new TranscriptModel(SESSION)
    saved.prependHistory({ before: null, messages: history })
    expect(cards(saved)).toEqual([
      { kind: 'browser_snapshot', id: 'activity:capture-1', snapshot },
      { kind: 'browser_recording', id: 'activity:capture-2', recording },
    ])

    const live = new TranscriptModel(SESSION)
    live.apply({ type: 'activity', activity: snapshotActivity })
    live.apply({ type: 'activity', activity: recordingActivity })
    live.apply({ type: 'activity', activity: snapshotActivity })
    expect(cards(live)).toEqual(cards(saved))
  })
})
