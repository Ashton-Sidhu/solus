import { cutText } from '@solus/contracts/text-cut'
import { isQuestionTool } from '@solus/contracts/question-history'
import { isSecretTool } from '@solus/contracts/secret-request'
import { continueHostOutcome } from '@solus/contracts/session-continuation'
import type { User } from '@solus/contracts/user'
import type { Activity } from '@solus/contracts/activity'
import type { Message, SessionStatus } from '@solus/contracts/types'
import { isAgentNotice, isNoReplyNotice } from '../../../contexts/workspace/session.utils'
import { isAgentConversationTool } from '../../../contexts/workspace/agent-conversation-cards'
import { dividesThread } from '../../activity/lib/activity-line'
import { isSavedHtmlArtifact } from './artifact-group'

export type GroupedItem =
  | { kind: 'question'; message: Message }
  | { kind: 'secret-receipt'; message: Message }
  /** An answered `continue-host` card: one line, "Continued on {host}" or "Stayed here". */
  | { kind: 'continue-host-answer'; message: Message }
  | { kind: 'user'; message: Message }
  | { kind: 'assistant'; message: Message }
  /** Thoughts between two prose blocks with no tool call beside them. Once a
   *  tool call is beside them, they fold into its tool group instead. */
  | { kind: 'thought'; message: Message }
  | { kind: 'system'; message: Message }
  /** Everything the agent did between two prose blocks, as one row. `messages`
   *  are the tool calls; `steps` are the same calls plus the messages that only
   *  carry thoughts into the row, in the order they happened. */
  | { kind: 'tool-group'; messages: Message[]; steps: Message[] }
  | { kind: 'subagent-group'; messages: Message[] }
  | { kind: 'plan'; message: Message }
  | { kind: 'document'; messages: Message[] }
  | { kind: 'automation'; message: Message }
  | { kind: 'task'; message: Message }
  | { kind: 'browser-snapshot'; messages: Message[] }
  | { kind: 'browser-recording'; message: Message }
  | { kind: 'agent-conversation-group'; messages: Message[] }
  | { kind: 'artifact'; message: Message }
  /** The saved HTML works of a turn: one card at the first write. `messages`
   *  are every write, in the order they happened. One work renders flush at
   *  its newest write; two or more get one tab each. */
  | { kind: 'artifact-group'; messages: Message[] }
  | { kind: 'review-guide'; message: Message }
  | { kind: 'mcp-app'; message: Message }

/** The card kinds that gather a whole turn's members into one card. */
type CardGroupKind = 'subagent-group' | 'agent-conversation-group' | 'document' | 'artifact-group'

/**
 * Where a grouping stands after some messages: the rows made so far, the open
 * card of each kind, and the activity row still collecting. A transcript
 * segment keeps the grouping of all its messages but the last, and resumes it
 * for the last one (`resumeGrouping`), so a streamed token regroups one message.
 */
export interface Grouping {
  items: GroupedItem[]
  /** The open card of each kind: its row in `items`, and its members. A
   *  resumed grouping shares the members with the grouping it resumed from
   *  until it grows the card, and copies them then. */
  cards: Map<CardGroupKind, OpenCard>
  activity: Message[]
}

interface OpenCard {
  index: number
  messages: Message[]
  shared: boolean
}

export function emptyGrouping(): Grouping {
  return { items: [], cards: new Map(), activity: [] }
}

/** A copy of `from` to group more messages into. `from` is left as it was. */
export function resumeGrouping(from: Grouping): Grouping {
  const cards: Grouping['cards'] = new Map()
  for (const [kind, card] of from.cards) cards.set(kind, { ...card, shared: true })
  return { items: from.items.slice(), cards, activity: from.activity.slice() }
}

export function groupMessages(messages: Message[]): GroupedItem[] {
  const grouping = emptyGrouping()
  groupInto(grouping, messages, 0, messages.length)
  return finishGrouping(grouping)
}

/** The rows of a grouping, with its open activity row closed. */
export function finishGrouping(grouping: Grouping): GroupedItem[] {
  flushActivity(grouping)
  return grouping.items
}

