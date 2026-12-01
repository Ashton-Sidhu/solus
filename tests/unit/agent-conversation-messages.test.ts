import type { SessionExecution, SessionExecutionPhase, SessionTurnOutcome } from '@solus/contracts/session-execution'
import { describe, expect, test } from 'bun:test'
import type { AgentConversationRef, AgentExchange, ExchangeProgress, Message, Session, SessionMeta } from '@solus/contracts/types'
import { formatParentPrompt, formatSessionNotice, type ExchangeRequest } from '@solus/contracts/session-exchange'
import type { AgentActivity } from '@solus/contracts/agent-activity'
import { agentGroupElapsedMs, agentMarkShowsElapsed } from '@solus/workspace-ui/components/conversation/lib/agent-link'
import {
  agentConversationCardState,
  agentConversationGroupSummary,
  agentConversationLink,
  agentConversationTitle,
  agentMessages,
  canStopAgentConversation,
  needsPersonDecision,
  pendingRequest,
  rateLimitedUntil,
  cardTaskId,
} from '@solus/workspace-ui/components/conversation/agent-conversation/lib/agent-conversation'
import { AgentConversationCards, TranscriptAgentConversations } from '@solus/workspace-ui/contexts/workspace/agent-conversation-cards'
import { isAskedBelow, relayRequests } from '@solus/workspace-ui/components/conversation/agent-conversation/lib/relay-entry'

// WHY: one conversation's agent cards are built in one place, live from the
// host's orchestrator and on reload from the transcript. A card rebuilt from
// history must be the card that was shown live: each reply paired with the
// exact message it answers, what a person answered and what the turn produced
// kept with it, and the host — not a timer, not a second lookup — saying where
// a message the transcript opened stands, on the page it serves.

const child = '11111111-1111-4111-8111-111111111111'
const first = '22222222-2222-4222-8222-222222222222'
const second = '33333333-3333-4333-8333-333333333333'

function session(): Session {
  return { messages: [] as Message[] } as Session
}

function cardRef(exchange: Partial<AgentExchange>): AgentConversationRef {
  return {
    sessionId: child,
    provider: 'codex',
    title: 't',
    cwd: '',
    origin: 'prompted',
    exchanges: [{ messageId: 'm1', index: 1, prompt: 'p', dispatchedAt: 0, status: 'dispatched', ...exchange }],
  }
}

describe('a card, live', () => {
  test("follows one message from dispatch to reply, keeping the person's answer and what was produced", () => {
    const tab = session()
    const cards = new AgentConversationCards()
    expect(cards.apply(tab, {
      phase: 'dispatched', sessionId: child, messageId: first, origin: 'prompted', prompt: 'ship it',
      provider: 'codex', title: 'Ship', cwd: '/repo', dispatchedAt: 1,
    }).newCard).toBe(true)
    const ref = () => tab.messages[0]!.agentConversationRef!
    expect(agentConversationCardState(ref())).toBe('dispatching')

    cards.apply(tab, { phase: 'accepted', sessionId: child, messageId: first, state: 'queued' })
    expect(agentConversationCardState(ref())).toBe('dispatching')
    cards.apply(tab, { phase: 'accepted', sessionId: child, messageId: first, state: 'running' })
    expect(agentConversationCardState(ref())).toBe('replying')

    const request = { kind: 'question' as const, question: { questionId: 'q1', questions: [{ id: 'branch', question: 'Which branch?', options: [], multiSelect: false }] } }
    expect(cards.apply(tab, { phase: 'awaiting_input', sessionId: child, messageId: first, request }).needsAttention).toBe(true)
    expect(agentConversationCardState(ref())).toBe('waiting')
    expect(pendingRequest(ref())).toEqual(request)

    cards.apply(tab, { phase: 'answered', sessionId: child, messageId: first, answerText: 'Which branch? → main' })
    expect(agentConversationCardState(ref())).toBe('replying')
    expect(pendingRequest(ref())).toBeNull()

    cards.apply(tab, {
      phase: 'settled', sessionId: child, messageId: first, status: 'completed', replyText: 'shipped',
      outputs: [
        { kind: 'question', question: 'Which branch?', answer: 'main' },
        { kind: 'pull_request', number: 7, url: 'https://example.test/pr/7' },
      ],
      issueId: 'task-1', settledAt: 2,
    })
    expect(agentConversationCardState(ref())).toBe('replied')
    // Question, answer and reply are one exchange.
    expect(agentMessages(ref()).map((message) => [message.from, message.text])).toEqual([
      ['you', 'ship it'], ['agent', 'Which branch?'], ['you', 'Which branch? → main'], ['agent', 'shipped'],
    ])
    // The live answers stand; the outputs and task come with the settle.
    expect(ref().exchanges[0]).toMatchObject({
      answers: ['Which branch? → main'],
      issueId: 'task-1',
      outputs: [{ kind: 'question' }, { kind: 'pull_request', number: 7, url: 'https://example.test/pr/7' }],
    })
  })
})

