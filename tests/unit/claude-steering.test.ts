import { beforeAll, describe, expect, mock, test } from 'bun:test'
import { DatabaseSync } from './helpers/bun-sqlite'
import type { Options, SDKUserMessage } from '@anthropic-ai/claude-agent-sdk'
import type { NormalizedEvent } from '@solus/contracts/types'

mock.module('node:sqlite', () => ({ DatabaseSync }))

const realCliEnv = await import('@solus/server/cli-env')
mock.module('@solus/server/cli-env', () => ({
  ...realCliEnv,
  warmCliPath: async () => '/fixture/bin',
  findOnPath: () => '/fixture/bin/claude',
  // On win32 resolveClaudeExecutable asks startableCommand too; the fixture is an .exe there.
  startableCommand: () => ({ file: '/fixture/bin/claude.exe', args: [] }),
}))

/** Raw provider messages the mocked SDK replays for the turn-lifetime tests.
 *  Only `query` is stubbed — the rest of the SDK (notably `tool`) is still
 *  needed by the MCP servers the backend builds. */
let scriptedMessages: unknown[] = []
let capturedOptions: Options | null = null
let stopTaskError: Error | undefined
const realSdk = await import('@anthropic-ai/claude-agent-sdk')
mock.module('@anthropic-ai/claude-agent-sdk', () => ({
  ...realSdk,
  query: ({ options }: { options: Options }) => {
    capturedOptions = options
    return Object.assign((async function* () {
      for (const msg of scriptedMessages) {
        // A turn end: the CLI runs the Stop hook with the schedules it holds.
        if (msg && typeof msg === 'object' && 'stopHookCrons' in msg) {
          const hookInput = { hook_event_name: 'Stop', session_crons: msg.stopHookCrons }
          for (const matcher of options.hooks?.Stop ?? []) {
            for (const hook of matcher.hooks) await hook(hookInput as never, undefined, { signal: new AbortController().signal })
          }
          continue
        }
        yield msg
      }
    })(), { stopTask: async () => { if (stopTaskError) throw stopTaskError } })
  },
}))

let ClaudeBackend: typeof import('@solus/server/execution/agents/claude/claude-backend')['ClaudeBackend']
let ClaudeAgent: typeof import('@solus/server/execution/agents/claude/claude-agent')['ClaudeAgent']
let TurnInputChannel: typeof import('@solus/server/execution/agents/claude/claude-turn-input')['TurnInputChannel']
beforeAll(async () => {
  ;({ ClaudeBackend } = await import('@solus/server/execution/agents/claude/claude-backend'))
  ;({ ClaudeAgent } = await import('@solus/server/execution/agents/claude/claude-agent'))
  ;({ TurnInputChannel } = await import('@solus/server/execution/agents/claude/claude-turn-input'))
})

const opening = (text: string): SDKUserMessage =>
  ({ type: 'user', message: { role: 'user', content: text }, parent_tool_use_id: null }) as SDKUserMessage

function activeRun(backend: unknown, sessionId: string) {
  const input = new TurnInputChannel(opening('Refactor the parser'), 'Refactor the parser')
  ;(backend as { activeRuns: Map<string, unknown> }).activeRuns.set(sessionId, { input })
  return input
}