// A turn's cards of one kind are one act — delegating to sub-agents, talking
// to other sessions, looking at pages, writing documents or artifacts — so each kind is one
// card at the position of its FIRST member, in the order they happened. Tool
// rows, prose, and other cards between two members still render in place,
// below the card, and do NOT close it — only a new turn does. An open card's
// array is grown in place.
function openOrGrowCard(grouping: Grouping, kind: CardGroupKind, msg: Message): void {
  const card = grouping.cards.get(kind)
  if (!card) {
    const messages = [msg]
    grouping.cards.set(kind, { index: grouping.items.length, messages, shared: false })
    grouping.items.push({ kind, messages })
    return
  }
  if (card.shared) {
    card.messages = card.messages.slice()
    card.shared = false
    grouping.items[card.index] = { kind, messages: card.messages }
  }
  const existing = kind === 'document'
    ? card.messages.findIndex((message) => message.workRef?.workId === msg.workRef?.workId)
    : -1
  if (existing >= 0) card.messages[existing] = msg
  else card.messages.push(msg)
}

// Everything between two prose blocks is one activity row: the tool calls,
// and the thoughts of the messages around them. Only prose, a card, or a
// notice closes the row.
function flushActivity(grouping: Grouping): void {
  const { activity } = grouping
  if (activity.length === 0) return
  const tools = activity.filter((message) => message.role === 'tool')
  if (tools.length > 0) grouping.items.push({ kind: 'tool-group', messages: tools, steps: activity })
  else for (const message of activity) grouping.items.push({ kind: 'thought', message })
  grouping.activity = []
}

/** An answered `continue-host` card is its own one-line item; every other answer is a question. */
function answerKind(message: Message): 'question' | 'continue-host-answer' {
  return message.questionAnswer && continueHostOutcome(message.questionAnswer.answers) ? 'continue-host-answer' : 'question'
}

/** The items that report that the turn asked, when the turn folds away. */
const ANSWER_KINDS: ReadonlySet<GroupedItem['kind']> = new Set(['question', 'secret-receipt', 'continue-host-answer'])

/** Group `messages[start..end)` into `grouping`. */
export function groupInto(grouping: Grouping, messages: Message[], start: number, end: number): void {
  const result = grouping.items
  for (let i = start; i < end; i++) {
    const msg = messages[i]
    if (msg.role === 'system' && msg.thoughts?.length) {
      grouping.activity.push(msg)
    } else if (msg.activity?.kind === 'mcp_app') {
      flushActivity(grouping)
      result.push({ kind: 'mcp-app', message: msg })
    } else if (msg.questionAnswer || (msg.role === 'tool' && isQuestionTool(msg.toolName) && msg.toolStatus !== 'running')) {
      flushActivity(grouping)
      result.push({ kind: answerKind(msg), message: msg })
    } else if (msg.role === 'tool' && isSecretTool(msg.toolName) && msg.secretOutcomes) {
      flushActivity(grouping)
      result.push({ kind: 'secret-receipt', message: msg })
    } else if (msg.role === 'tool' && isAgentConversationTool(msg.toolName) && msg.toolStatus !== 'error') {
      // The agent card shows what the call did; the call shows only if it
      // failed, as on mobile. It closes no row, so a turn that starts seven
      // sessions keeps one activity row and one card group.
      continue
    } else if (msg.role === 'tool' && msg.subMessages) {
      flushActivity(grouping)
      openOrGrowCard(grouping, 'subagent-group', msg)
    } else if (msg.role === 'tool') {
      grouping.activity.push(msg)
    } else if (msg.agentConversationRef) {
      flushActivity(grouping)
      openOrGrowCard(grouping, 'agent-conversation-group', msg)
    } else {
      // The thoughts before a message belong to the row above it, not to the
      // message: they are how the agent got there.
      if (msg.thoughts?.length) grouping.activity.push(msg)
      // A blank assistant message shows nothing, so it does not close the row.
      if (grouping.activity.length > 0 && isBlankAssistant(msg)) continue
      flushActivity(grouping)
      if (opensTurn(msg)) grouping.cards.clear()
      if (msg.browserSnapshot) {
        result.push({ kind: 'browser-snapshot', messages: [msg] })
        continue
      }
      // A rendered artifact carries its work reference for the frame's own
      // rail; it is shown flush, never folded into a document stack.
      if (msg.workRef && !msg.artifact) {
        openOrGrowCard(grouping, 'document', msg)
        continue
      }
      if (isSavedHtmlArtifact(msg)) {
        openOrGrowCard(grouping, 'artifact-group', msg)
        continue
      }
      // The SDK writes its interrupt notice back as a user turn to keep the
      // provider transcript well-formed. Nobody typed it, so it renders as a
      // transient row, not a bubble.
      if (msg.role === 'user' && isAgentNotice(msg.content)) result.push({ kind: 'system', message: msg })
      else if (msg.role === 'user') result.push({ kind: 'user', message: msg })
      // A turn the provider was told not to answer arrives as assistant text.
      // It is the same transient state as an interrupt, so it takes the same row
      // rather than being printed as the turn's answer.
      else if (msg.role === 'assistant' && isNoReplyNotice(msg.content)) result.push({ kind: 'system', message: msg })
      else if (msg.automationRef) result.push({ kind: 'automation', message: msg })
      else if (msg.taskRef) result.push({ kind: 'task', message: msg })
      else if (msg.browserRecording) result.push({ kind: 'browser-recording', message: msg })
      else if (msg.artifact) result.push({ kind: 'artifact', message: msg })
      else if (msg.reviewGuideRef) result.push({ kind: 'review-guide', message: msg })
      else if (msg.role === 'assistant') result.push({ kind: 'assistant', message: msg })
      else if (msg.role === 'plan') result.push({ kind: 'plan', message: msg })
      else result.push({ kind: 'system', message: msg })
    }
  }
}