describe('a card whose other session is stopped', () => {
  // plans/004-shared-host-collaboration.md D12: Stop ends the running turn and
  // keeps the queue, so a message still waiting stays open and the card stays live.
  test('closes the running message and keeps a queued one open', () => {
    const tab = session()
    const cards = new AgentConversationCards()
    cards.apply(tab, { phase: 'dispatched', sessionId: child, messageId: first, origin: 'prompted', prompt: 'long job', provider: 'codex', title: 'Job', cwd: '/repo', dispatchedAt: 1 })
    cards.apply(tab, { phase: 'accepted', sessionId: child, messageId: first, state: 'running' })
    cards.apply(tab, { phase: 'dispatched', sessionId: child, messageId: second, origin: 'prompted', prompt: 'then this', provider: 'codex', title: 'Job', cwd: '/repo', dispatchedAt: 2 })
    cards.apply(tab, { phase: 'accepted', sessionId: child, messageId: second, state: 'queued' })

    cards.apply(tab, { phase: 'stopped', sessionId: child })

    const exchanges = tab.messages.flatMap((message) => message.agentConversationRef?.exchanges ?? [])
    expect(exchanges.find((exchange) => exchange.messageId === first)?.status).toBe('interrupted')
    expect(exchanges.find((exchange) => exchange.messageId === second)?.status).toBe('queued')
    expect(tab.messages.some((message) => message.agentConversationRef?.closedByAgent)).toBe(false)
  })
})

describe('a card whose other session is rate limited', () => {
  test('says so while the turn is parked, and goes back to replying when it resumes', () => {
    const tab = session()
    const cards = new AgentConversationCards()
    cards.apply(tab, {
      phase: 'dispatched', sessionId: child, messageId: first, origin: 'prompted', prompt: 'long job',
      provider: 'codex', title: 'Job', cwd: '/repo', dispatchedAt: 1,
    })
    cards.apply(tab, { phase: 'accepted', sessionId: child, messageId: first, state: 'running' })
    const ref = () => tab.messages[0]!.agentConversationRef!
    expect(cards.apply(tab, { phase: 'rate_limited', sessionId: child, messageId: first, resetsAt: 5_000, limitType: 'Codex 5h' }).needsAttention).toBe(true)
    expect(agentConversationCardState(ref())).toBe('limited')
    expect(rateLimitedUntil(ref())).toBe(5_000)

    cards.apply(tab, { phase: 'accepted', sessionId: child, messageId: first, state: 'running' })
    expect(agentConversationCardState(ref())).toBe('replying')
    expect(rateLimitedUntil(ref())).toBeUndefined()
  })

})

describe("a card's link to the other session's task", () => {
  test('comes from the latest report that named one', () => {
    const ref = cardRef({ status: 'done', issueId: 'task-old' })
    ref.exchanges.push({ messageId: 'm2', index: 2, prompt: 'next', dispatchedAt: 1, status: 'done', issueId: 'task-new' })
    ref.exchanges.push({ messageId: 'm3', index: 3, prompt: 'again', dispatchedAt: 2, status: 'running' })
    expect(cardTaskId(ref)).toBe('task-new')
    expect(cardTaskId(cardRef({}))).toBeUndefined()
  })
})

