import { afterAll, beforeAll, describe, expect, mock, test } from 'bun:test'
import { DatabaseSync } from './helpers/bun-sqlite'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { SessionLoadMessage } from '@solus/contracts/session-history'
import type { OrchestrationItem } from '@solus/contracts/session-exchange'

mock.module('node:sqlite', () => ({ DatabaseSync }))

// WHY: the acting session tools are thin adapters over the orchestrator. What
// matters is that each hands the orchestrator the order the agent asked for,
// names the calling session as the sender, and returns a result the host can
// read back after a reload: the card rebuilt from history must find the same
// message id the live card used. The retired tools must be gone, not stubbed.

let sessionTools: typeof import('@solus/server/execution/agents/tools/session-tools')
let startTool: typeof import('@solus/server/execution/agents/tools/start-sessions-tool')['startSessionsAgentTool']
let projection: typeof import('@solus/server/data/sessions/result-projection')
let closeDb: typeof import('@solus/server/db')['closeDb']

/** The peer's transcript. Messages 3 and 4 share one timestamp. */
const transcript: SessionLoadMessage[] = [1, 2, 3, 3, 5, 6].map((timestamp, index) => ({
  role: index % 2 ? 'assistant' : 'user', content: `message ${index + 1}`, timestamp: timestamp * 1000,
}))

interface Call { method: string; args: unknown[] }
const calls: Call[] = []
let savedReply = 'Review passed.'
let startingReceipt = false
let startupOutcome: OrchestrationItem | undefined
const previousDataDir = process.env.SOLUS_DATA_DIR
let dataDir = ''

beforeAll(async () => {
  dataDir = mkdtempSync(join(tmpdir(), 'solus-session-tools-'))
  process.env.SOLUS_DATA_DIR = dataDir
  sessionTools = await import('@solus/server/execution/agents/tools/session-tools')
  startTool = (await import('@solus/server/execution/agents/tools/start-sessions-tool')).startSessionsAgentTool
  projection = await import('@solus/server/data/sessions/result-projection')
  ;({ closeDb } = await import('@solus/server/db'))
  sessionTools.setSessionController({
    getSessionInfo: async (sessionId: string) => ({ sessionId, provider: 'codex', cwd: '/repo', slug: 'peer' }),
    liveStatus: () => 'running',
    pendingInputEvents: () => [],
    loadSessionTail: async (_provider: string, _sessionId: string, _projectPath: string | undefined, limit?: number) =>
      limit ? transcript.slice(-limit) : transcript,
    listAgentTargets: async () => [{
      provider: 'codex', label: 'Codex', available: true, defaultModel: 'gpt-test',
      models: [
        { id: 'gpt-test', label: 'GPT', reasoningLevels: ['medium'], defaultReasoningEffort: 'medium', defaultContextWindow: 1000 },
        // A superseded generation in the bundled profiles.
        { id: 'gpt-5.6-sol', label: 'Sol 5.6', reasoningLevels: ['medium'], defaultReasoningEffort: 'medium', defaultContextWindow: 1000 },
      ],
    }],
  } as never)
  sessionTools.setSessionOrchestration({
    spawn: async (...args) => { calls.push({ method: 'spawn', args }); return { exchangeId: 'm-created', sessionId: 'solus-child', starting: startingReceipt, waited: startupOutcome } },
    send: async (...args) => {
      calls.push({ method: 'send', args })
      const waitMs = (args[2] as { waitMs?: number }).waitMs ?? 0
      return waitMs > 0
        ? { exchangeId: 'm-sent', disposition: 'queued', waited: { type: 'report', report: { messageId: 'm-sent', sessionId: 'solus-peer', status: 'completed', outputs: [{ kind: 'work', workId: 'w1', title: 'Notes', workType: 'doc' }], reply: 'checked' } } }
        : { exchangeId: 'm-sent', disposition: 'queued' }
    },
    stop: (...args) => { calls.push({ method: 'stop', args }); return true },
    readExchange: (sender, exchangeId) => sender === 'solus-parent' && exchangeId === 'saved-result' ? {
      exchangeId, kind: 'prompt', senderSessionId: sender,
      targetSessionId: 'solus-peer', provider: 'codex', notify: true,
      state: 'settled', outcome: 'completed', outputs: [], notices: [], revising: false, answers: [], stops: 0,
      dispatchedAt: 1, deliveryState: 'queued',
      report: { messageId: exchangeId, sessionId: 'solus-peer', status: 'completed', outputs: [], reply: savedReply },
    } : undefined,

  })
})