/** An assistant message with nothing to render: a placeholder before its
 *  first token, or one that only carried thoughts. */
function isBlankAssistant(msg: Message): boolean {
  if (msg.role !== 'assistant' || msg.content.trim()) return false
  return !(msg.automationRef || msg.taskRef || msg.browserRecording || msg.browserSnapshot
    || msg.artifact || msg.workRef || msg.reviewGuideRef)
}

/** The messages `buildTurns` cuts a new turn at: a prompt, or a divider. */
function opensTurn(message: Message): boolean {
  if (message.role === 'user') return !isAgentNotice(message.content)
  // An update from a child wakes the parent as a prompt does, so its subject
  // line leads the turn of the parent's message (docs/plans/meta-thread.md).
  return !!message.relay || messageDividesThread(message)
}

export function itemKey(item: GroupedItem): string {
  if (item.kind === 'tool-group') return `tg-${item.messages[0].id}`
  if (item.kind === 'subagent-group') return `sg-${item.messages[0].id}`
  if (item.kind === 'agent-conversation-group') return `ag-${item.messages[0].id}`
  if (item.kind === 'browser-snapshot') return `bs-${item.messages[0].id}`
  if (item.kind === 'document') return `ds-${item.messages[0].id}`
  if (item.kind === 'artifact-group') return `ar-${item.messages[0].id}`
  if (item.kind === 'thought') return `th-${item.message.id}`
  return item.message.id
}

/** Empty provider placeholders occupy transcript history but render nothing.
 * They must not earn a disclosure caret on an otherwise empty turn. */
export function hasVisibleTurnBody(turn: Turn): boolean {
  return turn.body.some((item) => {
    if (item.kind === 'assistant') return !!item.message.content.trim()
    if (item.kind === 'tool-group' || item.kind === 'subagent-group' || item.kind === 'document')
      return item.messages.length > 0
    return true
  })
}

/**
 * §17 — a run that ends before its last step always says so, and the row that
 * says it also carries the retry. `cause` is the compact text after the em
 * dash; `detail` is the complete provider error, verbatim and never paraphrased.
 * §1's third transient ending, `no-reply`, needs neither: the state is the whole
 * statement.
 */
export type TurnEnd = {
  kind: 'stopped' | 'failed' | 'no-reply'
  cause: string
  detail: string
  timestamp: number
  /** The person who stopped the run: the turn's `stopped` activity. */
  by?: User
  /** The agent session that stopped the run, when an agent did: the turn's `stopped` activity. */
  byAgent?: { sessionId: string; title?: string }
}

