import { modelLabelFor } from '@solus/contracts/types'
import type { AgentConversationRef, AgentExchange, AgentExchangeStatus, AgentId, Message, SessionMeta } from '@solus/contracts/types'
import { exchangeRequestText, replyWithoutUpdateMark, type ExchangeRequest } from '@solus/contracts/session-exchange'
import type { SessionExecution } from '@solus/contracts/session-execution'
import type { AgentActivity } from '@solus/contracts/agent-activity'
import { LOCAL_SERVER_ID } from '@solus/client-core/known-host'
import { hostCatalog } from '@solus/client-core/host-catalog'
import { itemKey, type GroupedItem } from '../../lib/turns'
import { resolveSessionLinkMeta } from '../../lib/session-link'
import { agentExecutionLink, plainDetail, type AgentLinkStatus, summarizeAgentLinks } from '../../lib/agent-link'

export type AgentConversationCardState = 'dispatching' | 'replying' | 'waiting' | 'limited' | 'children' | 'replied' | 'failed' | 'lost' | 'closed'

const OPEN_STATUSES = new Set<AgentExchangeStatus>(['dispatched', 'queued', 'running', 'awaiting_input', 'rate_limited', 'waiting_for_children', 'answered'])

export function isPendingAgent(ref: AgentConversationRef): boolean {
  return ref.starting === true
}

export function agentConversationCardState(ref: AgentConversationRef): AgentConversationCardState {
  if (ref.closedByAgent) return 'closed'
  const last = ref.exchanges[ref.exchanges.length - 1]
  if (!last) return 'dispatching'
  switch (last.status) {
    case 'dispatched':
    case 'queued':
      return 'dispatching'
    case 'running':
    case 'answered':
      return 'replying'
    case 'waiting_for_children':
      return 'children'
    case 'awaiting_input':
      return 'waiting'
    case 'rate_limited':
      return 'limited'
    case 'failed':
      return 'failed'
    case 'lost':
      return 'lost'
    case 'done':
    case 'interrupted':
      return 'replied'
  }
}

export function pendingRequest(ref: AgentConversationRef): ExchangeRequest | null {
  const last = ref.exchanges[ref.exchanges.length - 1]
  return last?.status === 'awaiting_input' ? last.request ?? null : null
}

export interface ChildRequest {
  key: string
  ref: AgentConversationRef
  request: ExchangeRequest
  blocking: boolean
}

export function childAskLabel(ref: AgentConversationRef): string | null {
  if (pendingRequest(ref)) return 'Waiting for your answer'
  const last = ref.exchanges[ref.exchanges.length - 1]
  return last && OPEN_STATUSES.has(last.status) && last.questions?.length ? 'Asked you a question' : null
}

export function childRequests(messages: readonly Message[]): ChildRequest[] {
  const requests: ChildRequest[] = []
  for (const message of messages) {
    const ref = message.agentConversationRef
    if (!ref || ref.closedByAgent) continue
    const last = ref.exchanges[ref.exchanges.length - 1]
    if (!last || !OPEN_STATUSES.has(last.status)) continue
    const blocking = pendingRequest(ref)
    if (blocking) requests.push({ key: `${last.messageId}:request`, ref, request: blocking, blocking: true })
    for (const question of last.questions ?? []) {
      requests.push({ key: `${last.messageId}:${question.questionId}`, ref, request: { kind: 'question', question }, blocking: false })
    }
  }
  return requests
}

export function canStopAgentConversation(execution: SessionExecution | undefined): boolean {
  if (!execution?.current || execution.hasPendingQuestion || execution.awaitingApproval) return false
  return execution.current.phase !== 'awaiting_input' && execution.current.phase !== 'awaiting_plan'
}

export function cardTaskId(ref: AgentConversationRef): string | undefined {
  return ref.exchanges.findLast((exchange) => exchange.issueId)?.issueId
}

export function rateLimitedUntil(ref: AgentConversationRef): number | undefined {
  const last = ref.exchanges[ref.exchanges.length - 1]
  return last?.status === 'rate_limited' ? last.rateLimitedUntil : undefined
}

