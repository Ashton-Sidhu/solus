import { cutText } from '@solus/contracts/text-cut'
import { isQuestionTool } from '@solus/contracts/question-history'
import { isSecretTool } from '@solus/contracts/secret-request'
import { continueHostOutcome } from '@solus/contracts/session-continuation'
import type { User } from '@solus/contracts/user'
import type { Activity } from '@solus/contracts/activity'
import type { Message, SessionStatus } from '@solus/contracts/types'
import { browserCompletionParts, type ReplyPart } from './browser-completion'
import { isAgentNotice, isNoReplyNotice, dividesThread } from './conversation-notices'
import { orchestrationToolOf } from '@solus/contracts/session-exchange'

export interface TurnMessage extends Omit<Message, 'agentConversationRef' | 'automationRef' | 'reviewGuideRef'> {
  reviewGuideRef?: Pick<NonNullable<Message['reviewGuideRef']>, 'target'>
  agentConversationRef?: { sessionId: string }
  automationRef?: { name: string; automationId?: string }
}

export type GroupedItem<M extends TurnMessage = Message> =
  | { kind: 'question'; message: M }
  | { kind: 'secret-receipt'; message: M }
  | { kind: 'continue-host-answer'; message: M }
  | { kind: 'user'; message: M }
  | (ReplyPart & { message: M })
  | { kind: 'thought'; message: M }
  | { kind: 'system'; message: M }
  | { kind: 'tool-group'; messages: M[]; steps: M[] }
  | { kind: 'subagent-group'; messages: M[] }
  | { kind: 'plan'; message: M }
  | { kind: 'document'; messages: M[] }
  | { kind: 'automation'; message: M }
  | { kind: 'task'; message: M }
  | { kind: 'browser-snapshot'; messages: M[] }
  | { kind: 'browser-recording'; message: M }
  | { kind: 'agent-conversation-group'; messages: M[] }
  | { kind: 'artifact'; message: M }
  | { kind: 'artifact-group'; messages: M[] }
  | { kind: 'review-guide'; message: M }
  | { kind: 'mcp-app'; message: M }

type CardGroupKind = 'subagent-group' | 'agent-conversation-group' | 'document' | 'artifact-group'

export interface Grouping<M extends TurnMessage = Message> {
  items: GroupedItem<M>[]
  cards: Map<CardGroupKind, OpenCard<M>>
  activity: M[]
}

interface OpenCard<M extends TurnMessage = Message> {
  index: number
  messages: M[]
  shared: boolean
}

export function emptyGrouping<M extends TurnMessage = Message>(): Grouping<M> {
  return { items: [], cards: new Map(), activity: [] }
}

export function resumeGrouping<M extends TurnMessage>(from: Grouping<M>): Grouping<M> {
  const cards: Grouping<M>['cards'] = new Map()
  for (const [kind, card] of from.cards) cards.set(kind, { ...card, shared: true })
  return { items: from.items.slice(), cards, activity: from.activity.slice() }
}

export function groupMessages<M extends TurnMessage>(messages: M[]): GroupedItem<M>[] {
  const grouping = emptyGrouping<M>()
  groupInto(grouping, messages, 0, messages.length)
  return finishGrouping(grouping)
}

export function finishGrouping<M extends TurnMessage>(grouping: Grouping<M>): GroupedItem<M>[] {
  flushActivity(grouping)
  return grouping.items
}

