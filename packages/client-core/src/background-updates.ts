import { isRelayTurn, type GroupedItem, type Turn, type TurnMessage } from './conversation-turns'
import { isProgressReport, isReport, itemsInView } from './fold-visibility'
import { hostNoticeKind } from './host-notice'

interface TurnFacts {
  isWatchUpdate: boolean
  hasReport: boolean
  startedSessions: ReadonlySet<string>
}

const facts = new WeakMap<Turn<TurnMessage>, TurnFacts>()

function factsOf(turn: Turn<TurnMessage>): TurnFacts {
  let known = facts.get(turn)
  if (!known) {
    known = {
      isWatchUpdate: isWatchUpdate(turn),
      hasReport: turn.body.some(isReport) || turn.tail.some(isReport),
      startedSessions: new Set(turn.body.flatMap((item) => item.kind === 'agent-conversation-group'
        ? item.messages.flatMap((message) => message.agentConversationRef?.sessionId ?? []) : [])),
    }
    facts.set(turn, known)
  }
  return known
}

function isWatchUpdate(turn: Turn<TurnMessage>): boolean {
  if (turn.lead?.kind !== 'user' || turn.lead.message.sender) return false
  const notice = hostNoticeKind(turn.lead.message)
  return notice === 'pull-request-watch' || notice === 'resource-watch'
}

function endedEarly(turn: Turn<TurnMessage>): boolean {
  return turn.end?.kind === 'failed' || turn.end?.kind === 'stopped'
}

export function isRunTurn(turn: Turn<TurnMessage>): boolean {
  return turn.lead?.kind === 'user' || isRelayTurn(turn)
}

/** A child can finish after another prompt, so its report joins only the turns that started it. */
function reportsOnSessionsOf(group: readonly Turn<TurnMessage>[], turn: Turn<TurnMessage>): boolean {
  if (!isRelayTurn(turn) || turn.lead?.kind !== 'system' || isProgressReport(turn.lead)) return false
  return !!turn.lead.message.relay?.every((source) => group.some((part) => factsOf(part).startedSessions.has(source.sessionId)))
}

function continuesGroup(group: readonly Turn<TurnMessage>[], turn: Turn<TurnMessage>): boolean {
  if (turn.live || group.at(-1)!.live) return false
  const first = group[0]!
  if (!first.body.length && !first.tail.length && first.end?.kind !== 'failed') return false
  return factsOf(turn).isWatchUpdate || reportsOnSessionsOf(group, turn)
}

/** The runs before the last one in a group end inside it, so their failure or stop keeps its place there. */
function endItem<M extends TurnMessage>(turn: Turn<M>): GroupedItem<M>[] {
  return turn.end && turn.endMessage ? [{ kind: 'turn-end', message: turn.endMessage, end: turn.end }] : []
}

function mergeGroup<M extends TurnMessage>(parts: Turn<M>[]): Turn<M> {
  const first = parts[0]!
  const last = parts.at(-1)!
  const body: GroupedItem<M>[] = []
  const sessionNews = new Set<GroupedItem<M>>()
  for (const part of parts) {
    if (part !== first && part.lead) body.push(part.lead)
    for (const item of part.body) body.push(item)
    if (part === last) continue
    for (const item of part.tail) {
      body.push(item)
      if (item.kind === 'system' && item.message.activity) sessionNews.add(item)
    }
    for (const item of endItem(part)) body.push(item)
  }
  const failure = last !== first && last.end?.kind === 'failed' ? endItem(last) : []
  const tail = [...last.tail, ...failure]
  const inView = itemsInView([...body, ...tail], true)
  return {
    ...first,
    body,
    visibleWhenCollapsed: body.filter((item) => inView.has(item) || sessionNews.has(item)),
    tail,
    images: parts.flatMap((part) => part.images),
    tools: parts.flatMap((part) => part.tools),
    end: failure.length ? null : last.end,
    endMessage: failure.length ? undefined : last.endMessage,
    parts,
  }
}

/**
 * Joins the watch updates and child reports after a turn to that turn, so its work disclosure holds the updates that a newer reply replaced.
 * An update that failed or was stopped stays apart while it is the latest run. `hasLatest` tells whether `turns` reach the end of the conversation.
 */
export function createUpdateFolder<M extends TurnMessage>(): (turns: readonly Turn<M>[], hasLatest?: boolean) => Turn<M>[] {
  const merged = new WeakMap<Turn<M>, Turn<M>>()
  const fold = (parts: Turn<M>[]): Turn<M> => {
    const first = parts[0]!
    if (parts.length === 1 && (first.live || !factsOf(first).hasReport)) return first
    const held = merged.get(first)
    if (held?.parts?.length === parts.length && held.parts.every((part, index) => part === parts[index])) return held
    const turn = mergeGroup(parts)
    merged.set(first, turn)
    return turn
  }
  return (turns, hasLatest = true) => {
    const latest = hasLatest ? turns.findLast(isRunTurn) : undefined
    const groups: Turn<M>[][] = []
    for (const turn of turns) {
      const group = groups.at(-1)
      if (group && !(turn === latest && endedEarly(turn)) && continuesGroup(group, turn)) group.push(turn)
      else groups.push([turn])
    }
    return groups.map(fold)
  }
}

/** The turns whose changed files show: all of them when the work is open, else those whose reply is in view. */
export function turnsWithChangesInView<M extends TurnMessage>(turn: Turn<M>, isExpanded: boolean): Turn<M>[] {
  const { parts } = turn
  if (!parts) return [turn]
  if (isExpanded) return parts
  const shown = new Set(turn.visibleWhenCollapsed)
  return parts.filter((part) => part === parts.at(-1) || [...part.body, ...part.tail].some((item) => item.kind === 'assistant' && shown.has(item)))
}