export function isAwaitingReply(ref: AgentConversationRef): boolean {
  if (ref.closedByAgent) return false
  const last = ref.exchanges[ref.exchanges.length - 1]
  if (!last || last.reply) return false
  return OPEN_STATUSES.has(last.status)
}

export interface AwaitedAgents {
  needYou: number
  working: number
  firstItemKey: string
}

export function agentsAwaitingReply(items: GroupedItem[]): AwaitedAgents | null {
  const needYou = new Set<string>()
  const waiting = new Set<string>()
  let firstNeedsYouKey: string | null = null
  let firstWaitingKey: string | null = null
  for (const item of items) {
    if (item.kind !== 'agent-conversation-group') continue
    for (const message of item.messages) {
      const ref = message.agentConversationRef
      if (!ref || !isAwaitingReply(ref)) continue
      waiting.add(ref.sessionId)
      firstWaitingKey ??= itemKey(item)
      if (agentConversationCardState(ref) !== 'waiting') continue
      needYou.add(ref.sessionId)
      firstNeedsYouKey ??= itemKey(item)
    }
  }
  const firstItemKey = firstNeedsYouKey ?? firstWaitingKey
  return firstItemKey ? { needYou: needYou.size, working: waiting.size - needYou.size, firstItemKey } : null
}

export interface AwaitedAgent {
  sessionId: string
  title: string
  cardKey: string
  needsYou: boolean
}

export function awaitedAgents(items: GroupedItem[]): AwaitedAgent[] {
  const agents = new Map<string, AwaitedAgent>()
  for (const item of items) {
    if (item.kind !== 'agent-conversation-group') continue
    for (const message of item.messages) {
      const ref = message.agentConversationRef
      if (!ref || !isAwaitingReply(ref) || agents.has(ref.sessionId)) continue
      agents.set(ref.sessionId, { sessionId: ref.sessionId, title: ref.title, cardKey: itemKey(item), needsYou: agentConversationCardState(ref) === 'waiting' })
    }
  }
  return [...agents.values()]
}

export function waitingOnLabel({ needYou, working }: AwaitedAgents): string {
  const workingClause = working === 1 ? 'an agent is working' : `${working} agents are working`
  if (needYou === 0) return `${capitalize(workingClause)} in the background…`
  const asked = needYou === 1 ? 'An agent is waiting for your answer' : `${needYou} agents are waiting for your answer`
  if (working === 0) return asked
  return `${asked}, and ${working === 1 ? '1 more is' : `${working} more are`} working`
}

function capitalize(text: string): string {
  return `${text.charAt(0).toUpperCase()}${text.slice(1)}`
}


export interface AgentMessage {
  key: string
  from: 'you' | 'agent'
  kind: 'prompt' | 'reply' | 'question'
  text: string
  pending: boolean
}

export function agentMessages(ref: AgentConversationRef): AgentMessage[] {
  const messages: AgentMessage[] = []
  for (const exchange of ref.exchanges) {
    if (exchange.prompt) {
      messages.push({ key: `${exchange.messageId}:you`, from: 'you', kind: 'prompt', text: exchange.prompt, pending: false })
    }
    messages.push(...agentSideOf(exchange))
  }
  return messages
}

function agentSideOf(exchange: AgentExchange): AgentMessage[] {
  const key = `${exchange.messageId}:agent`
  const asked = exchange.request && (exchange.status === 'awaiting_input' || exchange.answers?.length)
    ? [{ key, from: 'agent' as const, kind: 'question' as const, text: exchangeRequestText(exchange.request), pending: false }]
    : []
  const answered = exchange.answers?.length
    ? [{ key: `${exchange.messageId}:answer`, from: 'you' as const, kind: 'prompt' as const, text: exchange.answers.join('\n'), pending: false }]
    : []
  const replyKey = `${exchange.messageId}:reply`
  if (exchange.reply) {
    return [...asked, ...answered, { key: replyKey, from: 'agent', kind: 'reply', text: exchange.reply, pending: false }]
  }
  if (exchange.status === 'dispatched' || exchange.status === 'queued' || exchange.status === 'running' || exchange.status === 'waiting_for_children' || exchange.status === 'answered' || (exchange.status === 'awaiting_input' && !asked.length)) {
    return [...asked, ...answered, { key: replyKey, from: 'agent', kind: 'reply', text: '', pending: true }]
  }
  return [...asked, ...answered]
}


