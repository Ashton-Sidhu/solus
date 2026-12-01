import type { Activity, ActivityKind } from '@solus/contracts/activity'
import { describe, expect, test } from 'bun:test'
import type { Message } from '@solus/contracts/types'
import {
  buildTurns,
  groupMessages,
  hasVisibleTurnBody,
  isRelayTurn,
  itemKey,
  needsLiveRow,
  runIsLive,
  shouldAnimateTurnEntry,
  visibleTurnBody,
  withoutProviderRoundTrips,
} from '@solus/workspace-ui/components/conversation/lib/turns'

let clock = 1_000

/** A thread-dividing activity as the host sends it (plans/012 §5). */
function divider(kind: ActivityKind): Activity {
  return { ...kind, id: `a-${kind.kind}`, subject: { kind: 'session', id: 's' }, at: 1, by: { kind: 'system' } }
}

function msg(partial: Partial<Message> & Pick<Message, 'role'>): Message {
  clock += 1_000
  return {
    id: `m${clock}`,
    content: '',
    timestamp: clock,
    ...partial,
  }
}

function tool(name: string, input: string, completed = true): Message {
  const call = msg({ role: 'tool', toolName: name, toolInput: input })
  return completed
    ? { ...call, toolStatus: 'completed', toolCompletedAt: call.timestamp + 500 }
    : { ...call, toolStatus: 'running' }
}

function turnsFor(messages: Message[], running = false) {
  return buildTurns(groupMessages(messages), { running })
}

