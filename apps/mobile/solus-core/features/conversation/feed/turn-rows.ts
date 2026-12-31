import { turnsWithChangesInView } from '@solus/client-core/background-updates'
import { snapshotInWindow } from '@solus/client-core/turn-snapshot'
import { turnArtifacts } from '@solus/client-core/session-artifact-chips'
import type { TurnSnapshot } from '@solus/contracts/git-types'
import type { SessionArtifact, WorkArtifact } from '@solus/contracts/session-artifacts'
import { foldedStop, hasFoldedWork, itemKey, needsLiveRow, opensByDefault, turnDurationMs, visibleTurnBody, type GroupedItem, type Turn, type TurnEnd } from '@solus/client-core/conversation-turns'
import { turnStopper } from '@solus/client-core/turn-end'
import type { UserId } from '@solus/contracts/user'
import type { FeedEntry } from './feed-entry'
import { isWorkLogRow, LIVE_ACTIVITY_ROW_KEY, sameRow, type FeedRow, type ToolCallVisibility, type TurnLink } from './feed-rows'

export type FeedTurn = Turn<FeedEntry>

export interface TurnResources {
  artifacts: readonly SessionArtifact[]
  snapshots: readonly TurnSnapshot[]
  latestOnly: boolean
  cloudTurn?: (promptId: string) => number | null
}

export interface TurnContext {
  readonly resources: TurnResources
  readonly nextPromptAt: number
  readonly nextStartedAt: number | null
  readonly sessionId: string
  readonly currentUserId: UserId | null
  readonly visibility: ToolCallVisibility
  readonly isLastTurn: boolean
  readonly isAwaitingInput: boolean
  readonly workingPromptId: string | null
  isOpen(key: string, fallback?: boolean): boolean
}

export function turnKeyOfPrompt(promptId: string): string {
  return `runless:${promptId}`
}

export function turnKey(turn: FeedTurn): string {
  return turn.lead?.kind === 'user' ? turnKeyOfPrompt(turn.id) : `leading-work:${turn.id}`
}

function appendToolRows(rows: FeedRow[], group: Extract<GroupedItem<FeedEntry>, { kind: 'tool-group' }>, context: TurnContext, active: boolean, live: boolean): void {
  const hideSuccessful = context.visibility === 'hideSuccessful'
  const tools = hideSuccessful ? group.messages.filter(tool => tool.toolStatus !== 'completed') : group.messages
  if (!tools.length) return
  const ids = tools.map(tool => tool.id)
  const steps = hideSuccessful ? group.steps.filter(step => step.role !== 'tool' || step.toolStatus !== 'completed') : group.steps
  const groupId = `work-group:${ids[0]}`
  const running = live ? tools.findLast(tool => tool.toolStatus === 'running') : undefined
  const latest = running ?? tools.at(-1)!
  const isShimmering = active && latest.toolStatus !== 'error'
  const key = isShimmering ? LIVE_ACTIVITY_ROW_KEY : `work-toggle:${groupId}`
  if (steps.length === 1) rows.push({ kind: 'tool', key, groupId, itemId: latest.id, isLive: isShimmering, continuesWorkLog: true })
  else {
    const isExpanded = context.isOpen(groupId)
    rows.push({
      kind: 'tool-group', key, groupId, itemIds: ids, isExpanded, liveItemId: active || running ? latest.id : null,
      hasFailure: tools.some(tool => tool.toolStatus === 'error'), isShimmering, continuesWorkLog: false,
    })
    if (isExpanded) rows.push({
      kind: 'tool-group-details', key: `work-details:${groupId}`, groupId, itemIds: steps.map(step => step.id),
      liveItemId: running?.id ?? null, continuesWorkLog: false,
    })
  }
  const imageIds = tools.filter(tool => tool.viewsImage).map(tool => tool.id)
  if (imageIds.length > 0) rows.push({ kind: 'viewed-images', key: `${groupId}:viewed-images`, itemIds: imageIds })
  if (live) for (const tool of tools) {
    if (tool.hasLiveApp) rows.push({ kind: 'live-app', key: `${tool.id}:app`, itemId: tool.id })
  }
}

function appendSystem(rows: FeedRow[], entry: FeedEntry): void {
  if (entry.relay) return
  const kind = ['notice', 'fork', 'activity', 'assistant', 'user'].includes(entry.sourceKind)
    ? 'notice' : entry.sourceKind === 'compaction' ? 'compaction' : 'card'
  rows.push({ kind, key: entry.id, itemId: entry.id })
}

function showsLiveActivity(item: GroupedItem<FeedEntry>): boolean {
  return 'message' in item && !!(item.message.isCompacting || item.message.isStreaming || item.message.reviewGuideRef)
}