/**
 * §16 — a finished turn is one activity row and the answer. The split is a
 * single cut through the work transcript: `body` is the slice
 * the chevron hides and `tail` is the slice that stays, both in the order they
 * happened. Screenshot cards remain below the reply in either state.
 */
export type Turn = {
  id: string
  lead: GroupedItem | null
  body: GroupedItem[]
  /** Actionable result cards that remain on screen while `body` is folded. */
  visibleWhenCollapsed: GroupedItem[]
  tail: GroupedItem[]
  /** Message sources for image cards below the reply; each reads only its own content. */
  images: Message[]
  /** Every tool call the turn made — drives the glyphs and the changed files. */
  tools: Message[]
  /** The session is still working on this turn, so it folds nothing. */
  live: boolean
  end: TurnEnd | null
  startedAt: number
}

const ERROR_RE = /^Error:\s*/
/** Both wordings the reducer emits for `session_dead`: a provider that reported
 *  an exit code, and the run watchdog, which has none. */
const DEAD_RE = /^Session (ended unexpectedly|stopped responding)/

/** "Failed at step 5 — codemod exited 1": four words, taken from the agent's own
 *  first line rather than written for it. */
function shortCause(text: string): string {
  const first = text.split('\n').map((line) => line.trim()).find(Boolean) ?? ''
  return first.length > 64 ? `${cutText(first, 61)}…` : first
}

function turnEndFor(message: Message): TurnEnd | null {
  const content = message.content.trim()
  // Nothing stopped and nothing failed — the turn simply had nothing to say, so
  // it states that rather than borrowing the words for a stop.
  if (isNoReplyNotice(content)) {
    return { kind: 'no-reply', cause: '', detail: '', timestamp: message.timestamp }
  }
  if (isAgentNotice(content)) {
    const text = content.replace(/^\[/, '').replace(/\]$/, '')
    // The provider's "by user" names nobody: on a shared session it may not be
    // the reader. The divider names the person only from the turn's `stopped` activity.
    if (/by user/i.test(text)) return { kind: 'stopped', cause: '', detail: '', timestamp: message.timestamp }
    const cause = text.replace(/^request (interrupted|cancelled|canceled)\s*/i, '').trim() || 'cancelled'
    return { kind: 'stopped', cause, detail: '', timestamp: message.timestamp }
  }
  if (DEAD_RE.test(content)) {
    return {
      kind: 'failed',
      cause: shortCause(content),
      detail: content,
      timestamp: message.timestamp,
    }
  }
  if (ERROR_RE.test(content)) {
    const body = content.replace(ERROR_RE, '')
    return {
      kind: 'failed',
      cause: shortCause(body),
      detail: body.trim(),
      timestamp: message.timestamp,
    }
  }
  return null
}

/** Providers print a terminal error as ordinary assistant text *and* report it
 *  again as the run's error — the 529 arrives as a message and as a result. The
 *  failed row already carries the detail verbatim, so rendering the echo below
 *  it is the same fact told twice. */
function echoesEnd(item: GroupedItem, end: TurnEnd | null): boolean {
  if (end?.kind !== 'failed') return false
  const text = item.kind === 'assistant' ? item.message.content : null
  return text !== null && text.trim() === end.detail
}

function isStopActivity(item: GroupedItem): boolean {
  return item.kind === 'system' && item.message.activity?.kind === 'stopped'
}

/** The turn's end with who stopped it. A client that did not stop the run has no provider notice yet; the activity is the ending. */
function endNamingStopper(end: TurnEnd | null, stop: Activity): TurnEnd {
  const named = end ?? { kind: 'stopped', cause: '', detail: '', timestamp: stop.at }
  if (named.kind === 'stopped' && stop.by.kind === 'user') named.by = stop.by.user
  if (named.kind === 'stopped' && stop.by.kind === 'agent') named.byAgent = stop.by.title ? { sessionId: stop.by.sessionId, title: stop.by.title } : { sessionId: stop.by.sessionId }
  return named
}

function lastStopActivity(body: GroupedItem[]): Activity | undefined {
  for (let index = body.length - 1; index >= 0; index--) {
    const item = body[index]
    if (item.kind === 'system' && item.message.activity?.kind === 'stopped') return item.message.activity
  }
  return undefined
}