describe('turn collapse', () => {
  test('folds the narration and the tool calls away, leaving the answer on screen', () => {
    const [turn] = turnsFor([
      msg({ role: 'user', content: 'kill the unlayered rule' }),
      msg({ role: 'assistant', content: "I'll look at the stylesheet." }),
      tool('Read', '{"file_path":"index.css"}'),
      tool('Edit', '{"file_path":"index.css"}'),
      msg({ role: 'assistant', content: 'Removed the unlayered rule.' }),
    ])

    // The reader is left with the prompt, one row, and the outcome — everything
    // that says *how* the outcome was reached is behind the chevron.
    expect(turn.lead?.kind).toBe('user')
    expect(turn.body.map((item) => item.kind)).toEqual(['assistant', 'tool-group'])
    expect(turn.tail).toHaveLength(1)
    expect(turn.tail[0].kind === 'assistant' && turn.tail[0].message.content).toBe(
      'Removed the unlayered rule.',
    )
    expect(turn.tools).toHaveLength(2)
  })

  test('leaves prose on screen while the turn is still live', () => {
    const messages = [
      msg({ role: 'user', content: 'rewrite the call sites' }),
      msg({ role: 'assistant', content: 'Starting on the codemod.' }),
      tool('Edit', '{"file_path":"MenuRow.svelte"}', false),
    ]

    // A live turn folds nothing — `body` is what it renders, in order, and the
    // view hides it rather than unmounting it when the turn ends. Keeping the
    // live turn's items in `body` is what makes ending it cost one reflow
    // instead of a rebuild of every subtree that moved blocks.
    const [live] = turnsFor(messages, true)
    expect(live.body.map((item) => item.kind)).toEqual(['assistant', 'tool-group'])
    expect(live.tail).toHaveLength(0)

    const [settled] = turnsFor(messages)
    expect(settled.body.map((item) => item.kind)).toEqual(['assistant', 'tool-group'])
    expect(settled.tail).toHaveLength(0)
  })

  test('ending a turn moves only the answer between blocks', () => {
    const messages = [
      msg({ role: 'user', content: 'rewrite the call sites' }),
      msg({ role: 'assistant', content: 'Starting on the codemod.' }),
      tool('Edit', '{"file_path":"MenuRow.svelte"}'),
      msg({ role: 'assistant', content: 'All rewritten.' }),
    ]

    // Keys are what decide whether Svelte keeps a subtree or rebuilds it, so the
    // invariant is about keys: everything the fold hides was already in `body`
    // while the turn ran, and only the answer changes blocks when it ends.
    const live = turnsFor(messages, true)[0]
    const settled = turnsFor(messages)[0]
    const stayed = new Set(settled.body.map(itemKey))
    const moved = live.body.filter((item) => !stayed.has(itemKey(item)))
    expect(moved.map((item) => item.kind)).toEqual(['assistant'])
    expect(settled.tail.map(itemKey)).toEqual(moved.map(itemKey))
  })

  test('keeps an agent-change divider outside the preceding turn fold', () => {
    const turns = turnsFor([
      msg({ role: 'user', content: 'fix the bug' }),
      msg({ role: 'assistant', content: 'Fixed.' }),
      msg({ role: 'system', content: '', activity: divider({ kind: 'agent_switched', provider: 'claude-code' }) }),
    ])

    expect(turns).toHaveLength(2)
    expect(turns[1].lead?.kind).toBe('system')
    expect(
      turns[1].lead?.kind === 'system' && turns[1].lead.message.activity?.kind,
    ).toBe('agent_switched')
  })

  test('keeps task cards outside turn activity, including between work and the answer', () => {
    const task = msg({
      role: 'assistant',
      taskRef: { issueId: 'task-1', title: 'Track the fix', url: null },
    })
    const turns = turnsFor([
      msg({ role: 'user', content: 'Create a task' }),
      tool('create_task', '{"title":"Track the fix"}'),
      task,
      msg({ role: 'assistant', content: 'Task created.' }),
    ])

    // The card gets its own row and cannot be hidden by either activity fold.
    expect(turns.map((turn) => turn.lead?.kind ?? null)).toEqual(['user', 'task', null])
    expect(turns[0].body.map((item) => item.kind)).toEqual(['tool-group'])
    expect(turns[1].body).toHaveLength(0)
    expect(turns[1].tail).toHaveLength(0)
    expect(turns[2].tail.map((item) => item.kind)).toEqual(['assistant'])
    expect(turns.flatMap((turn) => [...turn.body, ...turn.tail])).not.toContainEqual({ kind: 'task', message: task })
  })

  test('the live row only appears when nothing else is reporting the run', () => {
    const prompt = msg({ role: 'user', content: 'rewrite the call sites' })

    // Nothing on screen yet — the row is the only thing that can say the session
    // is alive, so "Thinking" earns its place.
    expect(needsLiveRow(turnsFor([prompt], true)[0])).toBe(true)

    // A tool group at the tail carries the spinner on its own row, so a second
    // row here would be the stacked pair §16 forbids — and it stays suppressed
    // between calls, when the group has settled but the run has not.
    const settledTool = tool('Read', '{"file_path":"index.css"}')
    const runningTool = tool('Edit', '{"file_path":"index.css"}', false)
    expect(needsLiveRow(turnsFor([prompt, runningTool], true)[0])).toBe(false)
    expect(needsLiveRow(turnsFor([prompt, settledTool], true)[0])).toBe(false)

    // Completed prose does not carry live chrome, so the row reports that the
    // still-running session is writing its next prose run.
    expect(
      needsLiveRow(turnsFor([prompt, settledTool, msg({ role: 'assistant', content: 'Done.' })], true)[0]),
    ).toBe(true)
  })

  test('with tool calls hidden, the prose and cards stay and the live row reports the run', () => {
    const prompt = msg({ role: 'user', content: 'fix the build' })
    const narration = msg({ role: 'assistant', content: 'Looking at the config first.' })
    const runningTool = tool('Bash', '{"command":"bun test"}', false)
    const question = { ...tool('AskUserQuestion', '{}'), questionAnswer: { answers: {} } } as Message
    const [turn] = turnsFor([prompt, narration, runningTool, question, tool('Read', '{}')], true)

    // WHY: a reader who hides tool calls still reads every sentence the agent
    // writes and every card that asks them something.
    expect(visibleTurnBody(turn, false).map((item) => item.kind)).toEqual(['assistant', 'question'])
    expect(visibleTurnBody(turn, true)).toBe(turn.body)

    // No tool group is on screen to carry the spinner, so the live row must,
    // even while a hidden call is still running.
    expect(needsLiveRow(turn, true)).toBe(false)
    expect(needsLiveRow(turn, false)).toBe(true)
  })

  test('a running sub-agent keeps the live row once prose follows its card', () => {
    const prompt = msg({ role: 'user', content: 'study both codebases' })
    const agent = { ...tool('Agent', '{"description":"Study Solus diff panel"}', false), subMessages: [] }

    // The card at the tail reports its own agents, so a row under it would
    // report the run twice.
    expect(needsLiveRow(turnsFor([prompt, agent], true)[0])).toBe(false)

    // WHY: the parent keeps writing while the agent works. Once the card scrolls
    // away, a tail with no row makes the session look finished.
    const narration = msg({ role: 'assistant', content: 'One report is in.' })
    expect(needsLiveRow(turnsFor([prompt, agent, narration], true)[0])).toBe(true)
  })

  test('a backgrounded sub-agent card stays on screen until the agent reports', () => {
    const prompt = msg({ role: 'user', content: 'build the video player' })
    const running = { ...tool('Agent', '{"description":"Client video UI"}', false), subMessages: [] }
    const narration = msg({ role: 'assistant', content: 'The subagents are still running.' })

    // WHY: the turn ends while the agent works in the background. Its card is
    // what the session waits on, so folding it hides the only live progress.
    const [waiting] = turnsFor([prompt, running, narration])
    expect(waiting.visibleWhenCollapsed.map((item) => item.kind)).toEqual(['subagent-group'])

    // Once the agent reports, the card is a step like any other and folds away.
    const done = { ...running, toolStatus: 'completed' as const, toolCompletedAt: running.timestamp + 500 }
    const [settled] = turnsFor([prompt, done, narration])
    expect(settled.visibleWhenCollapsed).toHaveLength(0)
  })

  test('a turn that only answered has no row to collapse into', () => {
    const [turn] = turnsFor([
      msg({ role: 'user', content: 'what does tw.ts do?' }),
      msg({ role: 'assistant', content: 'It registers the merge config.' }),
    ])

    expect(turn.tools).toHaveLength(0)
    expect(turn.body).toHaveLength(0)
    expect(turn.tail).toHaveLength(1)
  })

  test('everything between two prose blocks is one activity row', () => {
    // WHY: the reader scans a turn as prose and the work between it. A thought
    // after the last tool call, or a thought-only message between two calls,
    // is part of that work — splitting it into its own row reads as a second,
    // separate step.
    const between = msg({ role: 'assistant', content: '', thoughts: ['Checking the return type'] })
    const answer = msg({ role: 'assistant', content: 'It failed to deliver.', thoughts: ['Checking withTx'] })
    const first = tool('Bash', '{"command":"bun test"}')
    const second = tool('Read', '{"file_path":"tx.ts"}')
    const items = groupMessages([msg({ role: 'user', content: 'why?' }), first, between, second, answer])

    expect(items.map((item) => item.kind)).toEqual(['user', 'tool-group', 'assistant'])
    const group = items[1]
    expect(group.kind === 'tool-group' && group.messages).toEqual([first, second])
    expect(group.kind === 'tool-group' && group.steps).toEqual([first, between, second, answer])
  })

  test('a card still closes the activity row', () => {
    // WHY: cards are outcomes the reader acts on, not steps. Folding a question
    // into the row would hide the decision the reader made.
    const items = groupMessages([
      tool('Read', '{"file_path":"a.ts"}'),
      msg({ role: 'assistant', content: '', thoughts: ['Need to ask'] }),
      tool('AskUserQuestion', '{}'),
      tool('Read', '{"file_path":"b.ts"}'),
    ])

    expect(items.map((item) => item.kind)).toEqual(['tool-group', 'question', 'tool-group'])
  })

  test('the thought before an answer folds with the work, leaving the answer', () => {
    // WHY: reasoning is context for the answer, not the answer. Like the tool
    // calls, it folds behind the turn's row once the turn ends, and opening
    // the row shows it in the order it happened.
    const answer = msg({ role: 'assistant', content: 'It registers the merge config.', thoughts: ['Reading tw.ts'] })
    const [turn] = turnsFor([msg({ role: 'user', content: 'what does tw.ts do?' }), answer])

    expect(turn.body.map((item) => item.kind)).toEqual(['thought'])
    expect(turn.tail.map((item) => item.kind)).toEqual(['assistant'])
    expect(hasVisibleTurnBody(turn)).toBe(true)
    expect(itemKey(turn.body[0])).not.toBe(itemKey(turn.tail[0]))
  })

  test('an empty provider placeholder does not create a disclosure target', () => {
    const [turn] = turnsFor([
      msg({ role: 'user', content: 'inspect it' }),
      msg({ role: 'system', content: 'Error: API Error: 529 Overloaded' }),
    ])
    turn.body.push({
      kind: 'assistant',
      message: msg({ role: 'assistant', content: '' }),
    })

    expect(hasVisibleTurnBody(turn)).toBe(false)
  })

  test('plans fold with the rest of a finished turn', () => {
    const messages = [
      msg({ role: 'user', content: 'draft the plan' }),
      tool('Read', '{"file_path":"a.ts"}'),
      msg({ role: 'plan', planId: 'plan-1' }),
      msg({ role: 'assistant', content: 'Plan is up.' }),
    ]

    // A plan still waiting on the user keeps the turn live, and a live turn
    // folds nothing — so a pending decision is never behind a chevron.
    const [live] = turnsFor(messages, true)
    expect(live.body.map((item) => item.kind)).toEqual(['tool-group', 'plan', 'assistant'])
    expect(live.tail).toHaveLength(0)

    // Once it is settled the card is history; the project sidebar keeps it.
    const [settled] = turnsFor(messages)
    expect(settled.body.map((item) => item.kind)).toEqual(['tool-group', 'plan'])
    expect(settled.tail.map((item) => item.kind)).toEqual(['assistant'])
  })

  test('keeps rendered artifacts and created resources visible after the turn ends', () => {
    const [turn] = turnsFor([
      msg({ role: 'user', content: 'set everything up' }),
      msg({
        role: 'assistant',
        artifact: {
          kind: 'html',
          html: '<html><body><svg aria-label="Review chart"></svg></body></html>',
        },
      }),
      msg({
        role: 'assistant',
        automationRef: {
          automationId: 'automation-1',
          name: 'Daily review',
          trigger: { type: 'manual' },
          enabled: true,
        },
      }),
      tool('Read', '{"file_path":"a.ts"}'),
      msg({
        role: 'assistant',
        agentConversationRef: {
          agentSessionId: 'session-1',
          provider: 'codex',
          title: 'Review worker',
          cwd: '/repo',
          origin: 'created',
          exchanges: [],
        },
      }),
      tool('Read', '{"file_path":"b.ts"}'),
      msg({
        role: 'assistant',
        workRef: {
          workId: 'work-1',
          title: 'Review notes',
          workType: 'doc',
        },
      }),
      msg({ role: 'assistant', content: 'Everything is ready.' }),
    ])

    // WHY: these rendered or actionable items are outcomes of the request. The
    // implementation steps may collapse, but the visualization and things the
    // user can open must not disappear behind the turn disclosure.
    expect(turn.visibleWhenCollapsed.map((item) => item.kind)).toEqual([
      'artifact',
      'automation',
      'agent-conversation-group',
      'document',
    ])
    expect(turn.tail.map((item) => item.kind)).toEqual(['assistant'])
  })

  test('excludes raw device tool images from the reply gallery', () => {
    const shot = (completed: boolean): Message => ({
      ...tool('mcp__solus__device_screenshot', '{}', completed),
      ...(completed ? { toolImages: [{ assetId: 'asset-1', mimeType: 'image/png', width: 390, height: 844 }] } : {}),
    })
    const [turn] = turnsFor([
      msg({ role: 'user', content: 'check the login screen on the simulator' }),
      tool('Bash', '{"command":"agent-device tap @e3"}'),
      shot(true),
      tool('Bash', '{"command":"agent-device type hello"}'),
      msg({ role: 'assistant', content: 'The login screen renders correctly.' }),
    ])

    // Raw tool images are work history, not reply output.
    expect(turn.visibleWhenCollapsed).toEqual([])
    expect(turn.images.flatMap((message) => message.toolImages ?? [])).toEqual([])
    expect(turn.body.map((item) => item.kind)).toEqual(['tool-group'])
    expect(turn.tail.map((item) => item.kind)).toEqual(['assistant'])

    // A capture still running has no picture yet: it is a step like any other.
    const [running] = turnsFor([msg({ role: 'user', content: 'look' }), shot(false)], true)
    expect(running.body.map((item) => item.kind)).toEqual(['tool-group'])
  })

  test('keeps a direct review guide visible after its request row', () => {
    const [turn] = turnsFor([
      msg({ role: 'user', content: '/review' }),
      msg({
        role: 'assistant',
        reviewGuideRef: {
          target: { kind: 'working-tree' },
          key: 'working-tree-main',
          agent: 'codex',
          model: 'gpt-5.6-sol',
          reasoningEffort: 'medium',
        },
      }),
      // Background authoring owns the result. This empty placeholder must not
      // take the card off screen.
      msg({ role: 'assistant', content: '' }),
    ])

    expect(turn.visibleWhenCollapsed.map((item) => item.kind)).toEqual(['review-guide'])
    expect(turn.tail.map((item) => item.kind)).toEqual(['assistant'])
  })

  test('a stopped turn still hands back the work it did before the stop', () => {
    const [turn] = turnsFor([
      msg({ role: 'user', content: 'plan the exchange protocol' }),
      tool('Grep', '{"pattern":"agentExchange"}'),
      msg({ role: 'assistant', content: 'Here is what I found.' }),
      msg({ role: 'system', content: '[Request interrupted by user]' }),
    ])

    // WHY: reviewing a plan stops the run that produced it. The stop is an event
    // that closed the turn, not a description of it, so the turn keeps the shape
    // every other finished turn has — a summary row over the work it discloses,
    // with the ending stated after. Collapsing the two loses the transcript.
    expect(turn.end?.kind).toBe('stopped')
    expect(turn.end?.cause).toBe('')
    expect(turn.body.map((item) => item.kind)).toEqual(['tool-group'])
    expect(turn.tail.map((item) => item.kind)).toEqual(['assistant'])
    expect(hasVisibleTurnBody(turn)).toBe(true)
  })

  test('keeps the plan on screen after the turn that produced it collapses', () => {
    const [turn] = turnsFor([
      msg({ role: 'user', content: 'plan the exchange protocol' }),
      tool('Grep', '{"pattern":"agentExchange"}'),
      msg({ role: 'plan', planId: 'agent-session-1__plan-tool-1' }),
      msg({ role: 'system', content: '[Request interrupted by user]' }),
    ])

    // WHY: the plan is the outcome the reader still has to accept or revise, not
    // a step taken on the way there. Folding it away with the tool calls leaves
    // the decision with nothing to decide about.
    expect(turn.visibleWhenCollapsed.map((item) => item.kind)).toEqual(['plan'])
  })

  test('keeps the worktree offer on screen after the turn collapses', () => {
    const offer = divider({ kind: 'worktree_offered', path: '/repo/.claude/worktrees/fix', branch: 'fix' })
    const [turn] = turnsFor([
      msg({ role: 'user', content: 'fix the flaky test' }),
      tool('EnterWorktree', '{"name":"fix"}'),
      msg({ role: 'system', activity: offer }),
      tool('Edit', '{"file_path":"a.ts"}'),
      msg({ role: 'assistant', content: 'Fixed.' }),
    ])

    // WHY: the card asks the reader to switch the session into the agent's
    // worktree, and its answer stays on it. Folded with the tool calls, the
    // question and its answer disappear once the turn ends.
    expect(turn.visibleWhenCollapsed.map((item) => item.kind === 'system' && item.message.activity?.kind)).toEqual(['worktree_offered'])
    expect(turn.tail.map((item) => item.kind)).toEqual(['assistant'])
  })

  test('a new-session divider opens its own turn instead of joining the previous fold', () => {
    const turns = turnsFor([
      msg({ role: 'user', content: 'plan the exchange protocol' }),
      tool('Grep', '{"pattern":"agentExchange"}'),
      msg({ role: 'system', activity: divider({ kind: 'plan_decided', planId: 'agent-session-1__plan-tool-1', decision: 'accepted', newSessionId: 's' }) }),
      msg({ role: 'user', content: 'Implement this plan: …' }),
    ])

    // WHY: accepting a plan restarts on a fresh agent session that carries none
    // of the planning context. That boundary is a statement about the thread, so
    // no turn fold may hide it — otherwise a deliberate reset is indistinguishable
    // from the conversation losing its memory.
    expect(turns).toHaveLength(3)
    expect(turns[1].lead?.kind === 'system' && turns[1].lead.message.activity)
      .toMatchObject({ kind: 'plan_decided', planId: 'agent-session-1__plan-tool-1' })
  })

  test('a turn\'s agent-conversation cards stack at the first dispatch despite interleaved tool rows', () => {
    const [turn] = turnsFor([
      msg({ role: 'user', content: 'brief all three' }),
      tool('mcp__solus__send_session', '{"session_id":"a"}'),
      msg({
        role: 'assistant',
        agentConversationRef: { agentSessionId: 'a', provider: 'codex', title: 'A', cwd: '/r', origin: 'prompted', exchanges: [] },
      }),
      tool('mcp__solus__send_session', '{"session_id":"b"}'),
      msg({
        role: 'assistant',
        agentConversationRef: { agentSessionId: 'b', provider: 'claude-code', title: 'B', cwd: '/r', origin: 'prompted', exchanges: [] },
      }),
      msg({ role: 'assistant', content: 'Briefed both.' }),
    ])

    // WHY: several agents dispatched by one decision are one stack, not two
    // cards separated by their own plumbing rows — the stack anchors where the
    // first dispatch happened and later dispatches join it in place.
    const agentConversationGroups = turn.body.filter((item) => item.kind === 'agent-conversation-group')
    expect(agentConversationGroups).toHaveLength(1)
    expect(
      agentConversationGroups[0].kind === 'agent-conversation-group'
        ? agentConversationGroups[0].messages.map((m) => m.agentConversationRef?.agentSessionId)
        : [],
    ).toEqual(['a', 'b'])
  })

  test('session calls fold into their cards; only a failed call keeps its row', () => {
    // WHY: each start_sessions call is shown by its cards. A row per call put
    // seven empty "Used tools" rows under seven cards. A call that failed made
    // no card, so its row is the only place the failure shows.
    const failed: Message = { ...tool('mcp__solus__start_sessions', '{"sessions":[{"prompt":"c"}]}'), toolStatus: 'error' }
    const items = groupMessages([
      msg({ role: 'user', content: 'start three' }),
      tool('Edit', '{"file_path":"/r/plan.md"}'),
      tool('mcp__solus__start_sessions', '{"sessions":[{"prompt":"a"}]}'),
      msg({
        role: 'assistant',
        agentConversationRef: { agentSessionId: 'a', provider: 'codex', title: 'A', cwd: '/r', origin: 'created', exchanges: [] },
      }),
      tool('start_sessions', '{"sessions":[{"prompt":"b"}]}'),
      msg({
        role: 'assistant',
        agentConversationRef: { agentSessionId: 'b', provider: 'claude-code', title: 'B', cwd: '/r', origin: 'created', exchanges: [] },
      }),
      failed,
      msg({ role: 'assistant', content: 'Started two.' }),
    ])

    expect(items.map((item) => item.kind)).toEqual(['user', 'tool-group', 'agent-conversation-group', 'tool-group', 'assistant'])
    const rows = items.filter((item) => item.kind === 'tool-group')
    expect(rows.map((item) => item.kind === 'tool-group' ? item.messages.map((m) => m.toolName) : [])).toEqual([
      ['Edit'],
      ['mcp__solus__start_sessions'],
    ])
  })

  test('start_sessions from another Solus server keeps its row', () => {
    // WHY: a session tool from another server, such as a claude.ai connector to
    // Solus, reaches the host with no calling session, so no card opens in this
    // thread. Folding its row hid the call completely.
    const items = groupMessages([
      msg({ role: 'user', content: 'start one' }),
      tool('mcp__claude_ai_Solus__start_sessions', '{"sessions":[{"prompt":"a"}]}'),
      msg({ role: 'assistant', content: 'Started one.' }),
    ])

    expect(items.map((item) => item.kind)).toEqual(['user', 'tool-group', 'assistant'])
    const row = items[1]
    expect(row?.kind === 'tool-group' ? row.messages.map((m) => m.toolName) : []).toEqual(['mcp__claude_ai_Solus__start_sessions'])
  })

  test("a Codex MCP call to this host's start_sessions still folds into its card", () => {
    // WHY: Codex names a Solus MCP call `solus.<tool>`. The exact name rule
    // must keep that spelling, or each Codex start shows a row and a card.
    const items = groupMessages([
      msg({ role: 'user', content: 'start one' }),
      tool('solus.start_sessions', '{"sessions":[{"prompt":"a"}]}'),
      msg({
        role: 'assistant',
        agentConversationRef: { agentSessionId: 'a', provider: 'codex', title: 'A', cwd: '/r', origin: 'created', exchanges: [] },
      }),
    ])

    expect(items.map((item) => item.kind)).toEqual(['user', 'agent-conversation-group'])
  })

  test('prose and other cards between dispatches do not split the agent-conversation stack', () => {
    // WHY: the agent reports on each session as it dispatches the next one. If
    // that commentary closed the stack, one turn's briefings would scatter into
    // separate cards down the conversation. Only a new prompt starts a new stack.
    const items = groupMessages([
      msg({ role: 'user', content: 'brief both' }),
      msg({
        role: 'assistant',
        agentConversationRef: { agentSessionId: 'a', provider: 'codex', title: 'A', cwd: '/r', origin: 'prompted', exchanges: [] },
      }),
      msg({ role: 'assistant', content: 'A is on it. Now B.' }),
      msg({ role: 'assistant', workRef: { workId: 'w1', title: 'Brief', workType: 'doc' } }),
      msg({
        role: 'assistant',
        agentConversationRef: { agentSessionId: 'b', provider: 'claude-code', title: 'B', cwd: '/r', origin: 'prompted', exchanges: [] },
      }),
      msg({ role: 'user', content: 'and C' }),
      msg({
        role: 'assistant',
        agentConversationRef: { agentSessionId: 'c', provider: 'codex', title: 'C', cwd: '/r', origin: 'prompted', exchanges: [] },
      }),
    ])

    expect(items.map((item) => item.kind)).toEqual([
      'user',
      'agent-conversation-group',
      'assistant',
      'document',
      'user',
      'agent-conversation-group',
    ])
    const stacks = items.filter((item) => item.kind === 'agent-conversation-group')
    expect(stacks.map((item) => (item.kind === 'agent-conversation-group' ? item.messages.length : 0))).toEqual([2, 1])
  })

  test('a turn that never answered is work all the way down', () => {
    const [turn] = turnsFor([
      msg({ role: 'user', content: 'go' }),
      tool('Read', '{"file_path":"a.ts"}'),
      msg({ role: 'system', content: '[Request interrupted by user]' }),
    ])

    expect(turn.body.map((item) => item.kind)).toEqual(['tool-group'])
    expect(turn.tail).toHaveLength(0)
  })

  test('steering into a running turn does not collapse it', () => {
    const messages = [
      msg({ role: 'user', content: 'rewrite the call sites' }),
      tool('Edit', '{"file_path":"MenuRow.svelte"}'),
      msg({ role: 'assistant', content: 'Half of them are done.' }),
      msg({ role: 'user', content: 'skip the test files', delivery: 'steer' }),
      tool('Edit', '{"file_path":"Panel.svelte"}', false),
    ]

    // A steer opens a turn without ending the one it interrupted — the run is
    // still going, so neither may fold out from under the reader.
    const running = turnsFor(messages, true)
    expect(running.map((turn) => turn.live)).toEqual([true, true])
    expect(running[0].tail).toHaveLength(0)

    // When that one run finally ends, both of its turns collapse together.
    const settled = turnsFor(messages)
    expect(settled.map((turn) => turn.live)).toEqual([false, false])
    expect(settled[0].tail.map((item) => item.kind)).toEqual(['assistant'])
  })

  test('a fresh prompt ends the turn before it even while the session runs on', () => {
    const messages = [
      msg({ role: 'user', content: 'first' }),
      tool('Read', '{"file_path":"a.ts"}'),
      msg({ role: 'assistant', content: 'done' }),
      msg({ role: 'user', content: 'second' }),
      tool('Read', '{"file_path":"b.ts"}', false),
    ]

    // Without the steer marker the earlier turn belongs to a finished run, so it
    // collapses as normal — only the run in flight stays open.
    const turns = turnsFor(messages, true)
    expect(turns.map((turn) => turn.live)).toEqual([false, true])
  })

  test('each user message opens its own turn', () => {
    const turns = turnsFor([
      msg({ role: 'user', content: 'first' }),
      tool('Read', '{"file_path":"a.ts"}'),
      msg({ role: 'assistant', content: 'done' }),
      msg({ role: 'user', content: 'second' }),
      tool('Read', '{"file_path":"b.ts"}'),
      msg({ role: 'assistant', content: 'done again' }),
    ])

    expect(turns).toHaveLength(2)
    expect(turns.map((turn) => turn.tools.length)).toEqual([1, 1])
  })
})

