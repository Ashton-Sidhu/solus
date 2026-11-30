import { afterEach, describe, expect, test } from 'bun:test'
import type { Message, Session, Tab, SettingsCtx } from '@solus/contracts/types'

import { needsRateLimitDecision } from '@solus/workspace-ui/components/conversation/lib/queued-prompts'
import { CodexTurnNormalizer } from '@solus/server/execution/agents/codex/codex-event-normalizer'
import { folderLocation } from '@solus/workspace-ui/contexts/workspace/run-location'

const previousState = (globalThis as unknown as { $state?: unknown }).$state

afterEach(() => {
  if (previousState === undefined) delete (globalThis as unknown as { $state?: unknown }).$state
  else (globalThis as unknown as { $state: unknown }).$state = previousState
})

async function createReducer(
  messages: Message[],
  isSessionVisible = true,
  refreshSessionBinding: (sessionId: string) => Promise<unknown> = async () => null,
  trackSessionStart: (taskId: string, sessionId: string) => void = () => {},
  linkSession: (...args: unknown[]) => Promise<unknown> = () => new Promise(() => {}),
) {
  ;(globalThis as unknown as { $state: unknown }).$state = <T>(value: T) => value
  const { SessionEventReducer } = await import('@solus/workspace-ui/contexts/workspace/session-event-reducer.svelte')
  const session = {
    id: 'session-1',
    status: 'running',
    messages,
    outboundPrompts: [],
    permissionQueue: [],
    questionQueue: [],
    run: { location: folderLocation({ serverId: 'local', path: '~' }) },
    task: { kind: 'none' },
  } as unknown as Session
  const tab = { id: 'tab-1', sessionId: 'session-1' } as Tab
  const settings: Pick<SettingsCtx, 'rateLimitBehavior'> = { rateLimitBehavior: 'ask' }
  const reducer = new SessionEventReducer({
    sessions: { byId: { 'session-1': session } },
    registry: {
      tabs: { 'tab-1': tab },
      sessionFor: (tabId: string) => tabId === 'tab-1' ? session : undefined,
      tabIdsBySession: new Map([['session-1', ['tab-1']]]),
    },
    settings,
    // `linkSession` is the durable write to the task's host; this test is about
    // what the renderer holds while that write is in flight, so it only has to
    // exist and not resolve.
    issuesStore: {
      refreshSessionBinding,
      get: (taskId: string) => ({
        trackSessionStart: (sessionId: string) => trackSessionStart(taskId, sessionId),
        linkSession: (...args: unknown[]) => linkSession(taskId, ...args),
      }),
    },
    workStreamTracker: { sweep: () => {}, beginWorkStream: () => {} },
    onTurnSettled: () => {},
    refreshTurnSnapshots: () => {},
    isSessionVisible: () => isSessionVisible,
    publishSessionViewed: () => {},
    closePlanModal: () => {},
    playNotificationIfHidden: () => {},
    log: () => {},
  } as any)
  return { reducer, session, settings }
}