/** A fork, agent/model change, or move into a worktree is a statement about the
 *  thread, not something that happened inside a turn — so it opens one rather
 *  than sitting in one, and no fold can ever swallow it. */
function isDivider(item: GroupedItem): boolean {
  return item.kind === 'system' && messageDividesThread(item.message)
}

/** The subject line of the parent's message about updates from its children. */
function isRelay(item: GroupedItem): boolean {
  return item.kind === 'system' && !!item.message.relay
}

/** What a session this conversation started did: news for the person, which
 *  stays in view when the turn it arrived in folds (docs/plans/meta-thread.md). */
function isUpdateLine(item: GroupedItem): boolean {
  return item.kind === 'system' && !!item.message.updateLine
}

/** A turn that is the parent's reply to updates from its children: an open
 *  question of a child shows below it (docs/plans/meta-thread.md). */
export function isRelayTurn(turn: Turn): boolean {
  return !!turn.lead && isRelay(turn.lead)
}

/** A row of news about the session, not a step of the work: what someone did to
 *  the session (a divider opens its own turn, so inside a turn this is every
 *  other activity), or a notice Solus wrote, such as a slash command's answer.
 *  A notice that ends the run is the turn's end, not news. */
function isSessionNews(item: GroupedItem): boolean {
  return item.kind === 'system' && (!!item.message.activity || !turnEndFor(item.message))
}

function messageDividesThread(message: Message): boolean {
  return !!message.activity && dividesThread(message.activity)
}

const OUTPUT_KINDS = new Set<GroupedItem['kind']>(['assistant'])
const COLLAPSE_EXCLUDED_KINDS = new Set<GroupedItem['kind']>([
  'mcp-app',
  'artifact',
  'artifact-group',
  'automation',
  'document',
  'agent-conversation-group',
  // The visible /review turn only queues background authoring, then ends with
  // an empty provider message. Its guide reference is the durable outcome and
  // must remain visible while that background run replaces its skeleton with
  // the ready card.
  'review-guide',
  // A recording is the same kind of result, in motion.
  'browser-recording',
  // A plan is what the turn produced, not a step it took to get there — and it
  // is the one card the reader still has to act on after the turn ends.
  'plan',
])

/** The offer to switch into the agent's worktree is a question to the reader,
 *  and its answer stays on it. Folding it with the tool calls would hide both. */
function isWorktreeOffer(item: GroupedItem): boolean {
  return item.kind === 'system' && item.message.activity?.kind === 'worktree_offered'
}

/** A turn can end while its backgrounded sub-agents still run. Their card is
 *  what the session waits on, so it stays on screen until they report; then it
 *  folds with the rest of the work. */
function hasRunningSubagent(item: GroupedItem): boolean {
  return item.kind === 'subagent-group' && item.messages.some((message) => message.toolStatus === 'running')
}

/**
 * Cut the transcript at each user message and task card, then cut each turn once:
 * everything up to its final assistant output is `body`, the rest is `tail`.
 * A finished turn shows the tail and folds the body behind its row — prose, tool
 * calls, sub-agents and intermediate cards. Rendered artifacts, automations,
 * created sessions, and work cards remain visible because they are outcomes of
 * the turn rather than implementation steps. Task cards occupy their own rows.
 *
 * Screenshot cards follow the reply. The remaining work keeps its order when
 * expanded. A live turn puts everything in `body` and hides nothing — the view
 * renders that block undecorated, exactly the transcript it always was, because
 * collapsing is what *ends* a turn.
 */