describe('a card rebuilt from its transcript', () => {
  test('a report pairs with the message it names, and brings back its answers, outputs and provider', () => {
    const messages: Message[] = []
    const transcript = new TranscriptAgentConversations(messages)
    transcript.applyToolRow('send_session', JSON.stringify({ session_id: child, message: 'one' }), [{ messageId: first }], 1)
    transcript.applyToolRow('send_session', JSON.stringify({ session_id: child, message: 'two' }), [{ messageId: second }], 2)
    const report = formatParentPrompt([{ type: 'report', report: {
      messageId: second, sessionId: child, issueId: 'task-1', provider: 'codex', status: 'completed', durationMs: 4_200,
      outputs: [
        { kind: 'question', question: 'Which branch?', answer: 'main' },
        { kind: 'work', workId: 'w1', title: 'Notes', workType: 'doc' },
      ],
      reply: 'two done',
    } }])
    expect(transcript.applyUserRow(report, 3)).not.toBeNull()

    const ref = messages[0]!.agentConversationRef!
    expect(ref.provider).toBe('codex')
    expect(ref.exchanges.map((exchange) => [exchange.messageId, exchange.status, exchange.reply])).toEqual([
      [first, 'lost', undefined],
      [second, 'done', 'two done'],
    ])
    expect(ref.exchanges[1]).toMatchObject({ answers: ['Which branch? → main'], issueId: 'task-1', durationMs: 4_200, outputs: [{ kind: 'question' }, { kind: 'work', workId: 'w1' }] })
  })

  test('a call that waited for its reply settles its card from the tool row alone', () => {
    const messages: Message[] = []
    const transcript = new TranscriptAgentConversations(messages)
    transcript.applyToolRow('send_session', JSON.stringify({ session_id: child, message: 'check' }), [{
      messageId: first,
      report: { messageId: first, sessionId: child, status: 'completed', outputs: [], reply: 'checked' },
    }], 1)
    const exchange = messages[0]!.agentConversationRef!.exchanges[0]!
    expect(exchange).toMatchObject({ status: 'done', reply: 'checked' })
  })

  test('a session started on another host keeps that host, so Open goes there and not to this host', () => {
    const messages: Message[] = []
    new TranscriptAgentConversations(messages)
      .applyToolRow('start_sessions', JSON.stringify({ sessions: [{ prompt: 'hostname?' }] }), [{ sessionId: child, messageId: first, serverId: 'install-omarchy', item: 0 }], 1)
    expect(messages[0]!.agentConversationRef!.serverId).toBe('install-omarchy')

    const tab = session()
    new AgentConversationCards().apply(tab, {
      phase: 'dispatched', sessionId: child, messageId: first, origin: 'created', prompt: 'hostname?',
      provider: 'claude-code', title: 'Hostname', cwd: '', serverId: 'install-omarchy', dispatchedAt: 1,
    })
    expect(tab.messages[0]!.agentConversationRef!.serverId).toBe('install-omarchy')
  })

  test('one prompt that carried several reports settles every message it names', () => {
    const messages: Message[] = []
    const transcript = new TranscriptAgentConversations(messages)
    transcript.applyToolRow('send_session', JSON.stringify({ session_id: child, message: 'one' }), [{ messageId: first }], 1)
    transcript.applyToolRow('send_session', JSON.stringify({ session_id: child, message: 'two' }), [{ messageId: second }], 2)
    const merged = formatParentPrompt([first, second].map((messageId, index) => ({ type: 'report' as const, report: {
      messageId, sessionId: child, status: 'completed' as const, outputs: [], reply: `reply ${index + 1}`,
    } })))
    expect(transcript.applyUserRow(merged, 3)).not.toBeNull()
    expect(messages[0]!.agentConversationRef!.exchanges.map((exchange) => exchange.reply)).toEqual(['reply 1', 'reply 2'])
  })

  test('a report for one turn that answered two messages settles both', () => {
    // WHY: the host sends one report when one turn answers several messages
    // from the same sender; each message's card still needs its reply.
    const messages: Message[] = []
    const transcript = new TranscriptAgentConversations(messages)
    transcript.applyToolRow('send_session', JSON.stringify({ session_id: child, message: 'one' }), [{ messageId: first }], 1)
    transcript.applyToolRow('send_session', JSON.stringify({ session_id: child, message: 'two' }), [{ messageId: second }], 2)
    const report = formatParentPrompt([{ type: 'report', report: {
      messageId: first, alsoMessageIds: [second], sessionId: child, status: 'completed', outputs: [], reply: 'both done',
    } }])
    expect(transcript.applyUserRow(report, 3)).not.toBeNull()
    expect(messages[0]!.agentConversationRef!.exchanges.map((exchange) => [exchange.status, exchange.reply])).toEqual([
      ['done', 'both done'],
      ['done', 'both done'],
    ])
  })

  test('a notice is consumed without a bubble and leaves the message where the host said it stands', () => {
    const messages: Message[] = []
    const transcript = new TranscriptAgentConversations(messages)
    const request = { kind: 'question' as const, question: { questionId: 'q1', questions: [] } }
    transcript.applyToolRow('send_session', JSON.stringify({ session_id: child, message: 'one' }), [{ messageId: first, progress: { state: 'awaiting_input', request } }], 1)
    const notice = formatSessionNotice({ messageId: first, sessionId: child, kind: 'question', questionId: 'q1', questions: [{ question: 'Which branch?', options: [] }] })
    expect(transcript.applyUserRow(notice, 2)).not.toBeNull()
    expect(messages).toHaveLength(1)
    expect(messages[0]!.agentConversationRef!.exchanges[0]).toMatchObject({ status: 'awaiting_input', request })
  })

  // WHY: the parent tells the person what each child did, in a reply of its
  // own. The row that leads that reply draws nothing: it names the sessions
  // the reply is about, for the message rail and for their open questions. It
  // is the same live and after a reload (docs/plans/meta-thread.md).
  test("a delivered report and notice lead the parent's message with the sessions they are about, live and on reload", () => {
    const other = '44444444-4444-4444-8444-444444444444'
    const prompt = formatParentPrompt([
      { type: 'report', report: { messageId: first, sessionId: child, provider: 'antigravity', status: 'completed', outputs: [], reply: 'Added rowsWritten.' } },
      { type: 'notice', notice: { messageId: second, sessionId: other, kind: 'question', questionId: 'q1', questions: [{ question: 'Toast?', options: [] }] } },
    ])
    const expected = { role: 'system', content: '', relay: [
      { sessionId: child, messageId: first, provider: 'antigravity', state: 'completed', title: 'SQL rowsWritten' },
      { sessionId: other, messageId: second, provider: 'codex', state: 'question', title: 'Optimistic UI' },
    ] }

    const messages: Message[] = []
    const transcript = new TranscriptAgentConversations(messages)
    transcript.applyToolRow('start_sessions', JSON.stringify({ sessions: [
      { prompt: 'Add rowsWritten', title: 'SQL rowsWritten', agent_provider: 'antigravity' },
      { prompt: 'Optimistic mutations', title: 'Optimistic UI', agent_provider: 'codex' },
    ] }), [{ sessionId: child, messageId: first, item: 0 }, { sessionId: other, messageId: second, item: 1 }], 1)
    expect(transcript.applyUserRow(prompt, 2)).toMatchObject({ ...expected, timestamp: 2 })

    const tab = session()
    const cards = new AgentConversationCards()
    cards.apply(tab, { phase: 'dispatched', sessionId: child, messageId: first, origin: 'created', prompt: 'Add rowsWritten', provider: 'antigravity', title: 'SQL rowsWritten', cwd: '', dispatchedAt: 1 })
    cards.apply(tab, { phase: 'dispatched', sessionId: other, messageId: second, origin: 'created', prompt: 'Optimistic mutations', provider: 'codex', title: 'Optimistic UI', cwd: '', dispatchedAt: 1 })
    expect(cards.relayRow(tab, prompt, 'prompt-1', 2)).toMatchObject({ id: 'prompt-1', ...expected })
    expect(cards.relayRow(tab, 'please ship the parser', 'prompt-2', 3)).toBeNull()
  })

  // WHY: a report that a waiting call took reached the parent's model in the
  // call's result. Its row goes there, live and on reload, and no prompt row
  // follows for it.
  test('a report that ended a waiting call leads what the parent says after the call, live and on reload', () => {
    const report = { messageId: first, sessionId: child, provider: 'codex' as const, status: 'completed' as const, outputs: [], reply: 'checked' }
    const relay = new TranscriptAgentConversations([])
      .applyToolRow('start_sessions', JSON.stringify({ sessions: [{ prompt: 'Check it', title: 'Checker' }] }), [{ sessionId: child, messageId: first, item: 0, report }], 1)
    expect(relay).toMatchObject({ role: 'system', relay: [{ sessionId: child, messageId: first, state: 'completed', title: 'Checker' }] })
    expect(new TranscriptAgentConversations([]).applyToolRow('send_session', JSON.stringify({ session_id: child, message: 'go' }), [{ messageId: second }], 1)).toBeNull()

    const tab = session()
    const cards = new AgentConversationCards()
    cards.apply(tab, { phase: 'dispatched', sessionId: child, messageId: first, origin: 'created', prompt: 'Check it', provider: 'codex', title: 'Checker', cwd: '', dispatchedAt: 1 })
    const settled = { phase: 'settled' as const, sessionId: child, messageId: first, status: 'completed' as const, replyText: 'checked', settledAt: 2 }
    expect(cards.waitedRelayRow(tab, settled, 2)).toBeNull()
    expect(cards.waitedRelayRow(tab, { ...settled, endedWait: true }, 2)).toMatchObject({ relay: [{ sessionId: child, state: 'completed', title: 'Checker' }] })
  })

  // WHY: the person hears what each session did when it ends, with no turn of
  // the parent's model: the session chip, then the line the session wrote for
  // them. The row shows once for a reply, live and after a reload, and also
  // while the report still waits for the parent (docs/plans/meta-thread.md).
  describe('the update line of a session', () => {
    const reply = 'Update: finished the offline queue.\nBranch feat/offline.'
    const line = { role: 'system', content: '', updateLine: { sessionId: child, provider: 'codex', title: 'Mobile', text: 'finished the offline queue.' } }
    const lines = (messages: Message[]) => messages.filter((message) => message.updateLine)

    // The host says when a line shows: only when the session's report does not
    // wake the parent now. A report that wakes it is told by the parent's reply.
    test('shows live when the host gives it, once, as a sentence that follows the chip', () => {
      const tab = session()
      const cards = new AgentConversationCards()
      cards.apply(tab, { phase: 'dispatched', sessionId: child, messageId: first, origin: 'created', prompt: 'Offline queue', provider: 'codex', title: 'Mobile', cwd: '', dispatchedAt: 1 })
      // The session started its line with its own name and a capital, and left out the full stop.
      const settled = { phase: 'settled' as const, sessionId: child, messageId: first, status: 'completed' as const, replyText: reply, updateLine: 'Mobile Finished the offline queue', settledAt: 2 }
      cards.apply(tab, settled)
      cards.apply(tab, settled)
      expect(lines(tab.messages)).toMatchObject([{ ...line, timestamp: 2 }])

      const woken = session()
      cards.apply(woken, { phase: 'dispatched', sessionId: child, messageId: first, origin: 'created', prompt: 'Offline queue', provider: 'codex', title: 'Mobile', cwd: '', dispatchedAt: 1 })
      cards.apply(woken, { ...settled, updateLine: undefined })
      expect(lines(woken.messages)).toEqual([])
    })

    test('shows on reload from the report the parent read, and from a reply that still waits for it', () => {
      const started = (messages: Message[], progress?: ExchangeProgress) => {
        const transcript = new TranscriptAgentConversations(messages)
        transcript.applyToolRow('start_sessions', JSON.stringify({ sessions: [{ prompt: 'Offline queue', title: 'Mobile', agent_provider: 'codex' }] }), [{ sessionId: child, messageId: first, item: 0, progress }], 1)
        return transcript
      }
      const report = { messageId: first, sessionId: child, status: 'completed' as const, outputs: [], reply }
      const read: Message[] = []
      started(read, { state: 'settled', outcome: 'completed' })
        .applyUserRow(formatParentPrompt([{ type: 'report', report: { ...report, updateShown: true } }]), 3)
      expect(lines(read)).toMatchObject([line])

      // A report that woke the parent showed no line, so a reload shows none.
      const woke: Message[] = []
      started(woke, { state: 'settled', outcome: 'completed' }).applyUserRow(formatParentPrompt([{ type: 'report', report }]), 3)
      expect(lines(woke)).toEqual([])

      // A line whose report still waits is the newest news: it goes at the end of the transcript.
      const waiting: Message[] = []
      const transcript = started(waiting, { state: 'reply_queued', updateLine: 'finished the offline queue.' })
      waiting.push({ id: 'later', role: 'assistant', content: 'I started the session.', timestamp: 2 })
      expect(lines(waiting)).toEqual([])
      transcript.finish()
      expect(waiting.at(-1)).toMatchObject(line)
    })
  })

  // WHY: a question a child waits on is answered under the parent's words, so
  // the person does not scroll back to the card. Once it is answered anywhere,
  // the card no longer waits and the entry shows nothing. The same controls
  // must not show two times, so the card gives them up to the parent's reply.
  test("a question its session still waits on shows under the parent's message, and goes once answered", () => {
    const request = { kind: 'question' as const, question: { questionId: 'q1', questions: [] } }
    const tab = session()
    const cards = new AgentConversationCards()
    cards.apply(tab, { phase: 'dispatched', sessionId: child, messageId: first, origin: 'created', prompt: 'Mutations', provider: 'codex', title: 'Optimistic UI', cwd: '', dispatchedAt: 1 })
    cards.apply(tab, { phase: 'awaiting_input', sessionId: child, messageId: first, request })
    const notice = formatSessionNotice({ messageId: first, sessionId: child, kind: 'question', questionId: 'q1', questions: [{ question: 'Toast?', options: [] }] })
    const relay = cards.relayRow(tab, notice, 'prompt-1', 2)!
    expect(relay.relay).toMatchObject([{ sessionId: child, cardId: tab.messages[0]!.id }])
    expect(relayRequests(relay.relay!, tab.messages)).toMatchObject([{ request, ref: { sessionId: child } }])
    expect(isAskedBelow(tab.messages[0]!.id, tab.messages)).toBe(false)
    tab.messages.push(relay)
    expect(isAskedBelow(tab.messages[0]!.id, tab.messages)).toBe(true)
    cards.apply(tab, { phase: 'answered', sessionId: child, messageId: first, answerText: 'Toast' })
    expect(relayRequests(relay.relay!, tab.messages)).toEqual([])
  })

  // WHY: the message rail names the child as the child is named. A card that
  // a later message opened is titled after that message, so the name comes
  // from the card that started the session.
  test("the row of the parent's reply names the session, not the last message the parent sent it", () => {
    const tab = session()
    const cards = new AgentConversationCards()
    cards.apply(tab, { phase: 'dispatched', sessionId: child, messageId: first, origin: 'created', prompt: 'Merge the branches', provider: 'codex', title: 'Continue on host: integrate', cwd: '', dispatchedAt: 1 })
    cards.closeTurn(tab)
    cards.apply(tab, { phase: 'dispatched', sessionId: child, messageId: second, origin: 'prompted', prompt: 'The maintainer approved the renderings and asked to merge.', provider: 'codex', title: 'The maintainer approved the renderings and asked to merge.', cwd: '', dispatchedAt: 2 })
    const report = formatParentPrompt([{ type: 'report', report: { messageId: second, sessionId: child, status: 'completed', outputs: [], reply: 'Merged.' } }])
    expect(cards.relayRow(tab, report, 'prompt-1', 3)!.relay).toMatchObject([{ messageId: second, title: 'Continue on host: integrate', cardId: tab.messages[1]!.id }])
  })

  test('ordinary user text is not a report', () => {
    const transcript = new TranscriptAgentConversations([])
    expect(transcript.applyUserRow('please ship the parser', 1)).toBeNull()
  })

  test("the host's word on the page decides where a rebuilt message stands", () => {
    const rebuilt = (progress: ExchangeProgress | undefined) => {
      const messages: Message[] = []
      new TranscriptAgentConversations(messages)
        .applyToolRow('send_session', JSON.stringify({ session_id: child, message: 'one' }), [{ messageId: first, progress }], 1)
      return messages[0]!.agentConversationRef!
    }
    expect(agentConversationCardState(rebuilt({ state: 'queued' }))).toBe('dispatching')
    // The bug this guards: a message the host was running read as queued.
    expect(agentConversationCardState(rebuilt({ state: 'running' }))).toBe('replying')
    // A finished reply still on its way to the sender is not yet a reply here.
    expect(agentConversationCardState(rebuilt({ state: 'reply_queued' }))).toBe('replying')
    expect(agentConversationCardState(rebuilt({ state: 'waiting_for_children' }))).toBe('children')
    const request = { kind: 'permission' as const, permission: { questionId: 'p1', toolTitle: 'Bash', options: [] } }
    const waiting = rebuilt({ state: 'awaiting_input', request })
    expect(agentConversationCardState(waiting)).toBe('waiting')
    // The transcript never recorded the request; the host still has it.
    expect(pendingRequest(waiting)).toEqual(request)
    const parked = rebuilt({ state: 'rate_limited', resetsAt: 9_000 })
    expect(agentConversationCardState(parked)).toBe('limited')
    expect(rateLimitedUntil(parked)).toBe(9_000)
    expect(agentConversationCardState(rebuilt({ state: 'settled', outcome: 'completed' }))).toBe('replied')
    expect(agentConversationCardState(rebuilt({ state: 'settled', outcome: 'failed' }))).toBe('failed')
    // The host no longer carries it and the transcript has no reply: a restart took it.
    expect(agentConversationCardState(rebuilt(undefined))).toBe('lost')
  })

  test('a rebuilt card follows the live feed like a card that was shown live', () => {
    const tab = session()
    new TranscriptAgentConversations(tab.messages)
      .applyToolRow('start_sessions', JSON.stringify({ sessions: [{ prompt: 'snooze tasks' }] }), [{ sessionId: child, messageId: first, progress: { state: 'queued' }, item: 0 }], 1)
    const cards = new AgentConversationCards()
    cards.rebuild(tab)
    const ref = () => tab.messages[0]!.agentConversationRef!
    expect(agentConversationCardState(ref())).toBe('dispatching')
    cards.apply(tab, { phase: 'accepted', sessionId: child, messageId: first, state: 'running' })
    expect(agentConversationCardState(ref())).toBe('replying')
    cards.apply(tab, { phase: 'settled', sessionId: child, messageId: first, status: 'completed', replyText: 'done', settledAt: 2 })
    expect(agentConversationCardState(ref())).toBe('replied')
  })

  test('a report older than message ids still settles a message the host no longer carries', () => {
    const messages: Message[] = []
    const transcript = new TranscriptAgentConversations(messages)
    transcript.applyToolRow('send_session', JSON.stringify({ session_id: child, message: 'one' }), [], 1)
    const report = formatParentPrompt([{ type: 'report', report: { sessionId: child, status: 'completed', outputs: [], reply: 'done' } }])
    expect(transcript.applyUserRow(report, 2)).not.toBeNull()
    expect(messages[0]!.agentConversationRef!.exchanges.map((exchange) => [exchange.status, exchange.reply])).toEqual([['done', 'done']])
  })
})

