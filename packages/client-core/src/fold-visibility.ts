import { solusAgentToolName } from '@solus/contracts/agent-tools'
import type { GroupedItem, TurnMessage } from './conversation-turns'
import { turnEndFor } from './turn-end'

const RICH_STRUCTURE = /(?:^#{1,6}\s+\S|^```|^\|.+\|\s*$)/m
const LIST_ITEM = /^\s*(?:[-*+]|\d+\.)\s+\S/gm
const SHOWN_MEDIA = /!\[|<(?:img|video|audio|svg)\b|work:\/\/embed|```html/i
const NARRATION_START = /^(?:now )?(?:let me|i(?:['’]ll| will| am|['’]m) (?:now |going to )?(?:check|read|look|inspect|run|search|edit|update|fix|test|verify|start|open|create|write|build|investigate|fetch|pull|push|commit|wait|watch|review|compare|trace|find|grep|scan|query|continue|proceed|try|clean|kill|stop)|i(?:['’]m| am) (?:now |still |currently )?(?:checking|reading|looking|inspecting|running|searching|editing|updating|fixing|testing|verifying|starting|opening|creating|writing|building|investigating|fetching|pulling|pushing|committing|waiting|watching|reviewing|comparing|tracing|finding|grepping|scanning|querying|continuing|proceeding|trying|cleaning|killing|stopping))\b/i
const ANSWER_START = /^(?:now )?let me\s+(?:just |briefly )?(?:take a (?:moment|second) to )?(?:know|be (?:clear|honest|direct|upfront|explicit)|summari[sz]e|explain|clarify|recap|answer|restate|reiterate)\b/i

const HOUSEKEEPING_TOOLS: ReadonlySet<string> = new Set([
  'watch_pull_request', 'link', 'unlink', 'background_wait', 'device_close', 'solus_session_organize', 'taskstop', 'manage_task',
])
const MAX_HOUSEKEEPING_TOOLS = 4
const MAX_WORK_AFTER_LONG_ANSWER = 1
const MIN_ANSWER_LENGTH = 180
const LONG_REPLY_LENGTH = 400
const SUBSTANTIVE_REPLY_LENGTH = 120

type Item = GroupedItem<TurnMessage>

export const CARD_KINDS: ReadonlySet<Item['kind']> = new Set<Item['kind']>([
  'mcp-app', 'artifact', 'artifact-group', 'automation', 'document', 'agent-conversation-group', 'review-guide', 'browser-recording', 'plan',
])
export const ANSWER_KINDS: ReadonlySet<Item['kind']> = new Set<Item['kind']>(['question', 'secret-receipt', 'continue-host-answer'])
const FINAL_REPORT_STATES: ReadonlySet<string> = new Set(['completed', 'failed', 'interrupted'])

function replyText(item: Item | undefined): string {
  return item?.kind === 'assistant' ? item.message.content.slice(item.start, item.end).trim() : ''
}

/** A watch update or a child report that woke the agent. */
export function isReport(item: Item): boolean {
  return item.kind === 'user' || (item.kind === 'system' && !!item.message.relay)
}

/** A child that asks or waits has not finished, so the reply to it is not an update that a later report replaces. */
export function isProgressReport(item: Item): boolean {
  return item.kind === 'system' && !!item.message.relay?.some((source) => !FINAL_REPORT_STATES.has(source.state))
}

function isBrief(text: string): boolean {
  return text.length < LONG_REPLY_LENGTH && !SHOWN_MEDIA.test(text)
}

function isSignOff(text: string): boolean {
  return text.length <= 260 && !RICH_STRUCTURE.test(text) && (text.match(LIST_ITEM)?.length ?? 0) < 2
}

function isNarration(text: string): boolean {
  return text.length < 320 && !text.includes('\n\n') && !RICH_STRUCTURE.test(text) && !text.match(LIST_ITEM)
    && NARRATION_START.test(text) && !ANSWER_START.test(text)
}

function isHousekeeping(message: TurnMessage): boolean {
  const name = message.toolName?.replace(/^solus\./, '')
  return !!name && HOUSEKEEPING_TOOLS.has(solusAgentToolName(name) ?? name.toLowerCase())
}

function isFailure(item: Item): boolean {
  if (item.kind === 'turn-end') return item.end.kind === 'failed'
  return item.kind === 'system' && !item.message.activity && !item.message.relay && turnEndFor(item.message)?.kind === 'failed'
}

function isCompaction(item: Item): boolean {
  return item.kind === 'system' && !!item.message.compaction
}

function workOf(item: Item): readonly TurnMessage[] {
  switch (item.kind) {
    case 'thought':
    case 'assistant':
      return []
    case 'turn-end':
      return item.end.kind === 'no-reply' ? [] : [item.message]
    case 'system':
      return isCompaction(item) || isFailure(item) || isReport(item) ? [item.message] : []
    default:
      return 'messages' in item ? item.messages : [item.message]
  }
}

/** The reply directly before `index`, or -1 when other work or an update comes between them. */
function replyBefore(items: readonly Item[], index: number, crossesSubagents: boolean): number {
  for (let at = index - 1; at >= 0; at--) {
    const item = items[at]!
    if (replyText(item)) return at
    if (isReport(item)) return -1
    if (crossesSubagents && (item.kind === 'subagent-group' || item.kind === 'agent-conversation-group')) continue
    if (workOf(item).length) return -1
  }
  return -1
}

/** The longer answer that the short reply at `signOff` only closed, or -1. Tools that wait or tidy up can sit between them. */
function answerBeforeSignOff(items: readonly Item[], signOff: number): number {
  const closing = replyText(items[signOff])
  if (!isSignOff(closing)) return -1
  let housekeeping = 0
  let work = 0
  for (let index = signOff - 1; index >= 0; index--) {
    const item = items[index]!
    if (ANSWER_KINDS.has(item.kind)) return -1
    if (item.kind === 'assistant') {
      const text = replyText(item)
      if (text.length < MIN_ANSWER_LENGTH) continue
      if (work > 0 && text.length < LONG_REPLY_LENGTH) return -1
      return text.length >= closing.length * 1.5 && !isNarration(text) ? index : -1
    }
    for (const message of workOf(item)) {
      if (isHousekeeping(message)) housekeeping += 1
      else work += 1
    }
    if (housekeeping > MAX_HOUSEKEEPING_TOOLS || work > MAX_WORK_AFTER_LONG_ANSWER) return -1
  }
  return -1
}

/** Brief replies to reports that a later run's reply replaced. The first reply after a prompt or an answered question never counts. */
function replacedUpdates(items: readonly Item[]): Set<number> {
  const replaced = new Set<number>()
  let earlierUpdates: number[] = []
  let runUpdates: number[] = []
  let isAnswered = false
  let isUpdate = false
  let hasReplied = false
  const endRun = () => {
    if (!hasReplied) return
    for (const index of earlierUpdates) replaced.add(index)
    earlierUpdates = runUpdates
    runUpdates = []
    hasReplied = false
  }
  for (const [index, item] of items.entries()) {
    const text = replyText(item)
    if (text) {
      isAnswered = hasReplied = true
      if (isUpdate && isBrief(text)) runUpdates.push(index)
    } else if (isReport(item)) {
      endRun()
      isUpdate = isAnswered
    } else if (item.kind === 'question') {
      isAnswered = isUpdate = hasReplied = false
      runUpdates = []
      earlierUpdates = []
    }
  }
  endRun()
  return replaced
}

function repliesInView(items: readonly Item[], lastReply: number, foldsUpdates: boolean): Set<number> {
  const kept = new Set<number>()
  let runReply = -1
  let isRepliedTo = false
  for (const [index, item] of items.entries()) {
    if (replyText(item)) {
      runReply = index
      isRepliedTo = false
    } else if (item.kind === 'question') {
      isRepliedTo = true
      kept.add(replyBefore(items, index, false))
    } else if (isReport(item) && foldsUpdates) {
      kept.add(answerBeforeSignOff(items, runReply))
      if (!isRepliedTo || !isBrief(replyText(items[runReply]))) kept.add(runReply)
      runReply = -1
    } else if (isReport(item)) {
      const reply = replyBefore(items, index, true)
      const text = replyText(items[reply])
      if (text.length >= SUBSTANTIVE_REPLY_LENGTH && !isNarration(text)) kept.add(reply)
    }
  }
  kept.add(answerBeforeSignOff(items, lastReply))
  if (foldsUpdates) for (const index of replacedUpdates(items)) kept.delete(index)
  return kept.add(lastReply)
}

export function isCard(item: Item): boolean {
  return CARD_KINDS.has(item.kind) || ANSWER_KINDS.has(item.kind)
    || (item.kind === 'subagent-group' && item.messages.some((message) => message.toolStatus === 'running'))
    || (item.kind === 'system' && item.message.activity?.kind === 'worktree_offered')
}

/** Work after the last reply folds with the rest, except agents and tools that failed or still run. */
function staysAfterReply(item: Item): boolean {
  if (item.kind === 'tool-group') return item.messages.some((message) => message.toolStatus !== 'completed')
  return item.kind === 'subagent-group'
}

/** A child that asks or waits starts a response of its own, and so does each report after it in the turn. */
function startsResponse(item: Item, isAfterProgress: boolean): boolean {
  return isProgressReport(item) || (isAfterProgress && item.kind === 'system' && !!item.message.relay)
}

/** The items of a settled turn that stay in view while its work is folded. */
export function itemsInView<M extends TurnMessage>(items: readonly GroupedItem<M>[], foldsUpdates: boolean): Set<GroupedItem<M>> {
  const shown = new Set<GroupedItem<M>>()
  let start = 0
  for (let end = 1; end <= items.length; end++) {
    if (end < items.length && !startsResponse(items[end]!, start > 0)) continue
    const segment = items.slice(start, end)
    const lastReply = segment.findLastIndex((item) => !!replyText(item))
    const lastCompaction = segment.findLastIndex(isCompaction)
    const replies = repliesInView(segment, lastReply, foldsUpdates)
    if (start > 0) shown.add(items[start]!)
    for (const [index, item] of segment.entries()) {
      if (replies.has(index) || index === lastCompaction || isCard(item) || isFailure(item)
        || (item.kind === 'turn-end' && item.end.kind === 'stopped')
        || (foldsUpdates && index > lastReply && isReport(item))
        || (lastReply >= 0 && index > lastReply && staysAfterReply(item))) shown.add(item)
    }
    start = end
  }
  const foldsWork = items.some((item) => CARD_KINDS.has(item.kind) || !(shown.has(item) || isCompaction(item)))
  return foldsWork ? shown : new Set(items)
}

/** The replies in view that ended a run: an update came between them and the next row in view. */
export function repliesBeforeUpdates<M extends TurnMessage>(items: readonly GroupedItem<M>[], shown: ReadonlySet<GroupedItem<M>>): Set<GroupedItem<M>> {
  const ended = new Set<GroupedItem<M>>()
  let reply: GroupedItem<M> | null = null
  for (const item of items) {
    if (reply && isReport(item)) ended.add(reply)
    if (shown.has(item)) reply = item.kind === 'assistant' ? item : null
  }
  return ended
}