afterAll(() => {
  closeDb?.()
  rmSync(dataDir, { recursive: true, force: true })
  if (previousDataDir === undefined) delete process.env.SOLUS_DATA_DIR
  else process.env.SOLUS_DATA_DIR = previousDataDir
})

const deps = (sessionId = 'solus-parent') => ({ ctx: { agentProvider: 'codex' as const, cwd: '/repo', sessionId } })
const start = { sessions: [{ prompt: 'build it', model_id: 'gpt-test' }] }
/** start_sessions from the calling session, as the agent calls it. */
const startSessions = (input: object, sessionId = 'solus-parent') => startTool.execute(input, {
  provider: 'codex', cwd: '/repo', sessionId: () => sessionId, emit: () => {},
  abortSignal: new AbortController().signal, parentToolUseId: () => undefined,
})

test('each session tool rejects invalid input before running its handler', async () => {
  calls.length = 0
  const invalidCalls = [
    { name: 'list_agent_targets', args: { host: 42 } },
    { name: 'read_session', args: { session_id: 42 } },
    { name: 'read_session_exchange', args: { exchange_id: 42 } },
    { name: 'search_sessions', args: { query: 42 } },
    { name: 'send_session', args: { session_id: 'solus-peer', message: 42 } },
    { name: 'stop_session', args: { session_id: 42 } },
  ]
  for (const { name, args } of invalidCalls) {
    const result = await sessionTools.executeSessionTool(name, args, deps())
    expect(result.ok).toBe(false)
    expect(result.text).not.toContain('Session tool error:')
    expect(result.text).toContain(name)
  }
  expect(calls).toEqual([])
})

/** The history row a tool result becomes, as a reloading client receives it. */
function reloaded(toolName: string, result: string) {
  const rows: SessionLoadMessage[] = [
    { role: 'tool', toolName, toolId: 't1', content: '', timestamp: 1 },
    { role: 'tool_result', toolResultForId: 't1', content: result, timestamp: 2 },
  ]
  return projection.projectSessionHistory(rows)[1]!.agentConversationResults
}