describe('a plan the other agent brought back', () => {
  test('asks nothing of a person once the turn has finished', () => {
    // WHY: a Codex plan-mode reply is reported as a plan; a finished review is not a decision.
    const plan = { kind: 'plan' as const, sessionId: child, planToolUseId: 'tool-1', title: 'Ship the parser' }
    expect(needsPersonDecision(cardRef({ status: 'done', outputs: [plan] }))).toBe(false)
  })
})

const phaseOf = (phase: SessionExecutionPhase, facts: Pick<SessionExecution, 'awaitingApproval' | 'hasPendingQuestion'> = {}): SessionExecution => ({
  revision: 1, current: { runId: 'run', startedAt: 1, phase }, lastTurn: null, ...facts,
})
const outcomeOf = (outcome: SessionTurnOutcome): SessionExecution => ({
  revision: 2, current: null, lastTurn: { runId: 'run', startedAt: 1, endedAt: 3, outcome },
})

test('Stop follows the saved run as it waits, resumes, and ends', () => {
  expect(canStopAgentConversation(undefined)).toBe(false)
  expect(canStopAgentConversation(phaseOf('awaiting_input', { awaitingApproval: true }))).toBe(false)
  expect(canStopAgentConversation(phaseOf('awaiting_plan'))).toBe(false)
  expect(canStopAgentConversation(phaseOf('running', { hasPendingQuestion: true }))).toBe(false)
  expect(canStopAgentConversation(phaseOf('running'))).toBe(true)
  expect(canStopAgentConversation(phaseOf('background'))).toBe(true)
  expect(canStopAgentConversation(phaseOf('rate_limited'))).toBe(true)
  expect(canStopAgentConversation(outcomeOf('completed'))).toBe(false)
})

