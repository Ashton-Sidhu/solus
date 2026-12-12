import type { FeedEntry } from './feed-entry'
import { isWorkLogRow, LIVE_ACTIVITY_ROW_KEY, sameRow, type FeedRow, type ItemRow, type ToolCallVisibility } from './feed-rows'
import { retainedReplyId, type TurnFoldStep } from './turn-fold'

export interface Turn {
  readonly key: string
  readonly promptId: string | null
  readonly ids: string[]
}

export interface TurnContext {
  readonly sessionId: string
  readonly visibility: ToolCallVisibility
  readonly isWorking: boolean
  readonly isLastTurn: boolean
  readonly workingPromptId: string | null
  entry(id: string): FeedEntry
  replyText(id: string): string
  isOpen(key: string): boolean
}

export interface TurnRows {
  readonly rows: readonly FeedRow[]
  readonly hasRunningWork: boolean
}

type Step =
  | { readonly type: 'prompt'; readonly id: string }
  | { readonly type: 'reply'; readonly id: string; readonly isStreaming: boolean }
  | { readonly type: 'notification'; readonly id: string; readonly source: 'browser' | 'monitor' }
  | { readonly type: 'compaction'; readonly id: string; readonly isRunning: boolean }
  | { readonly type: Exclude<ItemRow['kind'], 'compaction'>; readonly id: string }
  | { readonly type: 'tools'; readonly id: string; readonly ids: readonly string[] }
  | { readonly type: 'agents'; readonly id: string; readonly ids: readonly string[]; readonly hasLive: boolean }

type ToolEntry = Extract<FeedEntry, { type: 'tool' }>
type Tools = ReadonlyMap<string, ToolEntry>

export function artifactRowKey(sessionId: string, itemId: string): string {
  return `html-render:local:${sessionId}:${itemId}`
}

export function turnFoldRowKey(turnKey: string): string {
  return `run-fold:${turnKey}`
}

export function toolGroupId(firstItemId: string): string {
  return `work-group:${firstItemId}`
}

function staysOutOfFold(step: Step): boolean {
  return step.type === 'card' || step.type === 'live-app' || step.type === 'failed-send' || step.type === 'artifact'
    || step.type === 'notice' || step.type === 'notification' || (step.type === 'agents' && step.hasLive)
}

function stepsOf(turn: Turn, context: TurnContext, tools: Map<string, ToolEntry>): Step[] {
  const steps: Step[] = []
  let open: { type: 'tools' | 'agents'; ids: string[]; hasLive: boolean } | null = null
  const flush = () => {
    if (!open) return
    steps.push(open.type === 'tools'
      ? { type: 'tools', id: open.ids[0]!, ids: open.ids }
      : { type: 'agents', id: open.ids[0]!, ids: open.ids, hasLive: open.hasLive })
    open = null
  }
  for (const id of turn.ids) {
    const entry = context.entry(id)
    switch (entry.type) {
      case 'none':
        break
      case 'tool':
        if (open?.type !== 'tools') {
          flush()
          open = { type: 'tools', ids: [], hasLive: false }
        }
        open.ids.push(id)
        tools.set(id, entry)
        if (entry.hasLiveApp) {
          flush()
          steps.push({ type: 'live-app', id })
        }
        break
      case 'agent':
        if (open?.type !== 'agents') {
          flush()
          open = { type: 'agents', ids: [], hasLive: false }
        }
        open.ids.push(id)
        open.hasLive ||= entry.isLive
        break
      case 'prompt':
        flush()
        steps.push({ type: 'prompt', id })
        if (entry.hasFailedSend) steps.push({ type: 'failed-send', id })
        break
      case 'reply':
        flush()
        steps.push({ type: 'reply', id, isStreaming: entry.isStreaming })
        break
      case 'notification':
        flush()
        steps.push({ type: 'notification', id, source: entry.source })
        break
      case 'compaction':
        flush()
        steps.push({ type: 'compaction', id, isRunning: entry.isRunning })
        break
      default:
        flush()
        steps.push({ type: entry.type, id })
    }
  }
  flush()
  return steps
}

function shownTools(step: Extract<Step, { type: 'tools' }>, visibility: ToolCallVisibility, tools: Tools): Step | null {
  if (visibility === 'showAll') return step
  if (visibility === 'hideAll') return null
  const ids = step.ids.filter((id) => tools.get(id)!.status !== 'completed')
  return ids.length === 0 ? null : ids.length === step.ids.length ? step : { type: 'tools', id: ids[0]!, ids }
}

function splitTrailingTools(step: Extract<Step, { type: 'tools' }>, tools: Tools): Step[] {
  const groups: string[][] = []
  for (const id of step.ids) {
    const group = groups.at(-1)
    if (group && tools.get(group[0]!)!.status === 'completed' && tools.get(id)!.status === 'completed') group.push(id)
    else groups.push([id])
  }
  return groups.length === 1 ? [step] : groups.map((ids) => ({ type: 'tools', id: ids[0]!, ids }))
}