describe('the acting session tools', () => {
  test('send_session sends from the calling session and returns the message it opened', async () => {
    calls.length = 0
    const result = await sessionTools.executeSessionTool('send_session', { session_id: 'solus-peer', message: 'next step', delivery: 'steer' }, deps())
    expect(result.ok).toBe(true)
    expect(calls).toEqual([{ method: 'send', args: ['solus-parent', 'solus-peer', { prompt: 'next step', delivery: 'steer', notify: true, waitMs: 0 }] }])
    expect(reloaded('mcp__solus__send_session', result.text)).toEqual([{ sessionId: 'solus-peer', messageId: 'm-sent', provider: 'codex' }])
  })

  test('send_session passes the files it attaches as paths on this host', async () => {
    // WHY: the orchestrator uploads the files to the host that runs the
    // session, so the tool only checks them. Relative paths are the agent's
    // working directory; a retry with the same request_id names the same paths.
    const source = mkdtempSync(join(tmpdir(), 'solus-send-attachments-'))
    writeFileSync(join(source, 'shot.png'), 'png bytes')
    writeFileSync(join(source, 'log.txt'), 'log')
    calls.length = 0
    const caller = { ctx: { ...deps().ctx, cwd: source } }
    await sessionTools.executeSessionTool('send_session', { session_id: 'solus-peer', message: 'look', attachments: ['shot.png', join(source, 'log.txt')] }, caller)
    expect(calls[0]!.args[2]).toMatchObject({ prompt: 'look', attachments: [join(source, 'shot.png'), join(source, 'log.txt')] })
    rmSync(source, { recursive: true, force: true })
  })

  test('send_session refuses an attachment that is not a file, and sends nothing', async () => {
    calls.length = 0
    const result = await sessionTools.executeSessionTool('send_session', { session_id: 'solus-peer', message: 'look', attachments: ['/no/such/file.txt'] }, deps())
    expect(result).toEqual({ ok: false, text: 'Attachment /no/such/file.txt is not a file on this host.' })
    expect(calls).toEqual([])
  })

  // WHY: a session hears back from each message it sends, so it can tell the
  // person what came of it. The host decides this; the tool has no switch for it.
  test('send_session always asks for the outcome back', async () => {
    calls.length = 0
    const result = await sessionTools.executeSessionTool('send_session', { session_id: 'solus-peer', message: 'fyi' }, deps())
    expect(calls[0]!.args[2]).toEqual({ prompt: 'fyi', delivery: 'queue', notify: true, waitMs: 0 })
    expect(result.text).toContain('Its outcome comes back here.')
    // The old switch is refused, not ignored, so no agent believes it turned reports off.
    calls.length = 0
    expect((await sessionTools.executeSessionTool('send_session', { session_id: 'solus-peer', message: 'fyi', report: false }, deps())).ok).toBe(false)
    expect(calls).toEqual([])
  })

  test('send_session with wait_seconds returns the report it waited for, and a reload reads it from the result', async () => {
    calls.length = 0
    const result = await sessionTools.executeSessionTool('send_session', { session_id: 'solus-peer', message: 'check', wait_seconds: 30 }, deps())
    expect(calls[0]!.args[2]).toMatchObject({ waitMs: 30_000 })
    expect(result.text).toContain('It finished while you waited')
    expect(result.text.endsWith('Reply:\nchecked')).toBe(true)
    expect(reloaded('send_session', result.text)).toEqual([{
      sessionId: 'solus-peer', messageId: 'm-sent', provider: 'codex',
      report: { messageId: 'm-sent', sessionId: 'solus-peer', status: 'completed', outputs: [{ kind: 'work', workId: 'w1', title: 'Notes', workType: 'doc' }], reply: 'checked' },
    }])
  })

  test('wait_seconds past the limit is refused', async () => {
    calls.length = 0
    expect((await sessionTools.executeSessionTool('send_session', { session_id: 'solus-peer', message: 'x', wait_seconds: 601 }, deps())).ok).toBe(false)
    expect(calls).toEqual([])
  })

  test('start_sessions hands the orchestrator each order and returns results a reload reads back', async () => {
    calls.length = 0
    const result = await startSessions(start)
    expect(result.ok).toBe(true)
    expect(calls).toHaveLength(1)
    // The last argument is the batch: one session alone is not a batch.
    expect(calls[0]).toMatchObject({ method: 'spawn', args: ['solus-parent', { prompt: 'build it', provider: 'codex', modelId: 'gpt-test', cwd: '/repo' }, 0, undefined, undefined, undefined] })
    expect(reloaded('start_sessions', result.text)).toEqual([{ sessionId: 'solus-child', messageId: 'm-created', provider: 'codex', item: 0 }])
  })

  // WHY: the sessions of one call report to the caller together, when the last
  // one ends (docs/plans/meta-thread.md). The host can hold a report only if it
  // knows which sessions one call started.
  test('start_sessions names the sessions of one call as one batch', async () => {
    calls.length = 0
    await startSessions({ sessions: [start.sessions[0], { ...start.sessions[0], prompt: 'test it' }] })
    const batchIds = calls.map((call) => call.args[5])
    expect(batchIds).toEqual([expect.any(String), batchIds[0]])
  })

  test('invalid start fields identify the value to correct without starting work', async () => {
    calls.length = 0
    const result = await startSessions({ ...start, wait_seconds: 601 })
    expect(result.ok).toBe(false)
    expect(result.text).toContain('wait_seconds')
    expect(result.text).toContain('600')
    expect(calls).toEqual([])
  })

  test('start_sessions starts twenty sessions and rejects a larger batch before spawning any', async () => {
    calls.length = 0
    const sessions = Array.from({ length: 20 }, (_, index) => ({
      ...start.sessions[0],
      prompt: `session ${index + 1}`,
    }))
    const result = await startSessions({ sessions })
    expect(result.ok).toBe(true)
    expect(result.text).toContain('Started 20 of 20 sessions.')
    expect(calls).toHaveLength(20)

    calls.length = 0
    const oversized = await startSessions({ sessions: [...sessions, start.sessions[0]] })
    expect(oversized.ok).toBe(false)
    expect(oversized.text).toContain('20')
    expect(calls).toEqual([])
  })

  test('stop_session stops the target on behalf of the caller', async () => {
    calls.length = 0
    expect((await sessionTools.executeSessionTool('stop_session', { session_id: 'solus-peer' }, deps())).ok).toBe(true)
    expect(calls).toEqual([{ method: 'stop', args: ['solus-parent', 'solus-peer'] }])
  })

  test('a session cannot message itself', async () => {
    const result = await sessionTools.executeSessionTool('send_session', { session_id: 'solus-parent', message: 'hi' }, deps())
    expect(result).toEqual({ ok: false, text: 'Cannot message your own session.' })
  })

  test('the tools the redesign replaced are gone', async () => {
    for (const retired of ['read_task_sessions', 'wait_for_session', 'create_session', 'prompt_session', 'find_sessions']) {
      expect((await sessionTools.executeSessionTool(retired, { session_id: 'solus-peer' }, deps())).ok).toBe(false)
    }
  })
})