describe('a run that ended early', () => {
  test('a user stop exposes the terminal state used by the retry divider', () => {
    const [turn] = turnsFor([
      msg({ role: 'user', content: 'rewrite the call sites' }),
      tool('Edit', '{"file_path":"MenuRow.svelte"}'),
      msg({ role: 'assistant', content: 'Got through half of them.' }),
      msg({ role: 'system', content: '[Request interrupted by user]' }),
    ])

    expect(turn.end).toMatchObject({ kind: 'stopped', cause: '' })
    // WHY: the interrupt notice is consumed into the turn end so the renderer
    // can show one divider with Retry instead of a second, inert system row.
    expect(turn.tail.map((item) => item.kind)).toEqual(['assistant'])
  })

  test('a failure keeps its complete error for the always-visible diagnosis', () => {
    const [turn] = turnsFor([
      msg({ role: 'user', content: 'run the codemod' }),
      tool('Bash', '{"command":"bun codemod"}'),
      msg({
        role: 'system',
        content: 'Error: codemod exited 1\n\nEPIPE writing panels/MenuRow.svelte\n  at write.ts:42',
      }),
    ])

    expect(turn.end?.kind).toBe('failed')
    expect(turn.end?.cause).toBe('codemod exited 1')
    expect(turn.end?.detail).toBe(
      'codemod exited 1\n\nEPIPE writing panels/MenuRow.svelte\n  at write.ts:42',
    )
  })

  test('a one-line provider error is not lost when its row label is shortened', () => {
    const [turn] = turnsFor([
      msg({ role: 'user', content: 'inspect the conversation' }),
      tool('Bash', '{"command":"grep conversation"}'),
      msg({
        role: 'system',
        content:
          'Error: API Error: 500 Internal server error. This is a server-side issue, usually temporary.',
      }),
    ])

    expect(turn.end?.cause).toBe(
      'API Error: 500 Internal server error. This is a server-side i…',
    )
    expect(turn.end?.detail).toBe(
      'API Error: 500 Internal server error. This is a server-side issue, usually temporary.',
    )
  })

  test('an error landing after the answer does not drag the answer into the fold', () => {
    const [turn] = turnsFor([
      msg({ role: 'user', content: 'run the codemod' }),
      tool('Bash', '{"command":"bun codemod"}'),
      msg({ role: 'assistant', content: 'Half of them are rewritten.' }),
      msg({ role: 'system', content: 'Error: codemod exited 1' }),
    ])

    expect(turn.end?.kind).toBe('failed')
    expect(turn.body.map((item) => item.kind)).toEqual(['tool-group'])
    expect(turn.tail.map((item) => item.kind)).toEqual(['assistant'])
  })

  test('a retry does not expose an obsolete terminal notice as hidden work', () => {
    const [turn] = turnsFor([
      msg({ role: 'user', content: 'run the codemod' }),
      msg({ role: 'system', content: '[Request interrupted by user]' }),
      msg({ role: 'system', content: 'Error: request.tools is not iterable' }),
    ])

    // WHY: retry reuses the original user turn. Its disclosure is for work and
    // current error detail, not the superseded ending of a previous attempt.
    expect(turn.end).toMatchObject({
      kind: 'failed',
      cause: 'request.tools is not iterable',
    })
    expect(turn.body).toHaveLength(0)
  })

  test('a turn told not to answer says so instead of printing the placeholder', () => {
    const [turn] = turnsFor([
      msg({ role: 'user', content: 'Continue from where you left off.' }),
      msg({ role: 'assistant', content: 'No response requested.' }),
    ])

    // WHY: the provider delivers this as ordinary assistant text, so without
    // claiming it the transcript answers the reader with the placeholder as
    // prose. It is §1's transient state — the row states it, nothing prints it.
    expect(turn.end?.kind).toBe('no-reply')
    expect(turn.body).toHaveLength(0)
    expect(turn.tail).toHaveLength(0)
  })

  test('a no-reply turn is not read as a stop, so it never borrows those words', () => {
    const [turn] = turnsFor([
      msg({ role: 'user', content: 'ship it' }),
      msg({ role: 'assistant', content: '[No response requested]' }),
    ])

    // WHY: `cause` is what the divider prints after "Stopped". Nothing stopped
    // this run, so leaving a cause here would put the placeholder back on screen
    // in a sentence that misreports why the turn ended.
    expect(turn.end).toMatchObject({ kind: 'no-reply', cause: '', detail: '' })
  })

})