function openOrGrowCard<M extends TurnMessage>(grouping: Grouping<M>, kind: CardGroupKind, msg: M): void {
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

function flushActivity<M extends TurnMessage>(grouping: Grouping<M>): void {
  const { activity } = grouping
  if (activity.length === 0) return
  const tools = activity.filter((message) => message.role === 'tool')
  if (tools.length > 0) grouping.items.push({ kind: 'tool-group', messages: tools, steps: activity })
  else for (const message of activity) grouping.items.push({ kind: 'thought', message })
  grouping.activity = []
}

export function answerKind(message: TurnMessage): 'question' | 'continue-host-answer' | null {
  if (message.questionAnswer) return continueHostOutcome(message.questionAnswer.answers) ? 'continue-host-answer' : 'question'
  return message.role === 'tool' && isQuestionTool(message.toolName) && message.toolStatus !== 'running' ? 'question' : null
}

const ANSWER_KINDS: ReadonlySet<GroupedItem['kind']> = new Set(['question', 'secret-receipt', 'continue-host-answer'])

function appendReply<M extends TurnMessage>(items: GroupedItem<M>[], message: M): void {
  const parts = browserCompletionParts(message.content)
  if (!parts) items.push({ kind: 'assistant', message })
  else for (const part of parts) items.push({ ...part, message })
}

export function groupInto<M extends TurnMessage>(grouping: Grouping<M>, messages: M[], start: number, end: number): void {
  const result = grouping.items
  for (let i = start; i < end; i++) {
    const msg = messages[i]!
    const answer = answerKind(msg)
    if (msg.role === 'system' && msg.thoughts?.length) {
      grouping.activity.push(msg)
    } else if (msg.activity?.kind === 'mcp_app') {
      flushActivity(grouping)
      result.push({ kind: 'mcp-app', message: msg })
    } else if (answer) {
      flushActivity(grouping)
      result.push({ kind: answer, message: msg })
    } else if (msg.role === 'tool' && isSecretTool(msg.toolName) && msg.secretOutcomes) {
      flushActivity(grouping)
      result.push({ kind: 'secret-receipt', message: msg })
    } else if (msg.role === 'tool' && orchestrationToolOf(msg.toolName) !== null && msg.toolStatus !== 'error') {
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
      if (msg.thoughts?.length) grouping.activity.push(msg)
      if (grouping.activity.length > 0 && isBlankAssistant(msg)) continue
      flushActivity(grouping)
      if (opensTurn(msg)) grouping.cards.clear()
      if (msg.browserSnapshot) {
        result.push({ kind: 'browser-snapshot', messages: [msg] })
        continue
      }
      if (msg.workRef && !msg.artifact) {
        openOrGrowCard(grouping, 'document', msg)
        continue
      }
      if (msg.artifact?.kind === 'html' && !!msg.workRef?.workId) {
        openOrGrowCard(grouping, 'artifact-group', msg)
        continue
      }
      if (msg.role === 'user' && isAgentNotice(msg.content)) result.push({ kind: 'system', message: msg })
      else if (msg.role === 'user') result.push({ kind: 'user', message: msg })
      else if (msg.role === 'assistant' && isNoReplyNotice(msg.content)) result.push({ kind: 'system', message: msg })
      else if (msg.automationRef) result.push({ kind: 'automation', message: msg })
      else if (msg.taskRef) result.push({ kind: 'task', message: msg })
      else if (msg.browserRecording) result.push({ kind: 'browser-recording', message: msg })
      else if (msg.artifact) result.push({ kind: 'artifact', message: msg })
      else if (msg.reviewGuideRef) result.push({ kind: 'review-guide', message: msg })
      else if (msg.role === 'assistant') appendReply(result, msg)
      else if (msg.role === 'plan') result.push({ kind: 'plan', message: msg })
      else result.push({ kind: 'system', message: msg })
    }
  }
}

function isBlankAssistant(msg: TurnMessage): boolean {
  if (msg.role !== 'assistant' || msg.content.trim()) return false
  return !(msg.automationRef || msg.taskRef || msg.browserRecording || msg.browserSnapshot
    || msg.artifact || msg.workRef || msg.reviewGuideRef)
}

function opensTurn(message: TurnMessage): boolean {
  if (message.role === 'user') return !isAgentNotice(message.content)
  return opensRelayTurn(message) || messageDividesThread(message)
}

// A report from sessions started in the turn above continues that turn, so the answer follows the request that asked for it.
function opensRelayTurn(message: TurnMessage): boolean {
  return !!message.relay && !message.relayJoinsTurn
}

export function itemKey(item: GroupedItem<TurnMessage>): string {
  if (item.kind === 'browser-completion') return `bc-${item.start}-${item.message.id}`
  if (item.kind === 'assistant' && item.end !== undefined) return `reply-${item.end}-${item.message.id}`
  if (item.kind === 'tool-group') return `tg-${item.messages[0]!.id}`
  if (item.kind === 'subagent-group') return `sg-${item.messages[0]!.id}`
  if (item.kind === 'agent-conversation-group') return `ag-${item.messages[0]!.id}`
  if (item.kind === 'browser-snapshot') return `bs-${item.messages[0]!.id}`
  if (item.kind === 'document') return `ds-${item.messages[0]!.id}`
  if (item.kind === 'artifact-group') return `ar-${item.messages[0]!.id}`
  if (item.kind === 'thought') return `th-${item.message.id}`
  return item.message.id
}

export function hasVisibleTurnBody(turn: Turn<TurnMessage>): boolean {
  return turn.body.some((item) => {
    if (item.kind === 'assistant') return !!item.message.content.trim()
    if (item.kind === 'tool-group' || item.kind === 'subagent-group' || item.kind === 'document')
      return item.messages.length > 0
    return true
  })
}

export type TurnEnd = {
  kind: 'stopped' | 'failed' | 'no-reply'
  cause: string
  detail: string
  timestamp: number
  by?: User
  byAgent?: { sessionId: string; title?: string }
}

export type Turn<M extends TurnMessage = Message> = {
  id: string
  lead: GroupedItem<M> | null
  body: GroupedItem<M>[]
  visibleWhenCollapsed: GroupedItem<M>[]
  tail: GroupedItem<M>[]
  images: M[]
  tools: M[]
  live: boolean
  end: TurnEnd | null
  startedAt: number
}

const ERROR_RE = /^Error:\s*/
const DEAD_RE = /^Session (ended unexpectedly|stopped responding)/

function shortCause(text: string): string {
  const first = text.split('\n').map((line) => line.trim()).find(Boolean) ?? ''
  return first.length > 64 ? `${cutText(first, 61)}…` : first
}

function turnEndFor(message: TurnMessage): TurnEnd | null {
  const content = message.content.trim()
  if (isNoReplyNotice(content)) {
    return { kind: 'no-reply', cause: '', detail: '', timestamp: message.timestamp }
  }
  if (isAgentNotice(content)) {
    const text = content.replace(/^\[/, '').replace(/\]$/, '')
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

function echoesEnd(item: GroupedItem<TurnMessage>, end: TurnEnd | null): boolean {
  if (end?.kind !== 'failed') return false
  const text = item.kind === 'assistant' ? item.message.content : null
  return text !== null && text.trim() === end.detail
}

function isStopActivity(item: GroupedItem<TurnMessage>): boolean {
  return item.kind === 'system' && item.message.activity?.kind === 'stopped'
}

function endNamingStopper(end: TurnEnd | null, stop: Activity): TurnEnd {
  const named = end ?? { kind: 'stopped', cause: '', detail: '', timestamp: stop.at }
  if (named.kind === 'stopped' && stop.by.kind === 'user') named.by = stop.by.user
  if (named.kind === 'stopped' && stop.by.kind === 'agent') named.byAgent = stop.by.title ? { sessionId: stop.by.sessionId, title: stop.by.title } : { sessionId: stop.by.sessionId }
  return named
}

function lastStopActivity(body: GroupedItem<TurnMessage>[]): Activity | undefined {
  for (let index = body.length - 1; index >= 0; index--) {
    const item = body[index]!
    if (item.kind === 'system' && item.message.activity?.kind === 'stopped') return item.message.activity
  }
  return undefined
}

function isDivider(item: GroupedItem<TurnMessage>): boolean {
  return item.kind === 'system' && messageDividesThread(item.message)
}

function isRelay(item: GroupedItem<TurnMessage>): boolean {
  return item.kind === 'system' && opensRelayTurn(item.message)
}

export function isRelayTurn(turn: Turn<TurnMessage>): boolean {
  return !!turn.lead && isRelay(turn.lead)
}

function isSessionNews(item: GroupedItem<TurnMessage>): boolean {
  return item.kind === 'system' && (!!item.message.activity || !turnEndFor(item.message))
}

function messageDividesThread(message: TurnMessage): boolean {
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
  'review-guide',
  'browser-recording',
  'plan',
])

function isToolActivity(item: GroupedItem<TurnMessage> | undefined): boolean {
  return item?.kind === 'tool-group' || item?.kind === 'browser-completion'
}

function isWorktreeOffer(item: GroupedItem<TurnMessage>): boolean {
  return item.kind === 'system' && item.message.activity?.kind === 'worktree_offered'
}

function hasRunningSubagent(item: GroupedItem<TurnMessage>): boolean {
  return item.kind === 'subagent-group' && item.messages.some((message) => message.toolStatus === 'running')
}

export function buildTurns<M extends TurnMessage>(items: GroupedItem<M>[], opts: { running: boolean }): Turn<M>[] {
  const bodies: GroupedItem<M>[][] = []
  const turns: Turn<M>[] = []

  const open = (lead: GroupedItem<M> | null, id: string) => {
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
      open(item, itemKey(item))
      continue
    }
    if (item.kind === 'user' || isDivider(item) || isRelay(item)) {
      open(item, itemKey(item))
      continue
    }
    if (turns.length === 0 || turns[turns.length - 1]!.lead?.kind === 'task') {
      open(null, `turn-head-${itemKey(item)}`)
    }
    bodies[bodies.length - 1]!.push(item)
  }

  if (opts.running) {
    for (let i = turns.length - 1; i >= 0; i--) {
      turns[i]!.live = true
      const lead = turns[i]!.lead
      if (lead?.kind !== 'user' || lead.message.delivery !== 'steer') break
    }
  }

  for (let i = 0; i < turns.length; i++) {
    const turn = turns[i]!
    const isLive = turn.live
    const stop = lastStopActivity(bodies[i]!)
    const body = bodies[i]!.filter((item) => {
      if (item.kind === 'browser-snapshot') {
        turn.images.push(...item.messages)
        return false
      }
      if ('message' in item && item.message.artifact?.kind === 'image') {
        turn.images.push(item.message)
        return false
      }
      if (item.kind === 'assistant' && turn.images.at(-1) !== item.message) turn.images.push(item.message)
      return !stop || !isStopActivity(item)
    })

    for (const item of body) {
      if (item.kind === 'tool-group' || item.kind === 'subagent-group') {
        turn.tools.push(...item.messages)
      }
      if (ANSWER_KINDS.has(item.kind) && 'message' in item) turn.tools.push(item.message)
    }

    let newsStart = body.length
    while (newsStart > 0 && isSessionNews(body[newsStart - 1]!)) newsStart--
    const last = body[newsStart - 1]
    const endIndex = last?.kind === 'system' && turnEndFor(last.message) ? newsStart - 1 : -1
    if (endIndex >= 0 && last?.kind === 'system') turn.end = turnEndFor(last.message)
    if (stop) turn.end = endNamingStopper(turn.end, stop)

    const outputEnd = endIndex >= 0 ? endIndex : newsStart
    let tailStart = outputEnd
    while (tailStart > 0 && OUTPUT_KINDS.has(body[tailStart - 1]!.kind)) tailStart--

    let replyBeforeTools: GroupedItem<M> | undefined
    if (!isLive && tailStart === outputEnd && (!turn.end || turn.end.kind === 'failed')) {
      let index = outputEnd - 1
      while (isToolActivity(body[index])) index--
      if (body[index]?.kind === 'assistant') replyBeforeTools = body[index]!
    }
    const cut = isLive ? body.length : tailStart
    for (let j = 0; j < body.length; j++) {
      if (j === endIndex) continue
      const item = body[j]!
      if (endIndex >= 0 && item.kind === 'system' && turnEndFor(item.message)) continue
      if (echoesEnd(item, turn.end)) continue
      if (j < cut) {
        turn.body.push(item)
        if (item === replyBeforeTools || COLLAPSE_EXCLUDED_KINDS.has(item.kind) || hasRunningSubagent(item) || isWorktreeOffer(item)) {
          turn.visibleWhenCollapsed.push(item)
        }
      } else {
        turn.tail.push(item)
      }
    }

    const lead = turn.lead
    turn.startedAt =
      lead && (lead.kind === 'user' || lead.kind === 'system' || lead.kind === 'task')
        ? lead.message.timestamp
        : firstTimestamp(body)
  }

  return turns
}

export function opensSegment(msg: TurnMessage): boolean {
  if (msg.questionAnswer || msg.role === 'tool' || msg.agentConversationRef || msg.thoughts?.length) return false
  if (!opensTurn(msg) || msg.browserSnapshot || (msg.workRef && !msg.artifact)) return false
  if (msg.role === 'user') return true
  if (msg.role === 'assistant') return isNoReplyNotice(msg.content)
  return !(msg.automationRef || msg.taskRef || msg.browserRecording || msg.artifact
    || msg.reviewGuideRef || msg.role === 'plan')
}

export function withoutProviderRoundTrips<M extends Pick<Message, 'activity'>>(messages: M[]): M[] {
  let cancelled: Set<M> | null = null
  const openSwitches: M[] = []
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

export function runContinuesBefore(items: GroupedItem<TurnMessage>[]): boolean {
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

function sameGroupedItem(prior: GroupedItem, fresh: GroupedItem): boolean {
  if (prior.kind !== fresh.kind) return false
  if (prior.kind === 'assistant' && fresh.kind === 'assistant' && prior.start !== fresh.start) return false
  if (prior.kind === 'browser-completion' && fresh.kind === 'browser-completion' && prior.title !== fresh.title) return false
  if ('message' in prior) return 'message' in fresh && prior.message === fresh.message
  if ('steps' in prior) return 'steps' in fresh && sameMembers(prior.steps, fresh.steps)
  return 'messages' in fresh && sameMembers(prior.messages, fresh.messages)
}

export function reuseGroupedItems(next: GroupedItem[], previous: GroupedItem[]): GroupedItem[] {
  if (previous.length === 0) return next
  const previousByKey = new Map<string, GroupedItem>()
  for (const item of previous) previousByKey.set(itemKey(item), item)
  let unchanged = next.length === previous.length
  for (let i = 0; i < next.length; i++) {
    const fresh = next[i]!
    const prior = previousByKey.get(itemKey(fresh))
    if (prior && sameGroupedItem(prior, fresh)) next[i] = prior
    if (next[i] !== previous[i]) unchanged = false
  }
  return unchanged ? previous : next
}

export function shouldAnimateTurnEntry(turn: Turn<TurnMessage>, index: number, count: number): boolean {
  return turn.live && index >= Math.max(0, count - 2)
}

function firstTimestamp(items: GroupedItem<TurnMessage>[]): number {
  for (const item of items) {
    if (
      item.kind === 'tool-group' ||
      item.kind === 'subagent-group' ||
      item.kind === 'agent-conversation-group' ||
      item.kind === 'browser-snapshot' ||
      item.kind === 'document' ||
      item.kind === 'artifact-group'
    )
      return item.messages[0]!.timestamp
    return item.message.timestamp
  }
  return 0
}

export function runIsLive(status: SessionStatus | undefined): boolean {
  return (
    status === 'running' ||
    status === 'connecting' ||
    status === 'awaiting_input' ||
    status === 'awaiting_plan'
  )
}

export function visibleTurnBody<M extends TurnMessage>(turn: Turn<M>, toolCallsShown: boolean): GroupedItem<M>[] {
  return toolCallsShown ? turn.body : turn.body.filter((item) => !isToolActivity(item))
}

export function needsLiveRow(turn: Turn<TurnMessage>, toolCallsShown = true): boolean {
  if (toolCallsShown && turn.tools.some((tool) => tool.toolStatus === 'running' && !tool.subMessages)) return false
  const last = toolCallsShown
    ? turn.body[turn.body.length - 1]
    : turn.body.findLast((item) => !isToolActivity(item))
  if (last?.kind === 'subagent-group') {
    return !last.messages.some((message) => message.toolStatus === 'running')
  }
  return last?.kind !== 'tool-group' && last?.kind !== 'agent-conversation-group'
}

export function turnDurationMs(turn: Turn<TurnMessage>): number | null {
  if (!turn.startedAt) return null
  let end = turn.end?.timestamp ?? -Infinity
  for (const tool of turn.tools) {
    if (tool.toolCompletedAt) end = Math.max(end, tool.toolCompletedAt)
    end = Math.max(end, tool.timestamp)
  }
  for (const items of [turn.body, turn.tail]) {
    for (const item of items) {
      if (item.kind === 'browser-snapshot' || item.kind === 'document' || item.kind === 'artifact-group') {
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
