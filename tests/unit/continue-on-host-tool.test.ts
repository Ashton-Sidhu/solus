import { afterAll, beforeAll, describe, expect, mock, test } from 'bun:test'
import { EventEmitter } from 'node:events'
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { continueHostAnswers, type SessionContinuation, type SessionContinuationTarget, type SessionContinueRequest } from '@solus/contracts/session-continuation'
import type { AgentId, NormalizedEvent } from '@solus/contracts/types'
import type { Actor } from '@solus/server/admission/actor'
import type { AgentBackend } from '@solus/server/execution/agents/agent-backend'
import type { AgentToolContext } from '@solus/server/execution/agents/tools/agent-tool'
import { DatabaseSync } from './helpers/bun-sqlite'

mock.module('node:sqlite', () => ({ DatabaseSync }))

// WHY: docs/plans/continue-on-another-host.md decision 3. An agent asks to continue
// on another host with the person's words ("my Windows host"). Moving the code to
// another machine needs the person's click, because a prompt or a file the agent
// read can name a host too: the tool always shows a card, and continues only on a
// host that the card's answer names and that can take the session. Words that match
// no host show no card, so the agent can ask what the person meant.

type Runtime = import('@solus/server/execution/session-runtime').SessionRuntime
type Question = Extract<NormalizedEvent, { type: 'question_request' }>

let root: string
let runtimeModule: typeof import('@solus/server/execution/session-runtime')
let tool: typeof import('@solus/server/execution/agents/tools/continue-on-host-tool')
let closeDb: typeof import('@solus/server/db')['closeDb']
let HOST_ACTOR: Actor
const previousDataDir = process.env.SOLUS_DATA_DIR

const TARGETS: SessionContinuationTarget[] = [
  { hostId: 'win-1', label: 'Gaming rig', os: 'windows', reason: null },
  { hostId: 'mac-1', label: 'Studio Mac', os: 'macos', reason: null },
  { hostId: 'lin-1', label: 'Build box', os: 'linux', reason: null },
  { hostId: 'lin-2', label: 'Old box', os: 'linux', reason: 'Offline' },
]
const continued: SessionContinueRequest[] = []

beforeAll(async () => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'solus-continue-tool-')))
  process.env.SOLUS_DATA_DIR = join(root, 'data')
  runtimeModule = await import('@solus/server/execution/session-runtime')
  tool = await import('@solus/server/execution/agents/tools/continue-on-host-tool')
  ;({ closeDb } = await import('@solus/server/db'))
  ;({ HOST_ACTOR } = await import('@solus/server/admission/actor'))
  tool.setContinueOnHostTool({
    targets: async () => TARGETS,
    actorOfSession: () => HOST_ACTOR,
    continuations: {
      continue: async (request): Promise<SessionContinuation> => {
        continued.push(request)
        return { state: 'pending', targetHostId: request.targetHostId, targetLabel: 'x', acceptedAt: 1, questionId: request.questionId, nextPrompt: request.nextPrompt }
      },
    },
  })
})

afterAll(() => {
  tool.setContinueOnHostTool(null)
  closeDb()
  if (previousDataDir === undefined) delete process.env.SOLUS_DATA_DIR
  else process.env.SOLUS_DATA_DIR = previousDataDir
  rmSync(root, { recursive: true, force: true })
})

/** A provider that answers no question itself: only the tool takes the answer of its card. */
class QuietBackend extends EventEmitter {
  readonly id: AgentId = 'codex'
  readonly permissions = {
    getPendingInfo: () => undefined,
    respondToPermission: () => false,
    respondToQuestion: () => false,
    clearPendingForSession: () => {},
    setCurrentSessionId: () => {},
  }
  getSessionHandle(): undefined { return undefined }
  cancelSession(): boolean { return false }
  isSessionRunning(): boolean { return false }
  getPendingHandles(): never[] { return [] }
}

/** A session with a running turn; the tool's events go through the provider event path, as a real turn's do. */
function liveSession(sessionId: string) {
  const backend = new QuietBackend()
  // SAFETY: the test backend has each member that the event path of a question reads.
  const runtime: Runtime = new runtimeModule.SessionRuntime(new Map([['codex', backend as unknown as AgentBackend]]))
  const thread = `thread-${sessionId}`
  runtime.agentSessionToSession.set(thread, sessionId)
  runtime.activeSessions.set(sessionId, {
    sessionId, agentSessionId: thread, backendId: 'codex', status: 'running', pendingInputEvents: [],
    lastActivityAt: Date.now(), promptCount: 1,
  })
  const events: NormalizedEvent[] = []
  const waiting: (() => void)[] = []
  runtime.on('event', (id: string, event: NormalizedEvent) => {
    if (id !== sessionId) return
    events.push(event)
    for (const wake of waiting.splice(0)) wake()
  })
  const cards = () => events.filter((event): event is Question => event.type === 'question_request')
  const shown = async (): Promise<Question> => {
    while (cards().length < 1) await new Promise<void>((wake) => { waiting.push(wake) })
    return cards()[0]!
  }
  const stop = new AbortController()
  const context: AgentToolContext = {
    provider: 'codex', cwd: root, sessionId: () => sessionId, abortSignal: stop.signal, parentToolUseId: () => undefined,
    emit: (event) => { backend.emit('normalized', thread, event) },
  }
  const answer = (card: Question, answers: Record<string, string>) => runtime.inputRequests.respondToQuestion(sessionId, card.questionId, answers, HOST_ACTOR)
  return { events, shown, context, stop, answer }
}