// WHY: an agent that reads every generation of every provider picks an old
// one as often as not, and the list grows with each release. It sees only the
// current models, but a superseded id it already knows still starts a session.
describe('list_agent_targets', () => {
  test('leaves superseded models out and counts them; start_sessions still accepts their ids', async () => {
    const listed = JSON.parse((await sessionTools.executeSessionTool('list_agent_targets', {}, deps())).text)
    expect(listed.targets).toEqual([expect.objectContaining({ provider: 'codex', models: [expect.objectContaining({ id: 'gpt-test' })], legacyModelsOmitted: 1 })])
    const started = await startSessions({ sessions: [{ ...start.sessions[0], model_id: 'gpt-5.6-sol' }] })
    expect(started.ok).toBe(true)
  })
})

// WHY: a parent following a long-running child reads it again and again. Reading
// the whole transcript each time fills the parent's context; a position lets it
// read only what comes after, and two messages that share one timestamp are
// still two positions, so neither is skipped.
describe('read_session paging', () => {
  const read = async (args: Record<string, unknown>) => JSON.parse((await sessionTools.executeSessionTool('read_session', { session_id: 'solus-peer', ...args }, deps())).text)
  const texts = (result: { items: Array<{ text: string }> }) => result.items.map((item) => item.text)

  test('reads from the start and continues from nextPosition', async () => {
    const first = await read({ limit: 3 })
    expect(texts(first)).toEqual(['message 1', 'message 2', 'message 3'])
    expect(first.hasMore).toBe(true)
    expect(first.session).toMatchObject({ sessionId: 'solus-peer', status: 'running', itemCount: 6 })
    const second = await read({ after_position: first.nextPosition })
    expect(texts(second)).toEqual(['message 4', 'message 5', 'message 6'])
    expect(second.hasMore).toBe(false)
  })

  test('a limit above the bound reads the bound instead of failing', async () => {
    // WHY: Codex drops `maximum` from the tool declaration, so an agent cannot see the bound. A
    // refused call only costs it a retry; reading the largest page gives it what it asked for.
    const result = await sessionTools.executeSessionTool('read_session', { session_id: 'solus-peer', limit: 60_000 }, deps())
    expect(result.ok).toBe(true)
    expect(texts(JSON.parse(result.text))).toHaveLength(6)
    expect((await sessionTools.executeSessionTool('read_session', { session_id: 'solus-peer', limit: 0 }, deps())).ok).toBe(false)
  })

  test('an item id that is not in the session is an error, not an empty page', async () => {
    const result = await sessionTools.executeSessionTool('read_session', { session_id: 'solus-peer', item_id: 'missing' }, deps())
    expect(result).toEqual({ ok: false, text: 'Session solus-peer has no item missing.' })
  })
})


