import { modelLabelFor } from '@solus/contracts/types'
import type { AgentConversationRef, AgentExchange, AgentExchangeStatus, AgentId, SessionMeta } from '@solus/contracts/types'
import { exchangeRequestText, replyWithoutUpdateMark, type ExchangeRequest } from '@solus/contracts/session-exchange'
import type { SessionExecution } from '@solus/contracts/session-execution'
import type { AgentActivity } from '@solus/contracts/agent-activity'
import { LOCAL_SERVER_ID } from '@solus/client-core/known-host'
import { hostCatalog } from '@solus/client-core/host-catalog'
import { itemKey, type GroupedItem } from '../../lib/turns'
import { resolveSessionLinkMeta } from '../../lib/session-link'
import { agentExecutionLink, plainDetail, type AgentLinkStatus, summarizeAgentLinks } from '../../lib/agent-link'

/** The card's single headline state — one treatment, one verb, no layout shift.
 *  `lost` is a message whose reply a host restart took; `limited` is a turn
 *  parked on its provider's rate limit, which resumes on its own. */
export type AgentConversationCardState = 'dispatching' | 'replying' | 'waiting' | 'limited' | 'children' | 'replied' | 'failed' | 'lost' | 'closed'

const OPEN_STATUSES = new Set<AgentExchangeStatus>(['dispatched', 'queued', 'running', 'awaiting_input', 'rate_limited', 'waiting_for_children', 'answered'])

/** A start_sessions card before its provider started — nothing to open, track or
 *  interrupt yet. */
export function isPendingAgent(ref: AgentConversationRef): boolean {
  return ref.starting === true
}

/**
 * The card's state, read off its last exchange: the host's orchestrator says
 * where every exchange stands, live or stamped on the history page it served.
 */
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

/** What the card's last exchange is waiting on a person for, if it is waiting. */
export function pendingRequest(ref: AgentConversationRef): ExchangeRequest | null {
  const last = ref.exchanges[ref.exchanges.length - 1]
  return last?.status === 'awaiting_input' ? last.request ?? null : null
}

/** Stop is available while a run is active and does not wait for a person. */
export function canStopAgentConversation(execution: SessionExecution | undefined): boolean {
  if (!execution?.current || execution.hasPendingQuestion || execution.awaitingApproval) return false
  return execution.current.phase !== 'awaiting_input' && execution.current.phase !== 'awaiting_plan'
}

/** The task the other session works on, as its latest report named it. */
export function cardTaskId(ref: AgentConversationRef): string | undefined {
  return ref.exchanges.findLast((exchange) => exchange.issueId)?.issueId
}

/** When a card parked on a rate limit resumes, if its provider said. */
export function rateLimitedUntil(ref: AgentConversationRef): number | undefined {
  const last = ref.exchanges[ref.exchanges.length - 1]
  return last?.status === 'rate_limited' ? last.rateLimitedUntil : undefined
}

/** This agent has been asked something and hasn't answered yet — including a
 *  pause where it is waiting on the user, which still leaves the turn owed a
 *  reply. Deliberately status-free: it reads the exchange the transcript
 *  already carries, so it holds for a turn whose live feed hasn't landed. */
export function isAwaitingReply(ref: AgentConversationRef): boolean {
  if (ref.closedByAgent) return false
  const last = ref.exchanges[ref.exchanges.length - 1]
  if (!last || last.reply) return false
  return OPEN_STATUSES.has(last.status)
}

/** The agent sessions this turn has asked and not yet heard back from. */
export interface AwaitedAgents {
  /** Sessions that wait on a person: a question, a permission, or a plan. */
  needYou: number
  /** The other sessions, still working. Each session counts once, however
   *  many messages this turn sent it. */
  working: number
  /** The transcript item (`itemKey`) to scroll to: the first card that needs
   *  you, else the first card that waits. */
  firstItemKey: string
}

/** Agent sessions this turn has asked and not yet heard back from. While the
 *  parent has no tool running, this — not "planning the next step" — is what
 *  it is actually doing. Null when none waits. */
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

/** One sentence, as every activity row says: count the sessions, never name
 *  their provider (two Claude Code sessions read as one "Claude Code"). "In
 *  the background" says what a hint after it used to: the session is idle
 *  and takes a new message. A session that waits on you goes first, because
 *  only you can move it; that is a still state, so it takes no ellipsis. */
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

// ─── Messages ───