export function buildTurns(items: GroupedItem[], opts: { running: boolean }): Turn[] {
  const bodies: GroupedItem[][] = []
  const turns: Turn[] = []

  const open = (lead: GroupedItem | null, id: string) => {
    turns.push({
      id,
      lead,
      body: [],
      visibleWhenCollapsed: [],
      tail: [],
      images: [],
      tools: [],
      live: false,
      end: null,
      startedAt: 0,
    })
    bodies.push([])
  }

  for (const item of items) {
    if (item.kind === 'task') {
      // Task cards are transcript outcomes, not steps in the agent's work.
      // Give each card its own virtual row so the turn disclosure cannot
      // enclose it, even when it arrives between tool calls and an answer.
      open(item, itemKey(item))
      continue
    }
    if (item.kind === 'user' || isDivider(item) || isRelay(item)) {
      open(item, itemKey(item))
      continue
    }
    if (turns.length === 0 || turns[turns.length - 1].lead?.kind === 'task') {
      open(null, `turn-head-${itemKey(item)}`)
    }
    bodies[bodies.length - 1].push(item)
  }

  // Liveness follows the run, not the last turn: a steered prompt opens a turn
  // without ending the one it interrupted, so mark back from the end until the
  // prompt that actually started the run. Everything since is still being worked
  // on, and a turn still being worked on folds nothing.
  if (opts.running) {
    for (let i = turns.length - 1; i >= 0; i--) {
      turns[i].live = true
      const lead = turns[i].lead
      if (lead?.kind !== 'user' || lead.message.delivery !== 'steer') break
    }
  }

  for (let i = 0; i < turns.length; i++) {
    const turn = turns[i]
    const isLive = turn.live
    // A person's stop is an activity inside the turn (plans/012 §5). The turn's
    // end names them, so the activity is not a row of its own.
    const stop = lastStopActivity(bodies[i])
    const body = bodies[i].filter((item) => {
      if (item.kind === 'browser-snapshot') {
        turn.images.push(...item.messages)
        return false
      }
      if ('message' in item && item.message.artifact?.kind === 'image') {
        turn.images.push(item.message)
        return false
      }
      if (item.kind === 'assistant') turn.images.push(item.message)
      return !stop || !isStopActivity(item)
    })

    for (const item of body) {
      if (item.kind === 'tool-group' || item.kind === 'subagent-group') {
        turn.tools.push(...item.messages)
      }
      // An answered question folds away with the rest of the work, so the row
      // has to report that the turn asked — otherwise a decision the reader
      // made disappears from the transcript once the turn ends.
      if (ANSWER_KINDS.has(item.kind) && 'message' in item) turn.tools.push(item.message)
    }

    // Only a notice at the very end closed the run; one in the middle is a
    // transient row the transcript keeps. The row states what stopped the run,
    // so the notice it came from is not also rendered — that would be the same
    // fact told twice.
    //
    // An activity or a Solus notice that arrives after the answer (a seat
    // request on the next prompt, a slash command's answer) is news about the
    // session, not a step of the work. It stays in the tail with the answer, so
    // it can neither hide the answer nor the ending.
    let newsStart = body.length
    while (newsStart > 0 && isSessionNews(body[newsStart - 1])) newsStart--
    const last = body[newsStart - 1]
    const endIndex = last?.kind === 'system' && turnEndFor(last.message) ? newsStart - 1 : -1
    if (endIndex >= 0 && last.kind === 'system') turn.end = turnEndFor(last.message)
    if (stop) turn.end = endNamingStopper(turn.end, stop)

    // Walk back over the answer to find where it starts. The absorbed notice is
    // not rendered at all, so it cannot end the answer.
    let tailStart = endIndex >= 0 ? endIndex : newsStart
    while (tailStart > 0 && OUTPUT_KINDS.has(body[tailStart - 1].kind)) tailStart--

    // One cut, so both slices keep the order they happened in.
    //
    // A live turn puts everything in `body` — not in `tail` — so it folds
    // nothing. `ConversationTurn` renders `body` and `tail` as one keyed list,
    // so ending the turn moves no item between blocks: Svelte would destroy and
    // rebuild one that moved (markdown re-parse, an artifact's iframe reload).
    // Folded items are hidden, never unmounted.
    const cut = isLive ? body.length : tailStart
    for (let j = 0; j < body.length; j++) {
      if (j === endIndex) continue
      const item = body[j]
      // Retrying reuses the same user turn. If an earlier attempt was stopped or
      // failed, its terminal notice remains in the provider transcript; it is
      // superseded by the latest ending and must not reappear as "hidden work"
      // when the reader opens this turn's disclosure.
      if (endIndex >= 0 && item.kind === 'system' && turnEndFor(item.message)) continue
      if (echoesEnd(item, turn.end)) continue
      if (j < cut) {
        turn.body.push(item)
        if (COLLAPSE_EXCLUDED_KINDS.has(item.kind) || hasRunningSubagent(item) || isWorktreeOffer(item) || isUpdateLine(item)) {
          turn.visibleWhenCollapsed.push(item)
        }
      } else {
        turn.tail.push(item)
      }
    }

    // A turn or standalone card lead carries its own clock.
    const lead = turn.lead
    turn.startedAt =
      lead && (lead.kind === 'user' || lead.kind === 'system' || lead.kind === 'task')
        ? lead.message.timestamp
        : firstTimestamp(body)
  }

  return turns
}