const AGENT_ACCENTS = ['var(--chart-4)', 'var(--primary)', 'var(--chart-5)', 'var(--chart-3)']

export function agentAccent(index: number): string {
  return AGENT_ACCENTS[((index % AGENT_ACCENTS.length) + AGENT_ACCENTS.length) % AGENT_ACCENTS.length]
}


export function formatAgentConversationDuration(ms: number): string {
  const totalSeconds = Math.max(0, Math.round(ms / 1000))
  const minutes = Math.floor(totalSeconds / 60)
  const seconds = totalSeconds % 60
  return minutes > 0 ? `${minutes}m ${String(seconds).padStart(2, '0')}s` : `${seconds}s`
}

export function hostLabelFor(serverId: string | undefined): string | null {
  if (!serverId || serverId === LOCAL_SERVER_ID) return null
  return hostCatalog.find(serverId)?.label ?? null
}

export function provenanceLine(ref: AgentConversationRef, meta: SessionMeta | undefined, hostLabel: string | null): string {
  const model = modelLabelFor(meta?.provider ?? ref.provider, meta?.model ?? ref.model)
  const effort = meta?.reasoningEffort ?? ref.reasoningEffort
  return [
    hostLabel,
    model ? `${model}${effort ? ` ${effort}` : ''}` : null,
  ].filter(Boolean).join(' · ')
}

export interface AgentSessionOpener {
  resume: (meta: SessionMeta, opts?: { background?: boolean; parentSessionId?: string }) => Promise<string>
  openInSplit: (tabId: string) => void
}

export async function openAgentSession(
  ref: Pick<AgentConversationRef, 'sessionId' | 'cwd' | 'origin'>,
  provider: AgentId,
  sourceServerId: string | undefined,
  callerSessionId: string | undefined,
  opener: AgentSessionOpener,
  options: { split?: boolean; background?: boolean } = {},
): Promise<void> {
  const meta = await resolveSessionLinkMeta({
    provider,
    sessionId: ref.sessionId,
    serverId: null,
    cwd: ref.cwd,
  }, sourceServerId)
  const parentSessionId = ref.origin === 'created' ? callerSessionId : undefined
  const tabId = await opener.resume(meta, { background: Boolean(options.split || options.background), parentSessionId })
  if (options.split) opener.openInSplit(tabId)
}

export function agentConversationTitle(ref: AgentConversationRef, meta: SessionMeta | undefined): string {
  return meta?.customTitle || meta?.slug || ref.title
}

export function agentConversationLink(
  ref: AgentConversationRef,
  execution: SessionExecution | undefined,
  activity: AgentActivity | null,
): AgentLinkStatus & { detail: string } {
  if (!execution && isPendingAgent(ref)) {
    const state = agentConversationCardState(ref)
    if (state === 'failed' || state === 'lost') {
      return { standing: 'failed', mark: { kind: 'glyph', status: 'error' }, label: 'Failed', detail: 'Never started' }
    }
    return { standing: 'live', mark: { kind: 'dot', mark: 'starting' }, label: 'Starting', detail: '' }
  }
  const link = agentExecutionLink(execution, { activity })
  const detail = link.standing === 'done' ? plainDetail(replyWithoutUpdateMark(ref.exchanges.at(-1)?.reply ?? '')) : ''
  return { ...link, detail }
}


export function needsPersonDecision(ref: AgentConversationRef): boolean {
  return agentConversationCardState(ref) === 'waiting' && pendingRequest(ref) !== null
}

export function agentConversationGroupSummary(
  refs: readonly AgentConversationRef[],
  linkOf: (ref: AgentConversationRef) => AgentLinkStatus,
) {
  return {
    ...summarizeAgentLinks(refs.map(linkOf)),
    title: `${refs.length} agent${refs.length === 1 ? '' : 's'}`,
    needsPerson: refs.some(needsPersonDecision),
  }
}