describe('ClaudeBackend steering', () => {
  test('reports the first unanswered API request even after Claude initializes', async () => {
    scriptedMessages = [
      { type: 'system', subtype: 'init', session_id: 'startup-thread', model: 'claude', slash_commands: [] },
      { type: 'system', subtype: 'status', status: 'requesting' },
      { type: 'system', subtype: 'status', status: 'requesting' },
      { type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: 'Ready' }] } },
      { type: 'system', subtype: 'status', status: 'requesting' },
      { type: 'result', subtype: 'success', result: 'Ready' },
    ]
    const timeline: string[] = []
    const { events } = new ClaudeAgent().run({
      prompt: 'Start', cwd: '/tmp',
      reportStartupPhase: (phase) => timeline.push(phase),
    })
    for await (const event of events) {
      if (event.type === 'session_init' || event.type === 'assistant_message') timeline.push(event.type)
    }
    expect(timeline).toEqual(['session_init', 'connecting', 'waiting', 'assistant_message'])
  })

  test('a pending fork cannot report its source as its own session', async () => {
    scriptedMessages = []
    const backend = new ClaudeBackend()
    backend.on('error', () => {})
    const handle = backend.startRun({
      provider: 'claude-code', prompt: 'fork', cwd: '/tmp', tools: [],
      permissionMode: 'supervised', persistence: 'ephemeral', service: 'sessions',
      conversation: { kind: 'fork', sourceThreadId: 'source-thread' },
    })
    expect(handle.agentSessionId).toBeNull()
    await handle.runPromise
    expect(capturedOptions?.resume).toBe('source-thread')
    expect(capturedOptions?.forkSession).toBe(true)
  })

  test('a response fork passes the selected Claude checkpoint to the SDK', async () => {
    scriptedMessages = []
    const backend = new ClaudeBackend()
    backend.on('error', () => {})
    const handle = backend.startRun({
      provider: 'claude-code', prompt: 'fork', cwd: '/tmp', tools: [],
      permissionMode: 'supervised', persistence: 'ephemeral', service: 'sessions',
      conversation: { kind: 'fork', sourceThreadId: 'source-thread', pointId: 'reply-uuid' },
    })
    await handle.runPromise
    expect(capturedOptions).toMatchObject({ resume: 'source-thread', forkSession: true, resumeSessionAt: 'reply-uuid' })
  })

  test('delivers into the turn that is already running, not the next one', async () => {
    const backend = new ClaudeBackend()
    const input = activeRun(backend, 'session-1')

    // Drain the opening message so the agent loop is parked on the open stream,
    // exactly as it is mid-turn while the model works.
    const reader = input.stream[Symbol.asyncIterator]()
    await reader.next()
    const midTurn = reader.next()

    await expect(backend.steerSession('session-1', { prompt: 'Use the visitor pattern instead' }))
      .resolves.toBeTruthy()

    const delivered = await midTurn
    expect(delivered.done).toBe(false)
    expect(delivered.value?.message.content).toBe('Use the visitor pattern instead')
    // 'next' lets the in-flight request finish and hands the message over at the
    // model's next decision point. 'now' would abort the request instead, losing
    // the partial work the steer is meant to redirect.
    expect(delivered.value?.priority).toBe('next')
  })

  test('carries image attachments as content blocks', async () => {
    const backend = new ClaudeBackend()
    const input = activeRun(backend, 'session-1')
    const reader = input.stream[Symbol.asyncIterator]()
    await reader.next()
    const midTurn = reader.next()

    await backend.steerSession('session-1', {
      prompt: 'Match this mockup',
      imageAttachments: [{ mimeType: 'image/png', dataUrl: 'data:image/png;base64,aW1hZ2U=' }],
    })

    expect((await midTurn).value?.message.content).toEqual([
      { type: 'text', text: 'Match this mockup' },
      { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'aW1hZ2U=' } },
    ])
  })

  test('declines once the turn has settled so the prompt is queued, not dropped', async () => {
    const backend = new ClaudeBackend()
    const input = activeRun(backend, 'session-1')
    input.close()

    await expect(backend.steerSession('session-1', { prompt: 'Follow up' }))
      .resolves.toBeNull()
  })

  test('declines while the turn is settling, before its stream has closed', async () => {
    const backend = new ClaudeBackend()
    const input = activeRun(backend, 'session-1')
    // The result has landed and the git snapshot is still running, so the stream
    // is open but nothing will read from it again. Accepting here is what showed
    // the user a steer bubble that was never answered.
    input.seal()
    expect(input.closed).toBe(false)

    await expect(backend.steerSession('session-1', { prompt: 'Follow up' }))
      .resolves.toBeNull()
  })

  test('declines when no run is active for the session', async () => {
    const backend = new ClaudeBackend()
    await expect(backend.steerSession('session-unknown', { prompt: 'Follow up' }))
      .resolves.toBeNull()
  })
})