function appendTurn(rows: FeedRow[], turns: FeedTurn[], index: number, context: TurnContext): void {
  const turn = turns[index]!
  const isLast = context.isLastTurn && index === turns.length - 1
  const nextStartedAt = turns[index + 1]?.startedAt ?? context.nextStartedAt
  const key = turnKey(turn)
  const working = turn.live && isLast && !context.isAwaitingInput
  const deferredIds = turn.tools.filter(tool => tool.deferred).map(tool => tool.id)
  const expanded = !deferredIds.length && context.isOpen(key, opensByDefault(turn, isLast))
  const { activity, body, terminals } = turnContent(turn, context.visibility, expanded)
  const { artifacts } = context.resources
  const append = (item: GroupedItem<FeedEntry>) => {
    const id = itemKey(item)
    switch (item.kind) {
      case 'tool-group':
        appendToolRows(rows, item, context, working && item === body.at(-1), turn.live)
        return
      case 'agent-conversation-group':
      case 'subagent-group':
        rows.push({ kind: 'agent-group', key: id, itemIds: item.messages.map(message => message.id) })
        return
      case 'document':
      case 'artifact-group': {
        const itemIds = item.messages.map(message => message.id)
        if (item.kind === 'artifact-group' && itemIds.length === 1) {
          rows.push({ kind: 'artifact', key: `html-render:local:${context.sessionId}:${itemIds[0]}`, itemId: itemIds[0]! })
        } else {
          const linkedWorks = item.kind === 'document' ? item.messages.map(message =>
            artifacts.find((link): link is WorkArtifact => link.kind === 'work' && link.workId === message.workRef?.workId),
          ) : []
          rows.push({ kind: 'works', key: id, itemIds, linkedWorks })
        }
        return
      }
      case 'browser-snapshot': return
      case 'user':
        if (item.message.monitor) rows.push({ kind: 'notification', key: id, itemId: id, source: 'monitor' })
        else rows.push({ kind: 'user', key: id, itemId: id, isCompactCommand: !!item.message.isCompactCommand, isGroupedWithPrevious: false, isGroupedWithNext: false })
        if (item.message.hasFailedSend) rows.push({ kind: 'failed-send', key: `${id}:attachments`, itemId: id })
        return
      case 'assistant':
        rows.push({ kind: 'assistant', key: id, itemId: item.message.id, start: item.start, end: item.end,
          turnKey: key, isTerminal: terminals.has(item) })
        return
      case 'browser-completion':
        rows.push({ kind: 'notification', key: id, itemId: item.message.id, source: 'browser', title: item.title, timestamp: item.message.timestamp })
        return
      case 'thought':
        rows.push({ kind: 'thought', key: id, itemId: item.message.id })
        return
      case 'system': return appendSystem(rows, item.message)
      case 'turn-end':
        appendEnd(rows, id, item.end, null)
        return
    }
    rows.push({ kind: 'card', key: id, itemId: id })
  }
  if (turn.lead) append(turn.lead)
  const stop = turn.live ? null : foldedStop(turn)
  const folds = !turn.live && (hasFoldedWork(turn, activity) || (!!stop && (stop !== turn.end || !isLast)))
  if (working || folds) {
    const stopper = stop && turnStopper(stop, context.currentUserId)
    rows.push({
      kind: 'turn-fold', deferredIds, key: `run-fold:${key}`, turnKey: key, isLive: turn.live, isExpanded: expanded,
      hasRunningWork: turn.tools.some(tool => tool.toolStatus === 'running'), startedAt: turn.startedAt,
      durationMs: turn.live ? null : turnDurationMs(turn),
      isStopped: !!stop, isStoppedByYou: !!stopper?.isYou, stopperName: stopper?.name ?? null,
    })
  }
  if (!turn.live && !expanded) {
    const outputs = turn.body.flatMap(item => item.kind === 'tool-group' ? item.messages.filter(tool => tool.hasOutputs).map(tool => tool.id) : [])
    if (outputs.length) rows.push({ kind: 'outputs', key: `outputs:${key}`, itemIds: outputs })
  }
  for (const item of body) append(item)
  for (const item of turn.tail) append(item)
  appendAttachments(rows, turn, turns, artifacts, nextStartedAt)
  if (!turn.live) {
    if (turn.end && !(turn.end.kind === 'stopped' && folds && !expanded && !isLast)) appendEnd(rows, key, turn.end, isLast && turn.end.kind !== 'no-reply' && turn.lead?.kind === 'user' && !turn.lead.message.monitor ? turn.id : null)
    appendChanges(rows, turn, expanded, context)
  }
  if (working && needsLiveRow(turn, context.visibility !== 'hideAll') && !body.some(showsLiveActivity))
    rows.push({ kind: 'thinking', key: LIVE_ACTIVITY_ROW_KEY, promptId: context.workingPromptId, isSending: false, continuesWorkLog: false })
}