describe('SessionEventReducer card stream boundaries', () => {
  test('keeps async questions after turn settlement and shows a blocking question first', async () => {
    const { reducer, session } = await createReducer([])
    const [asyncQuestion] = new CodexTurnNormalizer({ planMode: false }).push({
      method: 'item/completed', params: { threadId: 'provider-1', item: {
        type: 'agentMessage', id: 'async-1', delivery: 'async', text: 'Which package?',
        questions: [{ title: 'Which package?', options: [] }],
      } },
    })
    expect(asyncQuestion?.type).toBe('question_request')
    if (!asyncQuestion) throw new Error('Codex async question was not normalized')
    reducer.apply('session-1', asyncQuestion)
    reducer.apply('session-1', { type: 'question_request', questionId: 'blocking-1',
      questions: [{ id: 'branch', question: 'Which branch?', options: [], multiSelect: false }] })
    expect(session.questionQueue.map((question) => question.questionId)).toEqual(['blocking-1', 'codex-async:provider-1:async-1'])
    reducer.apply('session-1', { type: 'task_complete', result: '', costUsd: 0, durationMs: 1, numTurns: 1, usage: {}, sessionId: 'provider-1' })
    reducer.apply('session-1', { type: 'turn_settled', turnId: 'turn-1', outcome: 'completed', settledAt: Date.now() })
    expect(session.questionQueue.map((question) => question.questionId)).toEqual(['codex-async:provider-1:async-1'])
    reducer.apply('session-1', { type: 'status_change', status: 'idle' })
    expect(session.questionQueue.map((question) => question.questionId)).toEqual(['codex-async:provider-1:async-1'])
  })

  test('an accepted question becomes one visible receipt and clears pending input on each client', async () => {
    const { reducer, session } = await createReducer([])
    const questions = [{ id: 'scope', question: 'Which branch?', options: [], multiSelect: false }]
    reducer.apply('session-1', { type: 'question_request', questionId: 'q1', questions })
    expect(session.questionQueue).toHaveLength(1)
    const event = { type: 'question_answered' as const, answer: { questionId: 'q1', questions, answers: { scope: 'main' } }, timestamp: 10 }
    reducer.apply('session-1', event)
    reducer.apply('session-1', event)
    expect(session.questionQueue).toHaveLength(0)
    expect(session.messages.filter((message) => message.questionAnswer)).toHaveLength(1)
    expect(session.messages[0].questionAnswer?.answers).toEqual({ scope: 'main' })
  })

  test('async reply delivery and event replay leave only one Q&A row', async () => {
    const { reducer, session } = await createReducer([])
    const questionId = 'codex-async:provider-1:ask'
    const answer = { questionId, questions: [{ id: '0', question: 'Which branch?', options: [], multiSelect: false }], answers: { '0': 'main' } }
    const delivery = { type: 'user_message' as const, text: 'Which branch?\nmain', via: 'question-answer' as const }
    reducer.apply('session-1', delivery)
    reducer.apply('session-1', { type: 'question_answered', answer, timestamp: 10 })
    reducer.apply('session-1', delivery)
    expect(session.messages).toHaveLength(1)
    expect(session.messages[0].questionAnswer).toEqual(answer)
  })

  test('keeps provisional task ownership until the durable session link hydrates', async () => {
    let tracked: [string, string] | null = null
    let finishHydration!: (value: object) => void
    const hydration = new Promise<object>((resolve) => {
      finishHydration = resolve
    })
    const { reducer, session } = await createReducer(
      [],
      true,
      () => hydration,
      (taskId, sessionId) => { tracked = [taskId, sessionId] },
    )
    session.task = { kind: 'existing', issueId: 'new-task-1' }
    session.currentTurnStart = 'fresh'
    session.run.location = folderLocation({ serverId: 'remote-host', path: '~' }, { project: { serverId: 'task-host', path: '~' } })

    reducer.apply('session-1', {
      type: 'session_init',
      sessionId: 'agent-session-1',
      model: 'gpt-test',
      skills: [],
    })

    // WHY: clearing this before hydration resolves gives the sidebar one frame
    // where the new task is rendered as an unrelated loose session.
    expect(tracked).toEqual(['new-task-1', 'session-1'])
    expect(session.task).toEqual({ kind: 'existing', issueId: 'new-task-1' })

    finishHydration({ id: 'new-task-1' })
    await hydration
    await Promise.resolve()
    // WHY: the durable link is authoritative once it exists, so the mounted
    // session keeps its durable task identity.
    expect(session.task).toEqual({ kind: 'existing', issueId: 'new-task-1' })
  })

  test('links a fresh dispatched session without task-owned branch metadata', async () => {
    let linked: unknown[] | null = null
    const { reducer, session } = await createReducer(
      [],
      true,
      async () => null,
      () => {},
      async (...args) => { linked = args },
    )
    session.task = { kind: 'existing', issueId: 'task-1' }
    session.currentTurnStart = 'fresh'
    session.run.provider = 'claude-code'
    session.run.location = folderLocation(
      { serverId: 'remote-host', path: '/home/sidhu/solus' },
      {
        git: {
          branch: 'solus/remote-worktree',
          targetBranch: 'main',
          repoRoot: '/home/sidhu/solus',
          worktreePath: '/home/sidhu/solus/.git/solus/worktrees/remote-worktree',
        },
        project: { serverId: 'task-host', path: '/Users/sidhu/solus' },
      },
    )

    reducer.apply('session-1', {
      type: 'session_init',
      sessionId: 'agent-session-1',
      model: 'claude-test',
      skills: [],
    })
    await Promise.resolve()

    // WHY: the relationship records only the remote execution host. Branch
    // metadata has its own session write and must not travel through this API.
    expect(linked).toEqual([
      'task-1',
      'session-1',
      {
        serverId: 'remote-host',
        provider: 'claude-code',
        projectRoot: '/Users/sidhu/solus',
      },
      'task-host',
    ])
  })

  test('does not rewrite a task binding when a session resumes', async () => {
    let links = 0
    const { reducer, session } = await createReducer(
      [],
      true,
      async () => null,
      () => {},
      async () => { links++ },
    )
    session.task = { kind: 'existing', issueId: 'task-1' }
    session.currentTurnStart = 'follow_up'
    session.run.location = folderLocation({ serverId: 'remote-host', path: '~' }, { project: { serverId: 'task-host', path: '~' } })

    reducer.apply('session-1', {
      type: 'session_init',
      sessionId: 'agent-session-1',
      model: 'claude-test',
      skills: [],
    })
    await Promise.resolve()

    expect(links).toBe(0)
  })

  test('advances the visible startup lifecycle from connection to thinking', async () => {
    const { reducer, session } = await createReducer([])
    session.currentActivity = 'Starting session...'
    session.currentTurnStart = 'fresh'

    reducer.apply('session-1', {
      type: 'session_init',
      sessionId: 'agent-session-1',
      model: 'gpt-test',
      skills: [],
    })
    expect(session.currentActivity).toBe('Connecting...')

    reducer.apply('session-1', { type: 'thinking', state: 'start' })
    expect(session.currentActivity).toBe('Thinking...')
  })

  test('a late final thought updates its original row before the tool', async () => {
    const { reducer, session } = await createReducer([])
    reducer.apply('session-1', { type: 'thinking', state: 'update', thoughtId: 'one', text: 'Reading' })
    expect(session.messages[0]?.thoughts).toEqual(['Reading'])
    reducer.apply('session-1', { type: 'tool_call', toolName: 'Read', toolId: 'read', index: 0 })
    reducer.apply('session-1', { type: 'thinking', state: 'stop', thoughtId: 'one', text: 'Reading the config' })
    expect(session.messages.map(row => row.thoughts?.[0] ?? row.toolName)).toEqual(['Reading the config', 'Read'])
  })

  test('hands the thoughts to the next tool call, once', async () => {
    // WHY: the tool group opens the thoughts that led to the call. A thought
    // with no readable text adds nothing, and thoughts must not leak onto a
    // later call.
    const { reducer, session } = await createReducer([])
    const think = (text?: string) => {
      reducer.apply('session-1', { type: 'thinking', state: 'start' })
      reducer.apply('session-1', { type: 'thinking', state: 'stop', ...(text ? { text } : {}) })
    }
    think('An early idea')
    think('**Reading the stylesheet**\n\nThe rule is unlayered.')
    think()
    reducer.apply('session-1', { type: 'tool_call', toolName: 'Read', toolId: 'read', index: 0 })
    reducer.apply('session-1', { type: 'tool_call', toolName: 'Edit', toolId: 'edit', index: 1 })

    expect(session.messages.map((message) => message.thoughts)).toEqual([
      ['An early idea', '**Reading the stylesheet**\n\nThe rule is unlayered.'],
      undefined,
    ])
  })

  test('starts a new prose block after a thought, carrying it', async () => {
    // WHY: a thought between two prose blocks renders where it happened, and
    // the reloaded transcript splits the prose the same way. Text with no
    // thought before it keeps appending to the open block.
    const { reducer, session } = await createReducer([])
    reducer.apply('session-1', { type: 'text_chunk', text: 'Looking.' })
    reducer.apply('session-1', { type: 'text_chunk', text: ' Still looking.' })
    reducer.apply('session-1', { type: 'thinking', state: 'start' })
    reducer.apply('session-1', { type: 'thinking', state: 'stop', text: 'The rule is unlayered.' })
    reducer.apply('session-1', { type: 'text_chunk', text: 'Found it.' })

    expect(session.messages.map((message) => [message.content, message.thoughts])).toEqual([
      ['Looking. Still looking.', undefined],
      ['Found it.', ['The rule is unlayered.']],
    ])
  })

  test('adds an interrupt divider immediately and deduplicates the provider confirmation', async () => {
    const { reducer, session } = await createReducer([
      {
        id: 'user-1',
        role: 'user',
        content: 'Do the work',
        timestamp: 1,
      },
    ])
    session.statusCard = {
      id: 'setup-1',
      title: 'Preparing worktree…',
      status: 'active',
      steps: [{ id: 'worktree', label: 'Creating worktree', status: 'active' }],
    }

    reducer.interruptSession('session-1')

    expect(session.status).toBe('interrupted')
    // WHY: a setup card describes work that is currently happening. Once the
    // user interrupts it, leaving the card visible falsely says setup continues.
    expect(session.statusCard).toBeNull()
    expect(session.messages.at(-1)).toMatchObject({
      role: 'system',
      content: '[Request interrupted by user]',
    })

    reducer.apply('session-1', {
      type: 'user_message',
      text: '[Request interrupted by user]',
    })

    expect(session.messages).toHaveLength(2)
  })

  test('stores provider-only interrupt notices as system dividers', async () => {
    const { reducer, session } = await createReducer([])

    reducer.apply('session-1', {
      type: 'user_message',
      text: '[Request cancelled by user]',
    })

    expect(session.messages.at(-1)).toMatchObject({
      role: 'system',
      content: '[Request cancelled by user]',
    })
  })

  test('marks server-confirmed steering messages as live-turn input', async () => {
    const { reducer, session } = await createReducer([])

    reducer.apply('session-1', {
      type: 'user_message',
      text: 'Use the smaller implementation',
      delivery: 'steer',
    })

    expect(session.currentTurnStart).toBe('steer')
    expect(session.currentActivity).toBe('Steering...')
    expect(session.messages.at(-1)).toMatchObject({
      role: 'user',
      content: 'Use the smaller implementation',
      delivery: 'steer',
    })
  })

  test('starts elapsed timing before a provider-originated prompt is echoed', async () => {
    const { reducer, session } = await createReducer([])
    session.currentTurnStartedAt = null
    const before = Date.now()

    reducer.apply('session-1', { type: 'status_change', status: 'connecting' })

    // WHY: status commonly arrives before user_message for remote and watched
    // sessions. The sidebar must show its timer from the first running state.
    expect(session.currentTurnStartedAt).toBeGreaterThanOrEqual(before)
    const startedAt = session.currentTurnStartedAt

    reducer.apply('session-1', {
      type: 'user_message',
      text: 'Do the remote work',
    })
    expect(session.currentTurnStartedAt).toBe(startedAt)

    reducer.apply('session-1', { type: 'status_change', status: 'completed' })
    expect(session.currentTurnStartedAt).toBe(startedAt)
    reducer.apply('session-1', {
      type: 'turn_settled',
      turnId: 'turn-1',
      outcome: 'completed',
      settledAt: Date.now(),
    })
    expect(session.currentTurnStartedAt).toBeNull()
  })

  test('reconciles identical outbound prompts by client id and preserves presentation data', async () => {
    const { reducer, session } = await createReducer([])
    session.outboundPrompts.push(
      {
        clientPromptId: 'prompt-a',
        text: 'Same text',
        state: 'steering',
        enqueuedAt: 1,
        attachments: [{ name: 'design.png', dataUrl: 'data:image/png;base64,QQ==', type: 'image' }],
      },
      {
        clientPromptId: 'prompt-b',
        text: 'Same text',
        state: 'steering',
        enqueuedAt: 2,
      },
    )

    reducer.apply('session-1', {
      type: 'prompt_queued',
      clientPromptId: 'prompt-b',
      queueId: 'queue-b',
      text: 'Same text',
      enqueuedAt: 3,
    })

    expect(session.outboundPrompts[0]).toMatchObject({ clientPromptId: 'prompt-a', state: 'steering' })
    expect(session.outboundPrompts[1]).toMatchObject({
      clientPromptId: 'prompt-b',
      queueId: 'queue-b',
      state: 'queued',
    })

    reducer.apply('session-1', {
      type: 'user_message',
      clientPromptId: 'prompt-a',
      text: 'Same text',
      delivery: 'steer',
    })

    expect(session.outboundPrompts).toHaveLength(1)
    expect(session.outboundPrompts[0].clientPromptId).toBe('prompt-b')
    expect(session.messages.at(-1)).toMatchObject({
      id: 'prompt-a',
      delivery: 'steer',
      attachments: [{ name: 'design.png' }],
    })
  })

  test('renders assistant text after an agent-conversation card as a separate message', async () => {
    // WHY: an agent-conversation card is a structured block, not prose — streamed text after
    // it must open its own assistant message instead of gluing onto the card.
    const agentConversationCard: Message = {
      id: 'agent-conversation-card',
      role: 'assistant',
      content: '',
      agentConversationRef: {
        agentSessionId: 'spawned-session',
        provider: 'codex',
        title: 'Investigate the issue',
        cwd: '/project',
        origin: 'created',
        exchanges: [{
          messageId: 'x1',
          index: 1,
          prompt: 'Investigate the issue',
          dispatchedAt: 0,
          status: 'dispatched',
        }],
      },
      timestamp: 0,
    }
    const { reducer, session } = await createReducer([agentConversationCard])

    reducer.apply('session-1', { type: 'text_chunk', text: 'I started a separate investigation.' })

    expect(session.messages).toHaveLength(2)
    expect(session.messages[0]).toBe(agentConversationCard)
    expect(agentConversationCard.content).toBe('')
    expect(session.messages[1]).toMatchObject({
      role: 'assistant',
      content: 'I started a separate investigation.',
    })
  })

  test('one agent-conversation card per agent per turn: dispatches append, settles land by exchange', async () => {
    const { reducer, session } = await createReducer([])

    // WHY: three exchanges with one agent must produce ONE block, not three
    // disjoint cards — that is the core agent-conversation contract.
    reducer.apply('session-1', {
      type: 'agent_conversation_update',
      update: {
        phase: 'dispatched', agentSessionId: 'agent-1', messageId: 'x1', origin: 'prompted',
        prompt: 'First question', provider: 'codex', title: 'Peer', cwd: '/p', dispatchedAt: 1,
      },
    })
    reducer.apply('session-1', {
      type: 'agent_conversation_update',
      update: {
        phase: 'dispatched', agentSessionId: 'agent-1', messageId: 'x2', origin: 'prompted',
        prompt: 'Second question', provider: 'codex', title: 'Peer', cwd: '/p', dispatchedAt: 2,
      },
    })
    const agentConversationMessages = session.messages.filter((m) => m.agentConversationRef)
    expect(agentConversationMessages).toHaveLength(1)
    expect(agentConversationMessages[0].agentConversationRef?.exchanges.map((x) => x.index)).toEqual([1, 2])

    // A genuine user turn cuts the boundary; the next dispatch opens a new card…
    reducer.apply('session-1', { type: 'user_message', text: 'carry on' })
    reducer.apply('session-1', {
      type: 'agent_conversation_update',
      update: {
        phase: 'dispatched', agentSessionId: 'agent-1', messageId: 'x3', origin: 'prompted',
        prompt: 'Third question', provider: 'codex', title: 'Peer', cwd: '/p', dispatchedAt: 3,
      },
    })
    expect(session.messages.filter((m) => m.agentConversationRef)).toHaveLength(2)

    // …while a settle for an old exchange still lands in the OLD turn's card.
    reducer.apply('session-1', {
      type: 'agent_conversation_update',
      update: {
        phase: 'settled', agentSessionId: 'agent-1', messageId: 'x1', status: 'completed',
        replyText: 'First answer', settledAt: 4,
      },
    })
    const first = session.messages.filter((m) => m.agentConversationRef)[0]
    expect(first.agentConversationRef?.exchanges[0]).toMatchObject({ status: 'done', reply: 'First answer' })
  })

  test('suppresses session-report prompts from the transcript entirely', async () => {
    const { reducer, session } = await createReducer([])

    // WHY: the report is turn input for the MODEL; rendering it as a user
    // bubble is the exact failure the agent-conversation card removes.
    reducer.apply('session-1', {
      type: 'user_message',
      text: '[session report] Session abc finished (status: completed). Final reply:\nhello',
      via: 'session-report',
      agentSessionId: 'abc',
      agentMessageId: 'x1',
    })
    expect(session.messages).toHaveLength(0)

    reducer.apply('session-1', {
      type: 'prompt_queued',
      text: '[session report] …',
      queueId: 'q1',
      enqueuedAt: 1,
      via: 'session-report',
    })
    expect(session.outboundPrompts).toHaveLength(0)
  })

  test('a delivered report leads the reply with one row, never a bubble, and a replay adds no second row', async () => {
    const { reducer, session } = await createReducer([])
    const { formatParentPrompt } = await import('@solus/contracts/session-exchange')
    // WHY: the parent's reply to a report is its own words; the row above it
    // names the session the news is from (docs/plans/meta-thread.md).
    const text = formatParentPrompt([{ type: 'report', report: { messageId: 'm1', sessionId: 'child-1', provider: 'codex', status: 'failed', outputs: [], reply: 'two tests fail' } }])
    const delivered = { type: 'user_message' as const, text, via: 'session-report' as const, clientPromptId: 'report-1' }
    reducer.apply('session-1', delivered)
    reducer.apply('session-1', delivered)
    expect(session.messages).toHaveLength(1)
    expect(session.messages[0]).toMatchObject({ id: 'report-1', role: 'system', relay: [{ sessionId: 'child-1', messageId: 'm1', provider: 'codex', state: 'failed' }] })
  })

  test('a held prompt keeps the author the host stamped, so the queue names who is waiting', async () => {
    const { reducer, session } = await createReducer([])
    const author = { id: { kind: 'account' as const, accountId: 'cara' }, displayName: 'Cara' }

    // docs/plans/multiplayer-presence.md §5: another person's held prompt is
    // labelled like their sent one; a client that never saw the author would
    // render a queue of anonymous bubbles.
    reducer.apply('session-1', { type: 'prompt_queued', text: 'then deploy', queueId: 'q1', enqueuedAt: 1, author })
    expect(session.outboundPrompts[0]?.author).toEqual(author)

    // The sender's own optimistic bubble learns its author when the host confirms the queue slot.
    session.outboundPrompts.push({ clientPromptId: 'p2', text: 'and test', state: 'queueing', enqueuedAt: 2 })
    reducer.apply('session-1', { type: 'prompt_queued', text: 'and test', queueId: 'q2', clientPromptId: 'p2', enqueuedAt: 2, author })
    expect(session.outboundPrompts[1]).toMatchObject({ queueId: 'q2', state: 'queued', author })
  })

  test('commits a completed prose run directly for a hidden tab', async () => {
    const { reducer, session } = await createReducer([], false)

    reducer.apply('session-1', { type: 'text_pending' })
    expect(session.isStreamingText).toBe(true)
    expect(session.messages).toHaveLength(0)

    reducer.apply('session-1', { type: 'text_chunk', text: 'first second' })
    expect(session.messages.at(-1)?.content).toBe('first second')
    expect(session.isStreamingText).toBe(false)
  })

  test('separates consecutive logical assistant messages with a Markdown paragraph', async () => {
    const { reducer, session } = await createReducer([{
      id: 'user-1',
      role: 'user',
      content: 'Run the debate.',
      timestamp: 1,
    }])

    reducer.apply('session-1', { type: 'text_chunk', text: 'The openings are in.' })
    reducer.apply('session-1', { type: 'assistant_message', text: 'The openings are in.' })
    reducer.apply('session-1', { type: 'text_chunk', text: 'Starting the rebuttal round.' })
    reducer.apply('session-1', { type: 'assistant_message', text: 'Starting the rebuttal round.' })

    // WHY: providers can emit multiple prose messages in one turn. They share
    // one assistant surface, but each is a distinct thought and must not render
    // as "in.Starting" (a single newline is only whitespace in Markdown).
    expect(session.messages).toHaveLength(2)
    expect(session.messages[1].content).toBe(
      'The openings are in.\n\nStarting the rebuttal round.',
    )
  })

  test('does not separate chunks committed by unrelated stream events', async () => {
    const { reducer, session } = await createReducer([])

    reducer.apply('session-1', { type: 'text_chunk', text: 'One continuous' })
    reducer.apply('session-1', { type: 'usage', run: { inputTokens: 1, outputTokens: 1 } })
    reducer.apply('session-1', { type: 'text_chunk', text: ' thought.' })
    // WHY: usage and status events can interrupt transport chunks inside one
    // logical message. Only assistant_message is a prose boundary.
    expect(session.messages).toHaveLength(1)
    expect(session.messages[0].content).toBe('One continuous thought.')
  })

  test('keeps goal notifications after an interrupted turn', async () => {
    const { reducer, session } = await createReducer([])
    session.status = 'interrupted'
    session.agentSessionId = 'thread-1'

    // WHY: pausing or updating a persistent goal is independent of the last
    // turn's terminal state; dropping the notification leaves the panel stale.
    reducer.apply('session-1', {
      type: 'goal_updated',
      goal: {
        threadId: 'thread-1',
        objective: 'Finish the feature',
        status: 'paused',
      },
    })
    expect(session.goal).toMatchObject({ status: 'paused' })

    reducer.apply('session-1', { type: 'goal_cleared', threadId: 'thread-1' })
    expect(session.goal).toBeNull()
  })

  test('a failed run clears a setup card that did not fail, and keeps one that did', async () => {
    const setupCard = (status: 'active' | 'error') => ({
      id: 'remote-dispatch-tab-1', title: 'Starting on omarchy', icon: 'server' as const, status, steps: [],
    })
    const { reducer, session } = await createReducer([])
    session.statusCard = setupCard('active')

    reducer.apply('session-1', { type: 'error', message: 'Checkout is no longer available', isError: true })

    // WHY: the run is over, so no setup is going on. A card left at its last
    // step spins for good above every later turn.
    expect(session.statusCard).toBeNull()

    session.statusCard = setupCard('error')
    reducer.handleError('session-1', { message: 'Checkout is no longer available', stderrTail: [], exitCode: null, elapsedMs: 0, toolCallCount: 0 })

    // WHY: a failed setup card holds the recovery actions (Retry setup, Work locally).
    expect(session.statusCard?.status).toBe('error')
  })
})