describe('ClaudeAgent turn input lifetime', () => {
  test('withholds Claude cloud scheduling in favor of Solus automations, and keeps session schedules', async () => {
    scriptedMessages = [{ type: 'result', subtype: 'success', result: 'done' }]
    const { events } = new ClaudeAgent().run({ prompt: 'Schedule a reminder', cwd: '/tmp' })
    for await (const _event of events) { /* drain the mocked run */ }

    expect(capturedOptions?.disallowedTools).toEqual(expect.arrayContaining(['RemoteTrigger', 'Skill(schedule)']))
    // A session schedule fires in this session, which stays open for it.
    for (const tool of ['CronCreate', 'CronDelete', 'CronList']) expect(capturedOptions?.disallowedTools).not.toContain(tool)
  })

  test("withholds the person's claude.ai connector to Solus", async () => {
    // WHY: the run has the Solus tools bound to its session. The connector's
    // copies reach the host with no session, so a session they start has no
    // parent and reports to no one.
    scriptedMessages = [{ type: 'result', subtype: 'success', result: 'done' }]
    const { events } = new ClaudeAgent().run({ prompt: 'Start a review session', cwd: '/tmp' })
    for await (const _event of events) { /* drain the mocked run */ }

    expect(capturedOptions?.disallowedTools).toContain('mcp__claude_ai_Solus')
    expect(capturedOptions?.disallowedTools).not.toContain('mcp__solus')
  })

  // WHY: the CLI keeps a session schedule (CronCreate, ScheduleWakeup, /loop)
  // in its own process. Closing the input at the result ends that process, so
  // the schedule never fires. It must keep the query open, without holding the
  // turn: the turn still completes (docs/plans/session-schedules.md).
  test('a pending schedule keeps the stream open until a turn end no longer reports it', async () => {
    const wake = { id: 'cron-1', schedule: '*/10 * * * *', recurring: false, prompt: 'check the log' }
    scriptedMessages = [
      { stopHookCrons: [wake] },
      { type: 'result', subtype: 'success', result: 'scheduled' },
      // The fire: a turn the CLI starts in the open query.
      { type: 'system', subtype: 'init', session_id: 'session-1', model: 'claude', tools: [], skills: [] },
      { stopHookCrons: [] },
      { type: 'result', subtype: 'success', result: 'checked' },
    ]
    const input = new TurnInputChannel(opening('Check the log in 10 minutes'), 'Check the log in 10 minutes')
    const { events } = new ClaudeAgent().run({ prompt: input, cwd: '/tmp' })
    const stream = events[Symbol.asyncIterator]()

    expect((await stream.next()).value).toEqual({ type: 'background_task_started', taskId: 'schedule:cron-1', awaitable: true, kind: 'schedule', description: 'check the log' })
    expect((await stream.next()).value).toMatchObject({ type: 'task_complete' })
    expect(input.closed).toBe(false)

    let event = await stream.next()
    while (!event.done && event.value.type !== 'background_task_settled') event = await stream.next()
    expect(event.value).toEqual({ type: 'background_task_settled', taskId: 'schedule:cron-1', status: 'completed' })
    while (!(await stream.next()).done) { /* drain the fired turn */ }
    expect(input.closed).toBe(true)
  })

  test('stopping a pending schedule while the agent is idle closes the stream', async () => {
    scriptedMessages = [
      { stopHookCrons: [{ id: 'cron-1', schedule: '*/10 * * * *', recurring: true, prompt: 'check the log' }] },
      { type: 'result', subtype: 'success', result: 'scheduled' },
    ]
    const input = new TurnInputChannel(opening('Check the log every 10 minutes'), 'Check the log every 10 minutes')
    const { events, stopTask } = new ClaudeAgent().run({ prompt: input, cwd: '/tmp' })
    const stream = events[Symbol.asyncIterator]()
    expect((await stream.next()).value).toMatchObject({ type: 'background_task_started', taskId: 'schedule:cron-1' })
    expect((await stream.next()).value).toMatchObject({ type: 'task_complete' })
    expect(input.closed).toBe(false)

    // No call deletes a schedule; it ends with the process the closed input ends.
    expect(await stopTask('schedule:cron-1')).toBe(true)
    expect(input.closed).toBe(true)
  })

  test('requests TodoWrite so Claude 5 models can drive the progress tracker', async () => {
    scriptedMessages = [{ type: 'result', subtype: 'success', result: 'done' }]
    const { events } = new ClaudeAgent().run({ prompt: 'Plan the work', cwd: '/tmp', allowedTools: ['Read'] })
    for await (const _event of events) { /* drain the mocked run */ }

    expect(capturedOptions?.allowedTools).toEqual(['TodoWrite', 'Read'])
  })

  test('holds the stream open past the result while a background task is in flight', async () => {
    scriptedMessages = [
      { type: 'system', subtype: 'task_started', task_id: 'task-1', tool_use_id: 'tool-1' },
      { type: 'result', subtype: 'success', result: 'done' },
      { type: 'system', subtype: 'task_notification', task_id: 'task-1', status: 'completed' },
      { type: 'system', subtype: 'init', session_id: 'session-1', model: 'claude-test', skills: [] },
      {
        type: 'result',
        subtype: 'success',
        is_error: false,
        result: 'The background agent reported back.',
        origin: { kind: 'task-notification' },
      },
    ]
    const input = new TurnInputChannel(opening('Kick off a background agent'), 'Kick off a background agent')
    const { events } = new ClaudeAgent().run({ prompt: input, cwd: '/tmp' })
    const stream = events[Symbol.asyncIterator]()

    expect((await stream.next()).value).toMatchObject({ type: 'background_task_started' })
    expect(input.closed).toBe(false)

    // The turn's own result lands, but closing here would cut the SDK query off
    // from the sub-agent that is still running. The open query must also keep
    // accepting Enter-to-steer input instead of silently falling back to queue.
    expect((await stream.next()).value).toMatchObject({ type: 'task_complete' })
    expect(input.closed).toBe(false)
    expect(input.push(opening('Also simplify the architecture'))).toBe(true)

    // WHY: the settle is not the end of the query. The SDK restarts its loop to
    // hand the notification to the main agent, and `canUseTool` rides this same
    // stream. Closing on the settle left that continuation with a dead stream, so
    // every permission request in it — AskUserQuestion above all — came back as
    // "AbortError: Stream closed" without ever reaching the user.
    expect((await stream.next()).value).toMatchObject({ type: 'background_task_settled' })
    expect(input.closed).toBe(false)
    expect((await stream.next()).value).toMatchObject({ type: 'session_init' })
    expect(input.closed).toBe(false)

    // The continuation reports its own result; that is where the turn ends.
    while (!(await stream.next()).done) { /* drain the continuation */ }
    expect(input.closed).toBe(true)
  })

  test('closes the stream once the last task is stopped after the turn settled', async () => {
    scriptedMessages = [
      { type: 'system', subtype: 'task_started', task_id: 'task-1', tool_use_id: 'tool-1' },
      { type: 'result', subtype: 'success', result: 'done' },
      { type: 'system', subtype: 'task_notification', task_id: 'task-1', status: 'stopped' },
    ]
    const input = new TurnInputChannel(opening('Watch the CI run'), 'Watch the CI run')
    const { events, stopTask } = new ClaudeAgent().run({ prompt: input, cwd: '/tmp' })
    const stream = events[Symbol.asyncIterator]()

    expect((await stream.next()).value).toMatchObject({ type: 'background_task_started' })
    expect((await stream.next()).value).toMatchObject({ type: 'task_complete' })
    expect(input.closed).toBe(false)

    // WHY: a stopped task does not wake the agent, so no continuation result
    // follows to close the stream. Held open, the query never exits and the
    // session stays 'background' with nothing running.
    await stopTask('task-1')
    expect((await stream.next()).value).toMatchObject({ type: 'background_task_settled' })
    expect(input.closed).toBe(true)
  })

  test('keeps the stream open when a task is stopped during a steered turn', async () => {
    scriptedMessages = [
      { type: 'system', subtype: 'task_started', task_id: 'task-1', tool_use_id: 'tool-1' },
      { type: 'result', subtype: 'success', result: 'done' },
      { type: 'assistant', message: { role: 'assistant', content: [] } },
      { type: 'system', subtype: 'task_notification', task_id: 'task-1', status: 'stopped' },
    ]
    const input = new TurnInputChannel(opening('Watch the CI run'), 'Watch the CI run')
    const { events, stopTask } = new ClaudeAgent().run({ prompt: input, cwd: '/tmp' })
    const stream = events[Symbol.asyncIterator]()
    expect((await stream.next()).value).toMatchObject({ type: 'background_task_started' })
    await stopTask('task-1')

    let event = await stream.next()
    while (!event.done && event.value.type !== 'background_task_settled') event = await stream.next()
    // The steered turn still owns the stream; its own result closes it.
    expect(event.value).toMatchObject({ type: 'background_task_settled' })
    expect(input.closed).toBe(false)
  })

  test('closes an idle query when Stop fails and no other task remains', async () => {
    scriptedMessages = [
      { type: 'system', subtype: 'task_started', task_id: 'task-1', tool_use_id: 'tool-1' },
      { type: 'result', subtype: 'success', result: 'done' },
    ]
    const input = new TurnInputChannel(opening('Watch the CI run'), 'Watch the CI run')
    const { events, stopTask } = new ClaudeAgent().run({ prompt: input, cwd: '/tmp' })
    const stream = events[Symbol.asyncIterator]()
    expect((await stream.next()).value).toMatchObject({ type: 'background_task_started' })
    expect((await stream.next()).value).toMatchObject({ type: 'task_complete' })

    stopTaskError = new Error('Task not found')
    try {
      await expect(stopTask('task-1')).rejects.toThrow('Task not found')
      expect(input.closed).toBe(true)
    } finally {
      stopTaskError = undefined
      await stream.return?.()
    }
  })

  test('closes the stream at the result when nothing is backgrounded', async () => {
    scriptedMessages = [{ type: 'result', subtype: 'success', result: 'done' }]
    const input = new TurnInputChannel(opening('Rename the symbol'), 'Rename the symbol')
    const { events } = new ClaudeAgent().run({ prompt: input, cwd: '/tmp' })
    const stream = events[Symbol.asyncIterator]()

    expect((await stream.next()).value).toMatchObject({ type: 'task_complete' })
    expect(input.closed).toBe(true)
  })

  test('a task-notification continuation ends as a turn of its own', async () => {
    scriptedMessages = [
      { type: 'system', subtype: 'init', session_id: 'session-1', model: 'claude-test', skills: [] },
      { type: 'system', subtype: 'task_started', task_id: 'task-1', tool_use_id: 'tool-1' },
      { type: 'result', subtype: 'success', is_error: false, result: 'Background agent started.' },
      { type: 'system', subtype: 'task_notification', task_id: 'task-1', status: 'completed' },
      { type: 'system', subtype: 'init', session_id: 'session-1', model: 'claude-test', skills: [] },
      {
        type: 'result',
        subtype: 'success',
        is_error: false,
        result: 'The background agent reported back.',
        origin: { kind: 'task-notification' },
      },
    ]
    const input = new TurnInputChannel(opening('Launch an explorer'), 'Launch an explorer')
    let completedTurns = 0
    const { events } = new ClaudeAgent().run({
      prompt: input,
      cwd: '/tmp',
      onTurnComplete: async () => {
        completedTurns++
        return null
      },
    })
    const normalized: NormalizedEvent[] = []
    for await (const event of events) normalized.push(event)

    expect(normalized.filter((event) => event.type === 'session_init')).toHaveLength(2)
    // The wake is a turn: it ends on its own result and records what it changed.
    expect(normalized.filter((event) => event.type === 'task_complete')).toHaveLength(2)
    expect(completedTurns).toBe(2)
  })

  // An abort that lands during tool execution reports `aborted_tools` rather than
  // `aborted_streaming`. Reading either as the turn's outcome closed the stream
  // under the SDK's restart and drove the session to idle while it kept working.
  for (const terminalReason of ['aborted_streaming', 'aborted_tools'] as const) {
    test(`carries the turn through an aborted request reported as ${terminalReason}`, async () => {
      scriptedMessages = [
        {
          type: 'result',
          subtype: 'error_during_execution',
          is_error: true,
          terminal_reason: terminalReason,
        },
        { type: 'result', subtype: 'success', result: 'done' },
      ]
      const input = new TurnInputChannel(opening('Refactor the parser'), 'Refactor the parser')
      const { events } = new ClaudeAgent().run({ prompt: input, cwd: '/tmp' })
      const stream = events[Symbol.asyncIterator]()

      // The abort yields nothing at all — no error bubble, no turn outcome — and
      // the restarted loop's own result is the first thing the UI hears about.
      expect((await stream.next()).value).toMatchObject({ type: 'task_complete', result: 'done' })
      expect(input.closed).toBe(true)
    })
  }
})