describe("a card's status line", () => {
  test('the exchange supplies reply text while the saved execution controls the status', () => {
    const ref = cardRef({ status: 'done', reply: '- Moved the `diff` panel' })
    expect(agentConversationLink(ref, undefined, null)).toMatchObject({ label: 'Unknown', mark: null })
    expect(agentConversationLink(ref, phaseOf('running'), 'edit')).toMatchObject({
      standing: 'live', label: 'Running', mark: { kind: 'dot', mark: 'editing' },
    })
    expect(agentConversationLink(ref, outcomeOf('completed'), null)).toMatchObject({
      standing: 'done', label: 'Completed', detail: 'Moved the diff panel',
    })
    expect(agentConversationLink(ref, outcomeOf('interrupted'), null)).toMatchObject({ standing: 'stopped', label: 'Interrupted' })
  })

  test('a launch without a saved session shows its provisional state', () => {
    const ref = { ...cardRef({ status: 'dispatched' }), starting: true }
    expect(agentConversationLink(ref, undefined, null)).toMatchObject({ standing: 'live', label: 'Starting' })
    expect(agentConversationLink({ ...cardRef({ status: 'failed' }), starting: true }, undefined, null))
      .toMatchObject({ standing: 'failed', detail: 'Never started' })
  })
})

describe("a card's state mark", () => {
  const markOf = (execution: SessionExecution, activity: AgentActivity | null = null) =>
    agentConversationLink(cardRef({ status: 'running' }), execution, activity).mark

  test('the mark follows the saved execution phase and activity', () => {
    expect(markOf(phaseOf('connecting'))).toEqual({ kind: 'dot', mark: 'starting' })
    expect(markOf(phaseOf('background'), 'run')).toEqual({ kind: 'dot', mark: 'background' })
    const delegating = phaseOf('background')
    expect(markOf({ ...delegating, current: { ...delegating.current!, waitingForAgents: true } }))
      .toEqual({ kind: 'dot', mark: 'delegating' })
    expect(markOf(phaseOf('running'), 'read')).toEqual({ kind: 'dot', mark: 'reading' })
    expect(markOf(phaseOf('running'))).toEqual({ kind: 'dot', mark: 'working' })
    expect(markOf(phaseOf('rate_limited'))).toEqual({ kind: 'glyph', status: 'limit' })
    const limited = phaseOf('rate_limited')
    expect(markOf({ ...limited, current: { ...limited.current!, rateLimitResetsAt: 4000 } }))
      .toEqual({ kind: 'glyph', status: 'limit', limitResetsAt: 4000 })
    expect(markOf(outcomeOf('failed'))).toEqual({ kind: 'glyph', status: 'error' })
    expect(markOf(outcomeOf('completed'), 'read')).toEqual({ kind: 'glyph', status: 'finished' })
  })

  test('saved wait facts choose the mark even if the exchange reports running', () => {
    expect(markOf(phaseOf('awaiting_input', { awaitingApproval: true }))).toEqual({ kind: 'glyph', status: 'approval' })
    expect(markOf(phaseOf('awaiting_input'))).toEqual({ kind: 'glyph', status: 'question' })
    expect(markOf(phaseOf('awaiting_plan'))).toEqual({ kind: 'glyph', status: 'plan' })
    expect(markOf({ ...outcomeOf('completed'), hasPendingQuestion: true })).toEqual({ kind: 'glyph', status: 'question' })
  })

  // WHY: the time beside a mark dates a turn; Starting and Offline have none
  // to date, and Input, Approval, and Limited spend the slot on their word.
  test('the elapsed time shows beside working and settled marks only', () => {
    expect(agentMarkShowsElapsed({ kind: 'dot', mark: 'reading' })).toBe(true)
    expect(agentMarkShowsElapsed({ kind: 'dot', mark: 'delegating' })).toBe(true)
    expect(agentMarkShowsElapsed({ kind: 'dot', mark: 'starting' })).toBe(false)
    expect(agentMarkShowsElapsed({ kind: 'dot', mark: 'offline' })).toBe(false)
    expect(agentMarkShowsElapsed({ kind: 'glyph', status: 'finished' })).toBe(true)
    expect(agentMarkShowsElapsed({ kind: 'glyph', status: 'error' })).toBe(true)
    expect(agentMarkShowsElapsed({ kind: 'glyph', status: 'approval' })).toBe(false)
    expect(agentMarkShowsElapsed({ kind: 'glyph', status: 'question' })).toBe(false)
    expect(agentMarkShowsElapsed({ kind: 'glyph', status: 'limit' })).toBe(false)
    expect(agentMarkShowsElapsed(null)).toBe(true)
  })
})