function foldSteps(members: readonly Step[], context: TurnContext, tools: Tools): TurnFoldStep[] {
  const steps: TurnFoldStep[] = []
  for (const member of members) {
    if (member.type === 'reply') steps.push({ kind: 'reply', id: member.id, text: context.replyText(member.id) })
    else if (member.type === 'tools') for (const id of member.ids) steps.push({ kind: 'work', toolName: tools.get(id)!.toolName })
    else if (member.type === 'agents') for (let index = 0; index < member.ids.length; index += 1) steps.push({ kind: 'work' })
    else steps.push({ kind: 'work' })
  }
  return steps
}

function hasRunning(step: Step, tools: Tools): boolean {
  if (step.type === 'agents') return step.hasLive
  return step.type === 'tools' && step.ids.some((id) => tools.get(id)!.status === 'running')
}

export function buildTurnRows(turn: Turn, context: TurnContext, previous: readonly FeedRow[] | null): TurnRows {
  const isLeading = turn.promptId === null
  const isLive = context.isWorking && context.isLastTurn && !isLeading
  const tools = new Map<string, ToolEntry>()
  const grouped = stepsOf(turn, context, tools)
  const isMember = (step: Step) => isLeading ? step.type === 'tools' || step.type === 'agents' : step.type !== 'prompt'
  const groupedMembers = grouped.filter(isMember)
  const canFold = !isLive && !groupedMembers.some((step) => step.type === 'reply' && step.isStreaming)
  const retainedId = canFold ? retainedReplyId(foldSteps(groupedMembers, context, tools)) : null

  let steps: Step[] = []
  for (const step of grouped) {
    if (step.type !== 'tools') steps.push(step)
    else {
      const shown = shownTools(step, context.visibility, tools)
      if (shown) steps.push(shown)
    }
  }
  let terminal: Step | null = null
  if (canFold) {
    for (let index = steps.length - 1; index >= 0; index -= 1) {
      const step = steps[index]!
      if (step.type === 'reply' && isMember(step)) {
        terminal = step
        break
      }
    }
    if (terminal) {
      const terminalIndex = steps.indexOf(terminal)
      const split: Step[] = steps.slice(0, terminalIndex + 1)
      for (let index = terminalIndex + 1; index < steps.length; index += 1) {
        const step = steps[index]!
        if (step.type === 'tools') split.push(...splitTrailingTools(step, tools))
        else split.push(step)
      }
      steps = split
    }
  }

  const members = steps.filter(isMember)
  const hidden = new Set<Step>()
  let foldAnchor: Step | null = null
  let hasRunningWork = false
  for (const member of members) hasRunningWork ||= hasRunning(member, tools)
  if (canFold && members.length > 0) {
    const terminalIndex = terminal ? members.indexOf(terminal) : members.length
    const visibleCompaction = members.findLast((member) => member.type === 'compaction')
    let hidesWork = false
    members.forEach((member, index) => {
      if (member === terminal) return
      const isCompaction = member.type === 'compaction'
      const isFoldableTrailing = member.type === 'tools' && member.ids.every((id) => tools.get(id)!.status === 'completed')
      if (!isCompaction && index > terminalIndex && !isFoldableTrailing) return
      if ((member.type === 'reply' && member.id === retainedId) || member === visibleCompaction || staysOutOfFold(member)) return
      hidden.add(member)
      hidesWork ||= !isCompaction
    })
    if (hidesWork) foldAnchor = members.find((member) => hidden.has(member)) ?? null
    else hidden.clear()
  }

  const rows: FeedRow[] = []
  const turnFoldKey = turnFoldRowKey(turn.key)
  const isTurnExpanded = context.isOpen(turn.key)
  const lastStep = steps.at(-1)
  const lastMember = members.at(-1)
  const foldStartId = turn.promptId ?? members[0]?.id ?? turn.ids[0]!
  const foldRow = (live: boolean): FeedRow => live
    ? { kind: 'turn-fold', key: turnFoldKey, turnKey: turn.key, isLive: true, isExpanded: false, hasRunningWork: false, startItemId: foldStartId, terminalItemId: null, lastItemId: foldStartId }
    : {
        kind: 'turn-fold', key: turnFoldKey, turnKey: turn.key, isLive: false, isExpanded: isTurnExpanded, hasRunningWork,
        startItemId: foldStartId, terminalItemId: terminal?.id ?? null, lastItemId: lastMember?.id ?? foldStartId,
      }
  let liveFoldPlaced = !isLive
  for (const step of steps) {
    if (!liveFoldPlaced && step.type !== 'prompt' && !staysOutOfFold(step) && step.type !== 'compaction') {
      rows.push(foldRow(true))
      liveFoldPlaced = true
    }
    if (step === foldAnchor) rows.push(foldRow(false))
    if (hidden.has(step) && !isTurnExpanded) continue
    switch (step.type) {
      case 'prompt': {
        const entry = context.entry(step.id)
        rows.push({
          kind: 'user', key: step.id, itemId: step.id,
          isCompactCommand: entry.type === 'prompt' && entry.isCompactCommand,
          isGroupedWithPrevious: false, isGroupedWithNext: false,
        })
        break
      }
      case 'reply':
        rows.push({ kind: 'assistant', key: step.id, itemId: step.id, turnKey: isLeading ? null : turn.key, isTerminal: step === terminal })
        break
      case 'notification':
        rows.push({ kind: 'notification', key: step.id, itemId: step.id, source: step.source })
        break
      case 'agents':
        rows.push({ kind: 'agent-group', key: step.id, itemIds: step.ids })
        break
      case 'tools':
        appendToolRows(rows, step, tools, context, isLive && step === lastStep, !isLeading)
        break
      case 'artifact':
        rows.push({ kind: 'artifact', key: artifactRowKey(context.sessionId, step.id), itemId: step.id })
        break
      case 'live-app':
        rows.push({ kind: 'live-app', key: `${step.id}:app`, itemId: step.id })
        break
      case 'failed-send':
        rows.push({ kind: 'failed-send', key: `${step.id}:attachments`, itemId: step.id })
        break
      default:
        rows.push({ kind: step.type, key: step.id, itemId: step.id })
    }
  }
  if (!liveFoldPlaced) rows.push(foldRow(true))
  if (context.isWorking && context.isLastTurn) {
    const last = rows.at(-1)
    const lastEntry = last?.kind === 'assistant' ? context.entry(last.itemId) : null
    const replyIsStreaming = lastEntry?.type === 'reply' && lastEntry.isStreaming
    const hasLiveRow = rows.some((row) => row.key === LIVE_ACTIVITY_ROW_KEY)
    const isCompacting = rows.some((row) => {
      if (row.kind !== 'compaction') return false
      const entry = context.entry(row.itemId)
      return entry.type === 'compaction' && entry.isRunning
    })
    if (!replyIsStreaming && !hasLiveRow && !isCompacting)
      rows.push({ kind: 'thinking', key: LIVE_ACTIVITY_ROW_KEY, promptId: context.workingPromptId, isSending: false, continuesWorkLog: false })
  }
  for (let index = 0; index < rows.length; index += 1) {
    const row = rows[index]!
    if (isWorkLogRow(row) && !row.continuesWorkLog && isWorkLogRow(rows[index + 1])) rows[index] = { ...row, continuesWorkLog: true }
  }
  if (previous) reuseRows(rows, previous)
  return { rows, hasRunningWork }
}