test('retry keys reach both orchestration commands', async () => {
  calls.length = 0
  await sessionTools.executeSessionTool('send_session', { session_id: 'solus-peer', message: 'retry me', request_id: 'send-1' }, deps())
  expect(calls[0]!.args[2]).toMatchObject({ requestId: 'send-1', waitMs: 0, notify: true })
  await startSessions({ ...start, request_id: 'start-1' })
  expect(calls[1]!.args[3]).toBe('start-1#0')
})

test('saved exchange reads expose a result without consuming its queued report', async () => {
  calls.length = 0
  const result = await sessionTools.executeSessionTool('read_session_exchange', { exchange_id: 'saved-result' }, deps())
  expect(result.ok).toBe(true)
  expect(result.text).toContain('settled')
  expect(result.text).toContain('Report delivery: queued')
  expect(result.text).toContain('Review passed.')
  expect(calls).toEqual([])
  expect((await sessionTools.executeSessionTool('read_session_exchange', { exchange_id: 'saved-result' }, deps('other-caller'))).ok).toBe(false)
  expect((await sessionTools.executeSessionTool('read_session_exchange', {}, deps())).ok).toBe(false)
})

// WHY: a session's id is chosen before its provider starts, so a receipt
// accepted during startup already names the session a reloaded card opens. It
// links nothing yet: there is no transcript to open until the provider starts.
test('an accepted creation names its session and exchange, and links no transcript yet', async () => {
  startingReceipt = true
  try {
    const result = await startSessions(start)
    expect(result.ok).toBe(true)
    expect(result.text).toContain('Startup continues in the background')
    expect(result.text).toContain('read_session_exchange with exchange_id=m-created')
    expect(result.text).not.toContain('session://open')
    expect(result.text).toContain('1. Session solus-child.')
    expect(reloaded('start_sessions', result.text)).toEqual([expect.objectContaining({ sessionId: 'solus-child', messageId: 'm-created' })])
  } finally { startingReceipt = false }
})

test('a startup failure received during an explicit wait is included in the pending receipt', async () => {
  startingReceipt = true
  startupOutcome = { type: 'report', report: { messageId: 'm-created', sessionId: 'solus-child', status: 'failed', outputs: [], reply: 'Provider unavailable' } }
  try {
    const result = await startSessions({ ...start, wait_seconds: 10 })
    expect(result.text).toContain('Provider startup ended')
    expect(result.text).toContain('Provider unavailable')
    expect(result.text).not.toContain('Startup continues in the background')
    expect(reloaded('start_sessions', result.text)?.[0]?.report?.status).toBe('failed')
  } finally { startingReceipt = false; startupOutcome = undefined }
})

test('full saved replies are read in bounded pages without consuming report delivery', async () => {
  savedReply = 'a'.repeat(6000) + '\nThe unresolved issue is on the next page.'
  calls.length = 0
  try {
    const first = await sessionTools.executeSessionTool('read_session_exchange', { exchange_id: 'saved-result', reply_offset: 0 }, deps())
    expect(first.text).toContain('a'.repeat(6000))
    expect(first.text).not.toContain('The unresolved issue')
    expect(first.text).toContain('next_reply_offset: 6000')
    const second = await sessionTools.executeSessionTool('read_session_exchange', { exchange_id: 'saved-result', reply_offset: 6000 }, deps())
    expect(second.text).toContain(savedReply.slice(6000))
    expect(second.text).toContain('next_reply_offset: null')
    expect(second.text).toContain('Report delivery: queued')
    expect(calls).toEqual([])
    expect((await sessionTools.executeSessionTool('read_session_exchange', { exchange_id: 'saved-result', reply_offset: savedReply.length + 1 }, deps())).ok).toBe(false)
    expect((await sessionTools.executeSessionTool('read_session_exchange', { exchange_id: 'saved-result', reply_offset: -1 }, deps())).ok).toBe(false)
  } finally { savedReply = 'Review passed.' }
})