describe('a run parked on a card has not ended', () => {
  test('keeps the turn live while a question, permission or plan is unanswered', () => {
    // WHY: the pending tool call is the last thing in the turn, so nothing lands
    // in `tail`. Reading these statuses as "ended" folds the whole turn — the
    // reasoning the card asks the reader about vanishes behind a summary row and
    // only comes back once they answer, which is the one moment they need it.
    expect(runIsLive('awaiting_input')).toBe(true)
    expect(runIsLive('awaiting_plan')).toBe(true)
    expect(runIsLive('running')).toBe(true)
  })

  test('a settled run folds', () => {
    expect(runIsLive('completed')).toBe(false)
  })

  test('the pending tool call leaves nothing in the tail to save the narration', () => {
    // WHY: this is the shape the fix guards. If `running` were false here the
    // reader would be left with a summary row and the question card alone.
    const [turn] = turnsFor([
      msg({ role: 'user', content: 'snapshot or hold?' }),
      msg({ role: 'assistant', content: 'Two ways to go about this.' }),
      tool('AskUserQuestion', '{"questions":[]}', false),
    ], true)

    expect(turn.tail).toHaveLength(0)
    expect(turn.live).toBe(true)
  })
})

describe('shouldAnimateTurnEntry — history paints as one transcript', () => {
  test('does not animate completed turns mounted by transcript hydration', () => {
    const turns = turnsFor([
      msg({ role: 'user', content: 'Question' }),
      msg({ role: 'assistant', content: 'Answer' }),
    ], false)

    // WHY: animating a bulk-loaded turn lets its simpler assistant row paint
    // before the user bubble finishes mounting, so the transcript looks reordered.
    expect(shouldAnimateTurnEntry(turns[0], 0, turns.length)).toBe(false)
  })

  test('animates only recent turns while the run is live', () => {
    const turns = turnsFor([
      msg({ role: 'user', content: 'First' }),
      msg({ role: 'assistant', content: 'First answer' }),
      msg({ role: 'user', content: 'Second' }),
      msg({ role: 'assistant', content: 'Second answer' }),
      msg({ role: 'user', content: 'Third' }),
    ], true)

    expect(turns.map((turn, index) => shouldAnimateTurnEntry(turn, index, turns.length)))
      .toEqual([false, false, true])
  })
})