export function buildTurnRows(turns: FeedTurn[], context: TurnContext, previous: readonly FeedRow[]): FeedRow[] {
  const rows: FeedRow[] = []
  for (let index = 0; index < turns.length; index++) appendTurn(rows, turns, index, context)
  for (let index = 0; index < rows.length; index += 1) {
    const row = rows[index]!
    if (isWorkLogRow(row) && !row.continuesWorkLog && isWorkLogRow(rows[index + 1])) rows[index] = { ...row, continuesWorkLog: true }
  }
  if (previous.length) {
    const byKey = new Map(previous.map(row => [row.key, row]))
    for (let index = 0; index < rows.length; index += 1) {
      const held = byKey.get(rows[index]!.key)
      if (held && sameRow(held, rows[index]!)) rows[index] = held
    }
  }
  return rows
}

function hasInlineCard(turn: FeedTurn, link: SessionArtifact): boolean {
  switch (link.kind) {
    case 'issue':
      return turn.lead?.kind === 'task' && turn.lead.message.taskRef?.issueId === link.link.issueId
    case 'automation':
      return turn.body.some(item => item.kind === 'automation' && item.message.automationRef?.automationId === link.automationId)
    case 'work':
      return turn.body.some(item => (item.kind === 'document' || item.kind === 'artifact-group')
        && item.messages.some(message => message.workRef?.workId === link.workId))
    default:
      return false
  }
}

function appendAttachments(
  rows: FeedRow[], turn: FeedTurn, turns: FeedTurn[], artifacts: readonly SessionArtifact[], nextStartedAt: number | null,
): void {
  const key = turnKey(turn)
  const gallery = turn.images.filter(entry => entry.browserSnapshot || entry.artifact?.kind === 'image')
  if (gallery.length) rows.push({ kind: 'gallery', key: `gallery:${key}`, itemIds: gallery.map(entry => entry.id) })
  if (!turn.live && artifacts.length) {
    const linked = turnArtifacts(artifacts, { startedAt: turn.startedAt, nextStartedAt },
      () => gallery.flatMap(entry => entry.artifact?.path ? [entry.artifact.path] : []))
      .filter((item): item is TurnLink => item.kind !== 'pull-request' && !turns.some(candidate => hasInlineCard(candidate, item)))
    if (linked.length) rows.push({ kind: 'links', key: `links:${key}`, artifacts: linked })
  }
}

function appendEnd(rows: FeedRow[], key: string, end: TurnEnd, retryPromptId: string | null): void {
  const by = end.by?.displayName ?? (end.byAgent ? end.byAgent.title ?? 'an agent' : null)
  const label = end.kind === 'failed' ? end.cause || 'Failed' : end.kind === 'no-reply' ? 'No reply'
    : by ? `Stopped by ${by}` : end.cause ? `Stopped ${end.cause}` : 'Stopped'
  rows.push({ kind: 'end', key: `end:${key}`, label, detail: end.detail, failed: end.kind === 'failed', retryPromptId })
}

function appendChanges(rows: FeedRow[], turn: FeedTurn, isExpanded: boolean, context: TurnContext): void {
  for (const part of turnsWithChangesInView(turn, isExpanded)) {
    const later = turn.parts?.slice(turn.parts.indexOf(part) + 1).find(next => next.lead?.kind === 'user')
    appendTurnChanges(rows, part, later?.startedAt ?? context.nextPromptAt, context.resources)
  }
}

function appendTurnChanges(rows: FeedRow[], turn: FeedTurn, nextPromptAt: number, { snapshots, latestOnly, cloudTurn }: TurnResources): void {
  if (turn.lead?.kind !== 'user' || (latestOnly && nextPromptAt !== Infinity)) return
  const snapshot = snapshotInWindow(turn.startedAt, nextPromptAt, snapshots, latestOnly)
  const index = snapshot?.index ?? cloudTurn?.(turn.id)
  if (index != null && (!snapshot || snapshot.filesChanged > 0)) rows.push({
    kind: 'changes', key: `changes:${turnKey(turn)}`, index, cloud: !snapshot, files: snapshot?.filesChanged ?? 0,
    additions: snapshot?.additions ?? 0, deletions: snapshot?.deletions ?? 0,
  })
}

function turnContent(turn: FeedTurn, visibility: ToolCallVisibility, expanded: boolean) {
  const activity = visibility === 'hideSuccessful'
    ? turn.body.filter(item => item.kind !== 'browser-completion'
      && (item.kind !== 'tool-group' || item.messages.some(tool => tool.toolStatus !== 'completed')))
    : visibleTurnBody(turn, visibility !== 'hideAll')
  let body = activity
  if (!turn.live && !expanded) {
    const visible = new Set(turn.visibleWhenCollapsed)
    body = activity.filter(item => (visible.has(item) && !(item.kind === 'turn-end' && item.end.kind === 'stopped')) || ('message' in item && item.message.keepVisible))
  }
  const terminals = new Set(turn.live ? [] : (turn.parts ?? [turn]).map(part => part.tail.findLast(item => item.kind === 'assistant')
    ?? part.visibleWhenCollapsed.findLast(item => item.kind === 'assistant')))
  return { activity, body, terminals }
}