describe("an agent card's name", () => {
  // WHY: one brief sent to seven workers gives seven cards the same opening
  // sentence. The name the starter gave each session is what tells them apart,
  // on the live card, on reload, and once the session index knows it.
  const brief = 'You are an implementation worker. Fix the server.'

  test('a rebuilt start_sessions card keeps its title and brief', () => {
    const named: Message[] = []
    new TranscriptAgentConversations(named)
      .applyToolRow('start_sessions', JSON.stringify({ sessions: [{ prompt: brief, title: 'Server fixes' }] }), [{ sessionId: child, messageId: first, item: 0 }], 1)
    expect(named[0]!.agentConversationRef!.title).toBe('Server fixes')

    const unnamed: Message[] = []
    new TranscriptAgentConversations(unnamed)
      .applyToolRow('start_sessions', JSON.stringify({ sessions: [{ prompt: brief }] }), [{ sessionId: child, messageId: first, item: 0 }], 1)
    expect(unnamed[0]!.agentConversationRef!.title).toBe('You are an implementation worker.')
  })

  test('one start_sessions row rebuilds a card for each session, each with its own title and brief', () => {
    // A session that did not start has no result; the cards still pair by place in the list.
    const cards: Message[] = []
    new TranscriptAgentConversations(cards).applyToolRow('mcp__solus__start_sessions', JSON.stringify({
      sessions: [
        { prompt: 'Build the ledger', title: 'Ledger', agent_provider: 'codex', model_id: 'gpt-6' },
        { prompt: 'Never started' },
        { prompt: 'Draft the note', title: 'Note', independent: true },
      ],
    }), [{ sessionId: 'child-a', messageId: 'm-a', item: 0 }, { sessionId: 'child-c', messageId: 'm-c', item: 2 }], 1)
    expect(cards.map(({ agentConversationRef: ref }) => [ref!.sessionId, ref!.title, ref!.exchanges[0]!.prompt, ref!.model ?? null]))
      .toEqual([['child-a', 'Ledger', 'Build the ledger', 'gpt-6'], ['child-c', 'Note', 'Draft the note', null]])
  })

  test("the session's own name wins over its slug and the prompt", () => {
    const ref = cardRef({})
    expect(agentConversationTitle(ref, undefined)).toBe('t')
    expect(agentConversationTitle(ref, { slug: 'fizzy-otter', customTitle: null } as SessionMeta)).toBe('fizzy-otter')
    expect(agentConversationTitle(ref, { slug: 'fizzy-otter', customTitle: 'Server fixes' } as SessionMeta)).toBe('Server fixes')
  })
})