describe('document stack', () => {
  function work(id: string, title: string): Message {
    return msg({ role: 'assistant', workRef: { workId: id, title, workType: 'doc' } })
  }

  test('a rendered artifact keeps its frame even though it now names a work', () => {
    // WHY: an artifact is persisted as a work and carries a workRef so its
    // frame can open it in a pane. The frame is the point of an artifact —
    // folding it into a document stack would hide the render behind a title.
    const items = groupMessages([
      msg({ role: 'user', content: 'chart the latency' }),
      tool('render_artifact', '{"title":"Latency"}'),
      msg({
        role: 'assistant',
        artifact: { kind: 'html', html: '<html></html>' },
        workRef: { workId: 'w-art', title: 'Latency', workType: 'artifact' },
      }),
      work('w1', 'Notes'),
    ])

    expect(items.map((item) => item.kind)).toEqual(['user', 'tool-group', 'artifact-group', 'document'])
  })

  test('works written back to back are one stack, and the tool rows between them do not break it', () => {
    // WHY: `create_work` is a tool call followed by its work message, so the raw
    // transcript always interleaves tool rows. If those closed the stack, a
    // three-file write would render as three cards — the thing the stack exists
    // to replace.
    const items = groupMessages([
      msg({ role: 'user', content: 'write up the drift' }),
      tool('create_work', '{"title":"typography tokens"}'),
      work('w1', 'Typography tokens'),
      tool('create_work', '{"title":"migration plan"}'),
      work('w2', 'Migration plan'),
      tool('create_work', '{"title":"rollout checklist"}'),
      work('w3', 'Rollout checklist'),
    ])

    const documents = items.filter((item) => item.kind === 'document')
    expect(documents).toHaveLength(1)
    expect(documents[0].kind === 'document' && documents[0].messages.map((m) => m.workRef?.workId)).toEqual([
      'w1',
      'w2',
      'w3',
    ])
    // The stack sits where the FIRST write happened and grows in place — the
    // later tool rows land after it instead of pushing a second card.
    expect(items.map((item) => item.kind)).toEqual([
      'user',
      'tool-group',
      'document',
      'tool-group',
      'tool-group',
    ])
  })

  test('prose between two writes keeps one stack, and a new prompt starts another', () => {
    // WHY: like the sub-agent card, a turn's documents are one card. The agent's
    // sentence between two writes renders below the stack instead of cutting the
    // turn's documents into separate cards. A new prompt is a new request.
    const items = groupMessages([
      msg({ role: 'user', content: 'write them' }),
      work('w1', 'First'),
      msg({ role: 'assistant', content: 'Now the second one.' }),
      work('w2', 'Second'),
      msg({ role: 'user', content: 'one more' }),
      work('w3', 'Third'),
    ])

    expect(items.map((item) => item.kind)).toEqual(['user', 'document', 'assistant', 'user', 'document'])
    const documents = items.filter((item) => item.kind === 'document')
    expect(documents.map((item) => (item.kind === 'document' ? item.messages.length : 0))).toEqual([2, 1])
  })

  test('a stack stays visible when its turn folds, and each stack keys apart', () => {
    const [turn] = turnsFor([
      msg({ role: 'user', content: 'write them' }),
      work('w1', 'First'),
      work('w2', 'Second'),
      msg({ role: 'assistant', content: 'Both are written.' }),
    ])

    expect(turn.visibleWhenCollapsed.map((item) => item.kind)).toEqual(['document'])
    expect(itemKey(turn.visibleWhenCollapsed[0])).toBe(`ds-${turn.body[0].kind === 'document' ? turn.body[0].messages[0].id : ''}`)
  })
})

