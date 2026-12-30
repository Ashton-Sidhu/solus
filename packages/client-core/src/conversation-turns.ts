import { isQuestionTool } from '@solus/contracts/question-history'
import { isSecretTool } from '@solus/contracts/secret-request'
import { continueHostOutcome } from '@solus/contracts/session-continuation'
import type { Activity } from '@solus/contracts/activity'
import type { Message, SessionStatus } from '@solus/contracts/types'
import { browserCompletionParts, type ReplyPart } from './browser-completion'
import { isAgentNotice, isNoReplyNotice, dividesThread } from './conversation-notices'
import { ANSWER_KINDS, CARD_KINDS, isCard, itemsInView } from './fold-visibility'
import { turnEndFor, type TurnEnd } from './turn-end'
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
  | { kind: 'turn-end'; message: M; end: TurnEnd }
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

export type { TurnEnd }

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
  endMessage?: M
  startedAt: number
  parts?: Turn<M>[]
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
  if (named.kind === 'stopped' && stop.by.kind === 'agent') named.byAgent = stop.by
  return named
}

function lastStopMessage<M extends TurnMessage>(body: GroupedItem<M>[]): M | undefined {
  const stop = body.findLast(isStopActivity)
  return stop?.kind === 'system' ? stop.message : undefined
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

function isToolActivity(item: GroupedItem<TurnMessage> | undefined): boolean {
  return item?.kind === 'tool-group' || item?.kind === 'browser-completion'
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
    const stopMessage = lastStopMessage(bodies[i]!)
    const stop = stopMessage?.activity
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
    if (endIndex >= 0 && last?.kind === 'system') {
      turn.end = turnEndFor(last.message)
      turn.endMessage = last.message
    }
    if (stop) {
      turn.end = endNamingStopper(turn.end, stop)
      turn.endMessage ??= stopMessage
    }

    const newsCount = body.length - newsStart
    const items = body.filter((item, index) => index !== endIndex && !echoesEnd(item, turn.end)
      && !(endIndex >= 0 && item.kind === 'system' && turnEndFor(item.message)))
    const outputEnd = items.length - newsCount
    const cut = isLive ? items.length : items[outputEnd - 1]?.kind === 'assistant' ? outputEnd - 1 : outputEnd
    turn.body = items.slice(0, cut)
    turn.tail = items.slice(cut)
    const inView = isLive ? null : itemsInView(items, false)
    turn.visibleWhenCollapsed = turn.body.filter((item) => inView ? inView.has(item) : isCard(item))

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

/** Whether a settled turn has work behind its disclosure. A card stands for the tool that made it, so it counts while in view. */
export function hasFoldedWork(turn: Turn<TurnMessage>, activity: readonly GroupedItem<TurnMessage>[] = turn.body): boolean {
  return activity.some((item) => !turn.visibleWhenCollapsed.includes(item) || CARD_KINDS.has(item.kind))
}

/** The stop of the run that opened a turn. A stopped update that joined it does not count. */
export function turnStop(turn: Turn<TurnMessage>): TurnEnd | null {
  return stopOf(turn.parts?.[0] ?? turn)
}

/** The stop to name when a fold hides the rows of every stop in the turn. */
export function foldedStop(turn: Turn<TurnMessage>): TurnEnd | null {
  return turnStop(turn) ?? stopOf(turn.parts?.findLast(stopOf) ?? turn)
}

function stopOf(turn: Turn<TurnMessage>): TurnEnd | null {
  return turn.end?.kind === 'stopped' ? turn.end : null
}

/** A failed or stopped turn keeps its work open until a newer turn starts. */
export function opensByDefault(turn: Turn<TurnMessage>, isLast: boolean): boolean {
  return isLast && (turn.end?.kind === 'failed' || turn.end?.kind === 'stopped') && hasFoldedWork(turn)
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
  if (turn.parts) return turn.parts.reduce((total, part) => total + (partDurationMs(part) ?? 0), 0) || null
  return partDurationMs(turn)
}

function partDurationMs(turn: Turn<TurnMessage>): number | null {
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