function appendToolRows(rows: FeedRow[], step: Extract<Step, { type: 'tools' }>, tools: Tools, context: TurnContext, isActiveTail: boolean, canBeLive: boolean): void {
  const showsRunning = context.isWorking && canBeLive
  const ids = showsRunning ? step.ids : step.ids.filter((id) => tools.get(id)!.status !== 'running')
  if (ids.length === 0) return
  const groupId = toolGroupId(step.ids[0]!)
  const activeId = showsRunning ? ids.findLast((id) => tools.get(id)!.status === 'running') : undefined
  const isLive = isActiveTail || activeId !== undefined
  const latestId = activeId ?? ids.at(-1)!
  const isShimmering = isActiveTail && (activeId !== undefined || tools.get(latestId)!.status === 'completed')
  const key = isShimmering ? LIVE_ACTIVITY_ROW_KEY : `${isLive ? 'work-live' : 'work-toggle'}:${groupId}`
  if (ids.length === 1) rows.push({ kind: 'tool', key, groupId, itemId: latestId, isLive: isShimmering, continuesWorkLog: true })
  else {
    const isExpanded = context.isOpen(groupId)
    const hasFailure = tools.get(ids.at(-1)!)!.status === 'error'
    rows.push({ kind: 'tool-group', key, groupId, itemIds: ids, isExpanded, liveItemId: isLive ? latestId : null, hasFailure, isShimmering, continuesWorkLog: false })
    if (isExpanded) rows.push({ kind: 'tool-group-details', key: `work-details:${groupId}`, groupId, itemIds: ids, liveItemId: activeId ?? null, continuesWorkLog: false })
  }
  const imageIds = ids.filter((id) => tools.get(id)!.viewsImage)
  if (imageIds.length > 0) rows.push({ kind: 'viewed-images', key: `${groupId}:viewed-images`, itemIds: imageIds })
}

function reuseRows(rows: FeedRow[], previous: readonly FeedRow[]): void {
  if (previous.length === 0) return
  const byKey = new Map<string, FeedRow>()
  for (const row of previous) byKey.set(row.key, row)
  for (let index = 0; index < rows.length; index += 1) {
    const held = byKey.get(rows[index]!.key)
    if (held && sameRow(held, rows[index]!)) rows[index] = held
  }
}