describe('subagent card', () => {
  function launch(description: string): Message {
    return {
      ...msg({ role: 'tool', toolName: 'Agent', toolInput: JSON.stringify({ description }) }),
      toolStatus: 'completed',
      subMessages: [],
      subagentType: 'claude',
    }
  }

  test('launches separated by a tool call and by prose are one card at the first launch', () => {
    // WHY: one turn's delegation is one decision. A Read or a sentence between
    // two launches used to cut the card in two, so the reader saw two fan-outs
    // for a single batch of agents. The steps between still render in order.
    const first = launch('audit the tokens')
    const second = launch('audit the call sites')
    const third = launch('audit the tests')
    const items = groupMessages([
      msg({ role: 'user', content: 'audit the drift' }),
      first,
      tool('Read', '{"file_path":"index.css"}'),
      second,
      msg({ role: 'assistant', content: 'One more agent for the tests.' }),
      third,
    ])

    expect(items.map((item) => item.kind)).toEqual(['user', 'subagent-group', 'tool-group', 'assistant'])
    const card = items[1]
    expect(card.kind === 'subagent-group' && card.messages).toEqual([first, second, third])
    // The card keeps the first launch's key, so its disclosure state survives
    // later launches joining it.
    expect(itemKey(card)).toBe(`sg-${first.id}`)
  })

  test('launches in different turns are separate cards', () => {
    const turns = turnsFor([
      msg({ role: 'user', content: 'audit the tokens' }),
      launch('audit the tokens'),
      msg({ role: 'assistant', content: 'Done.' }),
      msg({ role: 'user', content: 'now the tests' }),
      launch('audit the tests'),
      msg({ role: 'assistant', content: 'Done.' }),
    ])

    expect(turns).toHaveLength(2)
    for (const turn of turns) {
      const cards = turn.body.filter((item) => item.kind === 'subagent-group')
      expect(cards).toHaveLength(1)
      expect(cards[0].kind === 'subagent-group' && cards[0].messages).toHaveLength(1)
    }
  })
})