/**
 * Where grouping and turn building both start over: a prompt, or a divider
 * that renders as one. No group and no turn crosses it, so a transcript cut at
 * these messages can be grouped and built one segment at a time — and a
 * streamed token re-groups only the segment it lands in.
 *
 * Reads no assistant content: a streamed token must not re-cut the transcript.
 */
export function opensSegment(msg: Message): boolean {
  if (msg.questionAnswer || msg.role === 'tool' || msg.agentConversationRef || msg.thoughts?.length) return false
  if (!opensTurn(msg) || msg.browserSnapshot || (msg.workRef && !msg.artifact)) return false
  if (msg.role === 'user') return true
  if (msg.role === 'assistant') return isNoReplyNotice(msg.content)
  return !(msg.automationRef || msg.taskRef || msg.browserRecording || msg.artifact
    || msg.reviewGuideRef || msg.role === 'plan')
}

/**
 * The transcript without provider switches that went there and back with
 * nothing between them: Claude → Codex → Claude shows no divider. A switch
 * that a later switch cancels before any message tells the reader nothing.
 * Returns `messages` itself when no switch cancels.
 */
export function withoutProviderRoundTrips(messages: Message[]): Message[] {
  let cancelled: Set<Message> | null = null
  const openSwitches: Message[] = []
  for (const message of messages) {
    const activity = message.activity
    if (activity?.kind !== 'agent_switched') {
      openSwitches.length = 0
      continue
    }
    const previous = openSwitches.at(-1)
    if (previous?.activity?.kind === 'agent_switched' && previous.activity.fromProvider === activity.provider) {
      openSwitches.pop()
      cancelled ??= new Set()
      cancelled.add(previous).add(message)
    } else openSwitches.push(message)
  }
  return cancelled ? messages.filter((message) => !cancelled.has(message)) : messages
}

/**
 * A run marked live through a whole segment is still live in the segment
 * before it only when steered prompts lead every turn in between — the same
 * walk `buildTurns` does, taken one segment at a time.
 */
export function runContinuesBefore(items: GroupedItem[]): boolean {
  if (items[0]?.kind !== 'user') return false
  return items.every((item) => item.kind === 'user'
    ? item.message.delivery === 'steer'
    : item.kind !== 'task' && !isDivider(item))
}

function sameMembers(a: Message[], b: Message[]): boolean {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false
  return true
}

/**
 * groupMessages allocates every item fresh. Hand back the previous item for
 * every row that holds the same messages, and the previous array when no row
 * changed — so a streamed token that only grows text changes nothing
 * downstream of the grouping.
 */
export function reuseGroupedItems(next: GroupedItem[], previous: GroupedItem[]): GroupedItem[] {
  if (previous.length === 0) return next
  const previousByKey = new Map<string, GroupedItem>()
  for (const item of previous) previousByKey.set(itemKey(item), item)
  let unchanged = next.length === previous.length
  for (let i = 0; i < next.length; i++) {
    const fresh = next[i]
    const prior = previousByKey.get(itemKey(fresh))
    if (prior && prior.kind === fresh.kind && ('message' in prior
      ? 'message' in fresh && prior.message === fresh.message
      // A tool group's steps include its calls, and can grow a thought alone.
      : 'steps' in prior ? 'steps' in fresh && sameMembers(prior.steps, fresh.steps)
      : 'messages' in fresh && sameMembers(prior.messages, fresh.messages))) next[i] = prior
    if (next[i] !== previous[i]) unchanged = false
  }
  return unchanged ? previous : next
}

/** Entry motion belongs to new work at the live edge. A transcript hydration
 * mounts its newest completed turns in one batch; animating those rows makes
 * the assistant output paint before the user bubble and reads as a reorder. */