describe('a group of agent cards', () => {
  // WHY: a turn that starts several sessions shows one header that says how
  // many there are and where they stand, and it must not hide one that waits
  // on a person behind a closed fold.
  const request = { kind: 'question' as const, question: { questionId: 'q1', questions: [] } }
  const running = cardRef({ status: 'running', dispatchedAt: 0 })
  const waiting = { ...cardRef({ status: 'awaiting_input', request, dispatchedAt: 1_000 }), sessionId: 'b' }
  const done = { ...cardRef({ status: 'done', reply: 'ok', dispatchedAt: 2_000, settledAt: 3_000 }), sessionId: 'c' }

  test('counts where each session stands and says when one needs a person', () => {
    const linkOf = (ref: AgentConversationRef) => agentConversationLink(ref,
      ref === done ? outcomeOf('completed') : phaseOf(ref === waiting ? 'awaiting_input' : 'running'), null)
    expect(agentConversationGroupSummary([running, waiting, done], linkOf)).toEqual({
      title: '3 agents',
      status: '1 working · 1 waiting · 1 done',
      live: true,
      failed: false,
      needsPerson: true,
      mark: { kind: 'glyph', status: 'question' },
    })
    expect(agentConversationGroupSummary([done], linkOf).needsPerson).toBe(false)
    expect(agentConversationGroupSummary([done], linkOf).live).toBe(false)
  })

  test('measures the saved runs to now while any session works and to the last end after', () => {
    expect(agentGroupElapsedMs([phaseOf('running'), outcomeOf('completed')], 10)).toBe(9)
    expect(agentGroupElapsedMs([outcomeOf('completed')], 10)).toBe(2)
    expect(agentGroupElapsedMs([undefined], 10)).toBeNull()
  })
})