// plans/004-shared-host-collaboration.md D2: anyone may stop a shared turn, so the
// provider's "by user" names nobody. The divider names the person only from the
// turn's `stopped` activity (plans/012 §5), live and after a reload alike.
describe('who stopped a turn', () => {
  test('a stop with its activity carries that person; a stop with none carries nobody', () => {
    const bob = { id: { kind: 'account' as const, accountId: 'bob' }, displayName: 'Bob' }
    const notice = msg({ role: 'system', content: '[Request interrupted by user]' })
    const [named] = turnsFor([
      msg({ role: 'user', content: 'rewrite the call sites' }),
      notice,
      msg({ role: 'system', activity: { kind: 'stopped', id: 'a1', subject: { kind: 'session', id: 's' }, at: notice.timestamp, by: { kind: 'user', user: bob } } }),
    ])
    expect(named.end).toMatchObject({ kind: 'stopped', cause: '', by: bob })

    const [unnamed] = turnsFor([
      msg({ role: 'user', content: 'rewrite the call sites' }),
      msg({ role: 'system', content: '[Request interrupted by user]' }),
    ])
    expect(unnamed.end?.by).toBeUndefined()
  })

  // WHY: an agent's stop is not a person's. The divider must say an agent did it
  // and name its session, not read as a bare "Stopped" or name a person.
  test("an agent's stop carries the stopping session, not a person", () => {
    const notice = msg({ role: 'system', content: '[Request interrupted by user]' })
    const [turn] = turnsFor([
      msg({ role: 'user', content: 'rewrite the call sites' }),
      notice,
      msg({ role: 'system', activity: { kind: 'stopped', id: 'a1', subject: { kind: 'session', id: 's' }, at: notice.timestamp, by: { kind: 'agent', sessionId: 'lead', title: 'Lead review' } } }),
    ])
    expect(turn.end).toMatchObject({ kind: 'stopped', byAgent: { sessionId: 'lead', title: 'Lead review' } })
    expect(turn.end?.by).toBeUndefined()
  })
})