export function shouldAnimateTurnEntry(turn: Turn, index: number, count: number): boolean {
  return turn.live && index >= Math.max(0, count - 2)
}

function firstTimestamp(items: GroupedItem[]): number {
  for (const item of items) {
    if (
      item.kind === 'tool-group' ||
      item.kind === 'subagent-group' ||
      item.kind === 'agent-conversation-group' ||
      item.kind === 'browser-snapshot' ||
      item.kind === 'document' ||
      item.kind === 'artifact-group'
    )
      return item.messages[0].timestamp
    return item.message.timestamp
  }
  return 0
}

/**
 * §16 — a turn folds when it *ends*, and a run parked on a question, a
 * permission or a plan has not ended: it is waiting on the reader. Folding there
 * would hide the very output the card asks about — the agent's reasoning sits in
 * `body` (the pending tool call is the last item, so nothing is left in `tail`)
 * and disappears behind a summary row until the card is answered.
 */
export function runIsLive(status: SessionStatus | undefined): boolean {
  return (
    status === 'running' ||
    status === 'connecting' ||
    status === 'awaiting_input' ||
    status === 'awaiting_plan'
  )
}

/**
 * The items a reader sees in a turn's body. With tool calls hidden, the rows
 * between two prose blocks go away; questions, sub-agents, and cards stay.
 */
export function visibleTurnBody(turn: Turn, toolCallsShown: boolean): GroupedItem[] {
  return toolCallsShown ? turn.body : turn.body.filter((item) => item.kind !== 'tool-group')
}

/**
 * §16 — one row reports the run, and never two. Two things already report it on
 * their own: a tool group at the tail of the turn, whose row carries the spinner
 * even between calls. So the live row is for the case no tool group covers it.
 * With tool calls hidden, no tool group is on screen to carry the spinner.
 */
export function needsLiveRow(turn: Turn, toolCallsShown = true): boolean {
  // A tool still in flight owns the spinner wherever its group sits. create_work
  // and a streaming render_artifact push their card while the call runs, so the group
  // stops being the last item while it is still running — checking only the tail
  // would report the same call twice.
  if (toolCallsShown && turn.tools.some((tool) => tool.toolStatus === 'running' && !tool.subMessages)) return false
  const last = toolCallsShown
    ? turn.body[turn.body.length - 1]
    : turn.body.findLast((item) => item.kind !== 'tool-group')
  // A running sub-agent does not: the parent keeps writing below its card, and
  // once the card scrolls away nothing at the tail says the run is still going.
  // Only the card at the tail reports its own agents.
  if (last?.kind === 'subagent-group') {
    return !last.messages.some((message) => message.toolStatus === 'running')
  }
  // An agent-conversation stack at the tail carries its own live chrome (pulse dot, "writing
  // a reply" shimmer) — a Thinking row under it would report the run twice.
  return last?.kind !== 'tool-group' && last?.kind !== 'agent-conversation-group'
}

/** Wall time the turn covers — the only figure the collapsed label prints. */
export function turnDurationMs(turn: Turn): number | null {
  if (!turn.startedAt) return null
  let end = turn.end?.timestamp ?? -Infinity
  for (const tool of turn.tools) {
    if (tool.toolCompletedAt) end = Math.max(end, tool.toolCompletedAt)
    end = Math.max(end, tool.timestamp)
  }
  // Iterate the two slices in place — this runs for every turn on every
  // transcript rebuild, so no merged copy per call.
  for (const items of [turn.body, turn.tail]) {
    for (const item of items) {
      if (item.kind === 'browser-snapshot' || item.kind === 'document' || item.kind === 'artifact-group') {
        // A plate is several messages but one outcome, and the pass's last
        // frame is as much the end of the turn as a sentence would be.
        for (const member of item.messages) end = Math.max(end, member.timestamp)
        continue
      }
      if (item.kind === 'tool-group' || item.kind === 'subagent-group' || item.kind === 'agent-conversation-group') continue
      end = Math.max(end, item.message.timestamp)
    }
  }
  for (const message of turn.images) end = Math.max(end, message.timestamp)
  if (!Number.isFinite(end) || end <= turn.startedAt) return null
  return end - turn.startedAt
}