/** The rendered unit. An exchange is a prompt and its answer; the card draws
 *  each as its own labelled block, both left-aligned, so attribution is carried
 *  by words rather than by alignment. */
export interface AgentMessage {
  key: string
  from: 'you' | 'agent'
  kind: 'prompt' | 'reply' | 'question'
  text: string
  /** The agent's reply slot before any of it has landed — the typing indicator. */
  pending: boolean
}

/** Flattens the exchange list into the message stream the card reads. A pending
 *  message is always emitted for an unsettled tail; the card drops it once the
 *  exchange stops being live, so a lost settle reads as a quiet fact rather
 *  than dots that never stop. */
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
  // Request then answer then reply are one exchange, so an answered pause keeps
  // both halves rather than collapsing to whichever came last.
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
  // One pending slot at most, and never beside an unanswered question — the
  // question IS what the exchange is doing right now.
  if (exchange.status === 'dispatched' || exchange.status === 'queued' || exchange.status === 'running' || exchange.status === 'waiting_for_children' || exchange.status === 'answered' || (exchange.status === 'awaiting_input' && !asked.length)) {
    return [...asked, ...answered, { key: replyKey, from: 'agent', kind: 'reply', text: '', pending: true }]
  }
  // Failed or interrupted with nothing said: the header carries the cause, so
  // an empty block here would only repeat it.
  return [...asked, ...answered]
}

// ─── Identity ───

/** Colour is identity, and only the remote side has one. Assigned by dispatch
 *  order rather than by vendor, so two Codex sessions in one turn are still
 *  told apart. chart-2 (needs you) and destructive (failed) are states, never
 *  identities, so neither appears here. */
const AGENT_ACCENTS = ['var(--chart-4)', 'var(--primary)', 'var(--chart-5)', 'var(--chart-3)']

export function agentAccent(index: number): string {
  return AGENT_ACCENTS[((index % AGENT_ACCENTS.length) + AGENT_ACCENTS.length) % AGENT_ACCENTS.length]
}

// ─── Numbers, provenance, navigation ───

/** '8s' under a minute, '1m 04s' beyond — the header's tabular column. */
export function formatAgentConversationDuration(ms: number): string {
  const totalSeconds = Math.max(0, Math.round(ms / 1000))
  const minutes = Math.floor(totalSeconds / 60)
  const seconds = totalSeconds % 60
  return minutes > 0 ? `${minutes}m ${String(seconds).padStart(2, '0')}s` : `${seconds}s`
}

/** Host segment of the provenance line. Local sessions omit it — the host is
 *  only a fact worth stating when it differs from where the user is. */
export function hostLabelFor(serverId: string | undefined): string | null {
  if (!serverId || serverId === LOCAL_SERVER_ID) return null
  return hostCatalog.find(serverId)?.label ?? null
}

/** `host · model effort` — provenance on demand only: this lives in the ⋯ menu,
 *  never in the resting card. */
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

/** Resume the other agent in a tab. The index knows where it really lives, the ref's cwd is the fallback so a
 *  cross-project session still lands in the right directory.
 *
 *  `split` opens it beside this conversation and leaves focus where it is, so a
 *  live exchange stays watchable while the other side is read — which is why it
 *  resumes in the background first. */
export async function openAgentSession(
  ref: Pick<AgentConversationRef, 'sessionId' | 'cwd' | 'origin'>,
  provider: AgentId,
  sourceServerId: string | undefined,
  /** The conversation the card is in. */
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
  // A session this conversation started nests under it, also when its host does not name its starter.
  const parentSessionId = ref.origin === 'created' ? callerSessionId : undefined
  const tabId = await opener.resume(meta, { background: Boolean(options.split || options.background), parentSessionId })
  if (options.split) opener.openInSplit(tabId)
}

/** Display title: the session's name (typed, given by its starter, or
 *  generated) wins, then the CLI slug once the indexer has it. */
export function agentConversationTitle(ref: AgentConversationRef, meta: SessionMeta | undefined): string {
  return meta?.customTitle || meta?.slug || ref.title
}

/** Present the agent's saved execution. The exchange still supplies its reply and actions. */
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
  // The reply's first line is marked for this conversation's thread; the card shows it as a plain sentence.
  const detail = link.standing === 'done' ? plainDetail(replyWithoutUpdateMark(ref.exchanges.at(-1)?.reply ?? '')) : ''
  return { ...link, detail }
}

// ─── Group ───

/** What a person must decide in the card itself: a question, a permission,
 *  or a plan that holds the other agent's turn open. */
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