// WHY: an activity recorded after the answer (a teammate renamed the session)
// is news about the session. It must not push the answer behind the fold, and it
// must not hide the notice that ended the run.
describe('an activity after the answer', () => {
  const renamed = () =>
    msg({ role: 'system', activity: { kind: 'renamed', title: 'Hosts menu', id: 'a-rename', subject: { kind: 'session', id: 's' }, at: 1, by: { kind: 'system' } } })

  test('keeps the answer on screen', () => {
    const [turn] = turnsFor([
      msg({ role: 'user', content: 'fix the hosts menu' }),
      tool('Edit', '{"file_path":"host-list.svelte"}'),
      msg({ role: 'assistant', content: 'Fixed the menu and pushed it.' }),
      renamed(),
    ])

    expect(turn.body.map((item) => item.kind)).toEqual(['tool-group'])
    expect(turn.tail.map((item) => item.kind)).toEqual(['assistant', 'system'])
  })

  test('still lets the notice before it end the turn', () => {
    const [turn] = turnsFor([
      msg({ role: 'user', content: 'fix the hosts menu' }),
      tool('Edit', '{"file_path":"host-list.svelte"}'),
      msg({ role: 'system', content: '[Request interrupted by user]' }),
      renamed(),
    ])

    expect(turn.end?.kind).toBe('stopped')
    expect(turn.tail.map((item) => item.kind)).toEqual(['system'])
  })
})

// WHY: a slash command's answer ("Name a server: /mcp login <server>") is a
// notice Solus writes after the turn. It is news, like an activity: it must not
// push the agent's answer behind the fold, and it must not hide the turn's end.
describe('a Solus notice after the answer', () => {
  const notice = () => msg({ role: 'system', content: 'Name a server: /mcp login <server>' })

  test('keeps the answer on screen', () => {
    const [turn] = turnsFor([
      msg({ role: 'user', content: 'which token should I use?' }),
      tool('Read', '{"file_path":"server.ts"}'),
      msg({ role: 'assistant', content: 'A fine-grained personal access token.' }),
      notice(),
    ])

    expect(turn.body.map((item) => item.kind)).toEqual(['tool-group'])
    expect(turn.tail.map((item) => item.kind)).toEqual(['assistant', 'system'])
  })

  test('still lets the notice before it end the turn', () => {
    const [turn] = turnsFor([
      msg({ role: 'user', content: 'which token should I use?' }),
      tool('Read', '{"file_path":"server.ts"}'),
      msg({ role: 'system', content: '[Request interrupted by user]' }),
      notice(),
    ])

    expect(turn.end?.kind).toBe('stopped')
    expect(turn.tail.map((item) => item.kind)).toEqual(['system'])
  })
})

// WHY: an update line tells the person what a session did. One that arrives
// while the parent still works is news for the person, not a step of the
// parent's work, so it stays in view when that turn folds.
test('an update line that arrives in the middle of a turn stays in view when the turn folds', () => {
  const [turn] = turnsFor([
    msg({ role: 'user', content: 'ship offline mode' }),
    tool('Read', '{"file_path":"queue.ts"}'),
    msg({ role: 'system', content: '', updateLine: { sessionId: 's1', provider: 'codex', title: 'Mobile', text: 'finished the offline queue.' } }),
    tool('Read', '{"file_path":"sync.ts"}'),
    msg({ role: 'assistant', content: 'Mobile is done. API still works.' }),
  ])

  expect(turn.visibleWhenCollapsed.map((item) => item.kind === 'system' && item.message.updateLine?.title)).toEqual(['Mobile'])
  expect(turn.tail.map((item) => item.kind)).toEqual(['assistant'])
})

test('an update line that arrives after the answer stays below it and does not end the turn', () => {
  const [turn] = turnsFor([
    msg({ role: 'user', content: 'ship offline mode' }),
    tool('Read', '{"file_path":"queue.ts"}'),
    msg({ role: 'assistant', content: 'I started three sessions.' }),
    msg({ role: 'system', content: '', updateLine: { sessionId: 's1', provider: 'codex', title: 'Mobile', text: 'finished the offline queue.' } }),
  ])

  expect(turn.tail.map((item) => item.kind)).toEqual(['assistant', 'system'])
  expect(turn.end).toBeNull()
})

describe('withoutProviderRoundTrips', () => {
  // WHY: switching Claude → Codex → Claude before any message changes nothing,
  // so the reader must not see two dividers that cancel out.
  const switched = (fromProvider: 'claude-code' | 'codex', provider: 'claude-code' | 'codex') =>
    msg({ role: 'system', content: '', activity: divider({ kind: 'agent_switched', provider, fromProvider }) })

  test('hides a switch and the switch back when nothing happened between them', () => {
    const answer = msg({ role: 'assistant', content: 'Done.' })
    expect(withoutProviderRoundTrips([answer, switched('claude-code', 'codex'), switched('codex', 'claude-code')])).toEqual([answer])
  })

  test('keeps the last switch of an odd run', () => {
    const last = switched('claude-code', 'codex')
    expect(withoutProviderRoundTrips([switched('claude-code', 'codex'), switched('codex', 'claude-code'), last])).toEqual([last])
  })

  test('keeps both switches when a message came between them', () => {
    const messages = [switched('claude-code', 'codex'), msg({ role: 'user', content: 'hi' }), switched('codex', 'claude-code')]
    expect(withoutProviderRoundTrips(messages)).toBe(messages)
  })
})

// WHY: a child's update wakes the parent with no prompt from the person. The
// parent's message about it is one entry of the thread: its subject line leads
// the turn and the words follow at once, and each entry stays in view after
// its turn ends. Before, every reply joined the turn of the person's last
// prompt, and the fold hid all but the last one (docs/plans/meta-thread.md).
describe("the parent's message about a child", () => {
  test('leads its own turn, so each message stays in view when the turns end', () => {
    const relay = (sessionId: string) => msg({ role: 'system', relay: [{ sessionId, state: 'completed' }] })
    const turns = turnsFor([
      msg({ role: 'user', content: 'start four sessions' }),
      tool('Bash', '{"command":"ls"}'),
      msg({ role: 'assistant', content: 'I started four sessions.' }),
      relay('host'),
      tool('mcp__solus__read_session_exchange', '{}'),
      msg({ role: 'assistant', content: 'The host session is done.' }),
      relay('desktop'),
      msg({ role: 'assistant', content: 'The desktop session is done.' }),
    ])
    expect(turns.map((turn) => turn.lead?.kind === 'system' ? turn.lead.message.relay?.[0]?.sessionId : turn.lead?.kind)).toEqual(['user', 'host', 'desktop'])
    expect(turns.map((turn) => turn.tail.flatMap((item) => item.kind === 'assistant' ? [item.message.content] : [])))
      .toEqual([['I started four sessions.'], ['The host session is done.'], ['The desktop session is done.']])
    // The turn's work row goes after the words, never between them and the subject line.
    expect(turns.map(isRelayTurn)).toEqual([false, true, true])
  })
})