describe('host rate-limit state across client preferences', () => {
  for (const preference of ['ask', 'queue', 'stop', 'continue'] as const) {
    test(`a ${preference} client shows a held run until the host queues it`, async () => {
      const { reducer, session, settings } = await createReducer([])
      settings.rateLimitBehavior = preference
      // The status and dispatch rejection can arrive before the limit details.
      session.status = 'rate_limited'
      reducer.handleError(session.id, {
        message: 'Session limit reached', stderrTail: [], exitCode: null,
        elapsedMs: 0, toolCallCount: 0,
      })
      expect(session.status).toBe('rate_limited')
      reducer.apply(session.id, {
        type: 'rate_limit', status: 'limited', resetsAt: null, rateLimitType: 'Claude',
        info: { resetsAt: null, rateLimitType: 'Claude', prompt: 'Wait', queuedPrompt: 'Queued' },
      })
      expect(needsRateLimitDecision(session)).toBe(true)
      expect(session.terminalFailure).toBeUndefined()
      reducer.apply(session.id, {
        type: 'prompt_queued', queueId: 'retry', text: 'Continue', enqueuedAt: 1,
        reason: 'rate_limit',
      })
      expect(session.outboundPrompts).toHaveLength(1)
      expect(needsRateLimitDecision(session)).toBe(false)
      reducer.apply(session.id, { type: 'rate_limit_resolved', action: 'stop' })
      expect(needsRateLimitDecision(session)).toBe(false)
    })
  }
})

describe('browser recordings in the transcript', () => {
  test('a recording the agent stopped becomes its own message at that moment', async () => {
    const { reducer, session } = await createReducer([])
    const recording = {
      browserPageId: 'page-1', assetId: `${'c'.repeat(64)}.mp4`, hostPath: '/host/recording.mp4',
      url: 'http://localhost:5173/', title: 'Home', viewport: 'Desktop — 1280×800',
      durationMs: 12_000, sizeBytes: 900_000, capturedAt: 5,
    }
    reducer.apply('session-1', { type: 'browser_recording_captured', recording })

    // WHY: the user must see the recording whatever the agent writes next, so
    // it is a message of its own and not folded into later prose.
    expect(session.messages).toHaveLength(1)
    expect(session.messages[0]).toMatchObject({ role: 'assistant', content: '', browserRecording: recording })
  })
})