describe('matching the person\'s words', () => {
  test('words with an operating system match the one host that runs it', () => {
    expect(tool.matchContinuationTargets(TARGETS, 'my Windows host').map((target) => target.hostId)).toEqual(['win-1'])
    expect(tool.matchContinuationTargets(TARGETS, 'the mac').map((target) => target.hostId)).toEqual(['mac-1'])
  })

  test('a label matches exactly, and its words match in part', () => {
    expect(tool.matchContinuationTargets(TARGETS, 'Build box').map((target) => target.hostId)).toEqual(['lin-1'])
    expect(tool.matchContinuationTargets(TARGETS, 'gaming').map((target) => target.hostId)).toEqual(['win-1'])
  })

  test('words that fit several hosts match each of them; words that fit none match none', () => {
    expect(tool.matchContinuationTargets(TARGETS, 'my linux machine').map((target) => target.hostId)).toEqual(['lin-1', 'lin-2'])
    expect(tool.matchContinuationTargets(TARGETS, 'the raspberry pi')).toEqual([])
  })
})

describe('continue_on_host', () => {
  test('one match opens the card with that host chosen; the answer makes a pending continuation and tells the agent to end its turn', async () => {
    const live = liveSession('s-accept')
    const run = tool.continueOnHostAgentTool.execute({ host: 'my Windows host', reason: 'You are going to your Windows PC.', nextPrompt: 'Run the tests.' }, live.context)
    const card = await live.shown()
    expect(card.kind).toBe('continue-host')
    expect(card.continueHost).toEqual({ chosenHostId: 'win-1', reason: 'You are going to your Windows PC.', targets: TARGETS })
    expect(await live.answer(card, continueHostAnswers({ status: 'chosen', hostId: 'win-1' }))).toBe(true)
    const result = await run
    expect(result.ok).toBe(true)
    expect(JSON.parse(result.text)).toMatchObject({ continuing: true, host: { hostId: 'win-1' }, state: 'pending' })
    expect(result.text).toContain('End your turn now')
    expect(continued.at(-1)).toEqual({ sessionId: 's-accept', targetHostId: 'win-1', questionId: card.questionId, nextPrompt: 'Run the tests.' })
    expect(live.events.some((event) => event.type === 'permission_resolved' && event.questionId === card.questionId)).toBe(true)
    // WHY: decision 3. The conversation keeps the answered card as one line on every
    // client, so the answer is recorded with the chosen host's label, and with no activity row.
    const recorded = live.events.find((event) => event.type === 'question_answered')
    expect(recorded?.type === 'question_answered' && recorded.answer).toMatchObject({ questionId: card.questionId, answers: { status: 'chosen', hostId: 'win-1', hostLabel: 'Gaming rig' } })
    expect(live.events.some((event) => event.type === 'activity')).toBe(false)
  })

  test('several matches: the card lists them and chooses none', async () => {
    const live = liveSession('s-several')
    const run = tool.continueOnHostAgentTool.execute({ host: 'linux', reason: 'Continue on Linux.' }, live.context)
    const card = await live.shown()
    expect(card.continueHost?.chosenHostId).toBeUndefined()
    expect(card.continueHost?.targets.map((target) => target.hostId)).toEqual(['lin-1', 'lin-2'])
    await live.answer(card, continueHostAnswers({ status: 'chosen', hostId: 'lin-1' }))
    expect(JSON.parse((await run).text)).toMatchObject({ continuing: true, host: { hostId: 'lin-1' } })
  })

  test('a decline continues nothing', async () => {
    const live = liveSession('s-decline')
    const before = continued.length
    const run = tool.continueOnHostAgentTool.execute({ reason: 'Continue elsewhere.' }, live.context)
    const card = await live.shown()
    expect(card.continueHost?.targets).toEqual(TARGETS)
    await live.answer(card, continueHostAnswers({ status: 'declined' }))
    expect(JSON.parse((await run).text)).toMatchObject({ continuing: false, declined: true })
    const recorded = live.events.find((event) => event.type === 'question_answered')
    expect(recorded?.type === 'question_answered' && recorded.answer.answers).toEqual({ status: 'declined' })
    expect(continued.length).toBe(before)
  })

  test('an answer that names a host that cannot take the session continues nothing', async () => {
    const live = liveSession('s-unavailable')
    const before = continued.length
    const run = tool.continueOnHostAgentTool.execute({ reason: 'Continue elsewhere.' }, live.context)
    await live.answer(await live.shown(), { hostId: 'lin-2' })
    expect(JSON.parse((await run).text)).toMatchObject({ continuing: false })
    expect(continued.length).toBe(before)
  })

  test('words that match no host show no card and answer with the targets', async () => {
    const live = liveSession('s-none')
    const result = await tool.continueOnHostAgentTool.execute({ host: 'the raspberry pi', reason: 'Continue there.' }, live.context)
    expect(result.ok).toBe(false)
    expect(JSON.parse(result.text).targets.map((target: { hostId: string }) => target.hostId)).toEqual(['win-1', 'mac-1', 'lin-1', 'lin-2'])
    expect(live.events.some((event) => event.type === 'question_request')).toBe(false)
  })

  test('a stopped run closes the card and continues nothing', async () => {
    const live = liveSession('s-stop')
    const before = continued.length
    const run = tool.continueOnHostAgentTool.execute({ reason: 'Continue elsewhere.' }, live.context)
    const card = await live.shown()
    live.stop.abort()
    expect((await run).ok).toBe(false)
    expect(continued.length).toBe(before)
    expect(live.events.some((event) => event.type === 'permission_resolved' && event.questionId === card.questionId)).toBe(true)
  })
})
