import { agentActivityKind } from '@solus/contracts/agent-activity'
import { hostPathBaseName } from '@solus/contracts/host-path'
import type { MetricsSpan } from '@solus/contracts/observability-types'
import { subagentTitle } from '@solus/contracts/subagent-input'
import { integrationAgentToolLabel, mcpToolLabel } from '@solus/client-core/mcp-tool-label'
import { prettyToolName } from '../../../contexts/workspace/session.utils'
import { parseToolInput, toolPathsFromParsed } from '../../conversation/lib/activity-summary'
import { singleLine } from './format'
import { asStringOrNull } from './result-columns'
import { matchCheck, shellCommand } from './turn-verification'
import { SOLUS_INTERNAL_KINDS, unionLength, type Interval, type TraceView, type WaterfallRow } from './waterfall'

export type StepLane = 'user' | 'model' | 'subagent' | 'read' | 'edit' | 'command' | 'other'

export type StepKind = StepLane | 'solus'

export type SegmentRole = 'model' | 'work' | 'user' | 'solus'

export interface StepSegment extends Interval {
  role: SegmentRole
}

export interface TurnStep extends Interval {
  id: string
  kind: StepKind
  name: string
  title: string
  span: MetricsSpan
  segments: StepSegment[]
  workMs: number
  failed: boolean
  running: boolean
  thoughts: string[]
  spanIds: string[]
  nested: TurnStep[]
}

export interface StepGroup extends Interval {
  id: string
  kind: StepKind
  name: string
  segments: StepSegment[]
  failedCount: number
  steps: TurnStep[]
}

export interface StepTree {
  steps: TurnStep[]
  lanes: StepLaneMarks[]
  totalMs: number
}

export interface LaneMark extends Interval {
  stepId: string
  failed: boolean
}

export interface StepLaneMarks {
  lane: StepLane
  label: string
  totalMs: number
  marks: LaneMark[]
}

const LANE_LABELS = {
  user: 'You',
  model: 'Model',
  subagent: 'Subagent',
  read: 'Read',
  edit: 'Edit',
  command: 'Commands',
  other: 'Other tools',
} as const satisfies Record<StepLane, string>

const LANE_ORDER: readonly StepLane[] = ['user', 'model', 'subagent', 'read', 'edit', 'command', 'other']

const ALWAYS_SHOWN_LANES: ReadonlySet<StepLane> = new Set(['model', 'read', 'edit', 'command'])

const MODEL_KINDS = new Set(['thinking', 'response_stream'])

const KIND_OF_ACTIVITY = {
  read: 'read',
  search: 'read',
  edit: 'edit',
  run: 'command',
  ask: 'user',
  think: 'other',
  other: 'other',
} as const satisfies Record<ReturnType<typeof agentActivityKind>, StepLane>

const STEP_NAMES_BY_KIND = new Map<string, string>([
  ['question_wait', 'Question'],
  ['permission_wait', 'Permission'],
  ['context_compaction', 'Compact context'],
  ['rate_limit_wait', 'Rate limit'],
  ['queue_wait', 'Queue'],
  ['setup', 'Solus setup'],
  ['turn_settlement', 'Solus settlement'],
])

interface RowNode {
  row: WaterfallRow
  span: MetricsSpan
  children: RowNode[]
}

function rowTree(view: TraceView): RowNode[] {
  const roots: RowNode[] = []
  const path: RowNode[] = []
  for (const row of view.rows) {
    if (row.depth === 0 || !row.span || row.kind === 'provider_wait') continue
    const node: RowNode = { row, span: row.span, children: [] }
    path.length = row.depth - 1
    const parent = path[row.depth - 2]
    if (parent) parent.children.push(node)
    else roots.push(node)
    path[row.depth - 1] = node
  }
  return roots
}

const TRUNCATED_PATH = /"(?:file_path|notebook_path|path)"\s*:\s*"((?:[^"\\]|\\.)*)"/

function stepPaths(input: string): string[] {
  const parsed = parseToolInput(input)
  if (parsed) return toolPathsFromParsed(parsed)
  const found = TRUNCATED_PATH.exec(input)?.[1]
  return found ? [found.replace(/\\(.)/g, '$1')] : []
}

function fileName(paths: string[]): string {
  if (paths.length > 1) return `${paths.length} files`
  return hostPathBaseName(paths[0]) || paths[0]
}

interface StepLabel {
  name: string
  title: string
}

export function shortCheck(command: string): string {
  const words = command.split(' ')
  const end = words.findIndex((word, index) => index > 0 && /[/.\-"'=]/.test(word))
  return (end < 0 ? words : words.slice(0, end)).join(' ')
}

function commandLabel(span: MetricsSpan): StepLabel {
  const command = singleLine(shellCommand(span))
  if (!command) return { name: span.name, title: span.name }
  const check = matchCheck(command)
  return { name: check ? shortCheck(check.command) : command, title: command }
}

function toolLabel(span: MetricsSpan, kind: StepKind): StepLabel {
  const input = asStringOrNull(span.attrs.input) ?? ''
  if (kind === 'subagent') {
    const title = subagentTitle(input || undefined)
    return { name: title, title }
  }
  if (kind === 'command') return commandLabel(span)
  const tool = integrationAgentToolLabel(span.name, input) ?? mcpToolLabel(span.name) ?? prettyToolName(span.name)
  if (kind === 'read' || kind === 'edit') {
    const parsed = input ? parseToolInput(input) : null
    const searched = parsed?.pattern ?? parsed?.query ?? parsed?.search_query ?? parsed?.url
    if (searched) return { name: singleLine(searched), title: `${tool}: ${singleLine(searched)}` }
    const paths = stepPaths(input)
    if (paths.length > 0) return { name: fileName(paths), title: paths.join('\n') }
  }
  return { name: tool, title: tool }
}

function kindOfTool(span: MetricsSpan): StepLane {
  if (span.attrs.isSubagent || /^(Agent|Task)$/.test(span.name)) return 'subagent'
  return KIND_OF_ACTIVITY[agentActivityKind(span.name)]
}

function kindOfRow(row: WaterfallRow): StepKind {
  if (row.kind === 'agent_run') return 'subagent'
  if (row.kind === 'permission_wait' || row.kind === 'question_wait') return 'user'
  return SOLUS_INTERNAL_KINDS.has(row.kind) ? 'solus' : 'other'
}

function roleOfKind(kind: StepKind): SegmentRole {
  if (kind === 'user' || kind === 'model' || kind === 'solus') return kind
  return 'work'
}

class StepBuilder {
  constructor(private readonly totalMs: number) {}

  intervalOf(row: WaterfallRow): Interval {
    const from = Math.max(0, Math.min(row.startOffsetMs, this.totalMs))
    const to = row.durationMs == null ? this.totalMs : row.startOffsetMs + row.durationMs
    return { from, to: Math.max(from, Math.min(to, this.totalMs)) }
  }

  steps(nodes: RowNode[], showInternals: boolean): TurnStep[] {
    const steps: TurnStep[] = []
    const asks = nodes.filter((node) => node.row.kind === 'tool_call' && kindOfTool(node.span) === 'user').map((node) => this.intervalOf(node.row))
    let model: RowNode[] = []
    for (const node of nodes) {
      if (MODEL_KINDS.has(node.row.kind)) {
        model.push(node)
        continue
      }
      if (node.row.kind === 'question_wait') {
        const wait = this.intervalOf(node.row)
        if (asks.some((ask) => ask.from <= wait.to && ask.to >= wait.from)) continue
      }
      if (!showInternals && SOLUS_INTERNAL_KINDS.has(node.row.kind)) continue
      if (node.row.kind === 'background_task') {
        steps.push(this.step(node, [], showInternals))
        continue
      }
      steps.push(this.step(node, model, showInternals))
      model = []
    }
    if (model.length > 0) steps.push(this.reply(model))
    return steps
  }

  private modelParts(model: RowNode[]): Pick<TurnStep, 'segments' | 'thoughts' | 'spanIds'> {
    return {
      segments: model.map((node) => ({ ...this.intervalOf(node.row), role: 'model' })),
      thoughts: model.flatMap((node) => asStringOrNull(node.span.attrs.thought)?.trim() || []),
      spanIds: model.map((node) => node.span.spanId),
    }
  }

  private reply(model: RowNode[]): TurnStep {
    const parts = this.modelParts(model)
    const last = model[model.length - 1]
    const replied = model.some((node) => node.row.kind === 'response_stream')
    const name = replied ? 'Reply' : 'Thinking'
    return {
      ...parts,
      id: last.span.spanId,
      kind: 'model',
      name,
      title: name,
      span: last.span,
      from: parts.segments[0].from,
      to: Math.max(...parts.segments.map((segment) => segment.to)),
      workMs: unionLength(parts.segments),
      failed: last.row.status === 'error',
      running: last.row.durationMs == null,
      nested: [],
    }
  }

  private step(node: RowNode, model: RowNode[], showInternals: boolean): TurnStep {
    const { row, span } = node
    const isTool = row.kind === 'tool_call'
    const kind = isTool ? kindOfTool(span) : kindOfRow(row)
    const parts = this.modelParts(model)
    const own = isTool ? this.toolSegments(node, kind) : [{ ...this.intervalOf(row), role: roleOfKind(kind) }]
    const segments = [...parts.segments, ...own]
    const work = own.filter((segment) => segment.role !== 'model')
    const label = isTool
      ? toolLabel(span, kind)
      : { name: STEP_NAMES_BY_KIND.get(row.kind) ?? row.span?.name ?? row.label, title: row.title }
    const nestedNodes = kind === 'subagent' ? node.children.filter((child) => child.row.kind !== 'tool_input' && child.row.kind !== 'tool_execution' && child.row.kind !== 'permission_wait') : []
    return {
      ...label,
      id: span.spanId,
      kind,
      span,
      from: Math.min(...segments.map((segment) => segment.from)),
      to: Math.max(...segments.map((segment) => segment.to)),
      segments,
      workMs: work.length > 0 ? unionLength(work) : (row.durationMs ?? 0),
      failed: row.status === 'error',
      running: row.durationMs == null,
      thoughts: parts.thoughts,
      spanIds: [...parts.spanIds, span.spanId, ...node.children.filter((child) => !nestedNodes.includes(child)).map((child) => child.span.spanId)],
      nested: nestedNodes.length > 0 ? this.steps(nestedNodes, showInternals) : [],
    }
  }

  private toolSegments(node: RowNode, kind: StepKind): StepSegment[] {
    const whole = this.intervalOf(node.row)
    const segments: StepSegment[] = []
    let workFrom = whole.from
    for (const child of node.children) {
      if (child.row.kind !== 'tool_input' && child.row.kind !== 'permission_wait') continue
      const interval = this.intervalOf(child.row)
      segments.push({ ...interval, role: child.row.kind === 'tool_input' ? 'model' : 'user' })
      workFrom = Math.max(workFrom, interval.to)
    }
    if (whole.to > workFrom || segments.length === 0) segments.push({ from: workFrom, to: whole.to, role: roleOfKind(kind) })
    return segments
  }
}

const LANE_OF_ROLE = { model: 'model', user: 'user' } as const

function laneOf(step: TurnStep, role: SegmentRole): StepLane | null {
  if (role === 'model' || role === 'user') return LANE_OF_ROLE[role]
  if (role === 'solus' || step.kind === 'solus') return null
  return step.kind
}

function laneMarks(steps: TurnStep[]): StepLaneMarks[] {
  const marks = new Map<StepLane, LaneMark[]>()
  for (const step of steps) {
    for (const segment of step.segments) {
      const lane = laneOf(step, segment.role)
      if (!lane) continue
      const mark: LaneMark = { from: segment.from, to: segment.to, stepId: step.id, failed: step.failed && segment.role === 'work' }
      const list = marks.get(lane)
      if (list) list.push(mark)
      else marks.set(lane, [mark])
    }
  }
  return LANE_ORDER.flatMap((lane) => {
    const list = marks.get(lane) ?? []
    if (list.length === 0 && !ALWAYS_SHOWN_LANES.has(lane)) return []
    list.sort((a, b) => a.from - b.from)
    return [{ lane, label: LANE_LABELS[lane], totalMs: unionLength(list), marks: list }]
  })
}

export function buildTurnSteps(view: TraceView, showInternals: boolean): StepTree {
  const steps = new StepBuilder(view.totalMs).steps(rowTree(view), showInternals)
  return { steps, lanes: laneMarks(steps), totalMs: view.totalMs }
}

export function stepsWithin(steps: TurnStep[], period: Interval | null): TurnStep[] {
  if (!period) return steps
  return steps.filter((step) => step.to > period.from && step.from < period.to)
}

export function matchingSteps(steps: TurnStep[], query: string): TurnStep[] {
  const needle = query.trim().toLowerCase()
  if (!needle) return steps
  const matches = (step: TurnStep): boolean =>
    step.name.toLowerCase().includes(needle)
    || step.title.toLowerCase().includes(needle)
    || step.span.name.toLowerCase().includes(needle)
    || step.thoughts.some((thought) => thought.toLowerCase().includes(needle))
    || step.nested.some(matches)
  return steps.filter(matches)
}

const GROUPED_KINDS: ReadonlySet<StepKind> = new Set(['read', 'edit', 'other'])

export const GROUP_STEPS_ABOVE = 40

function groupName(kind: StepKind, steps: TurnStep[]): string {
  const names = new Set(steps.map((step) => step.title))
  if (names.size === 1) return steps[0].name
  return kind === 'other' ? `${steps.length} tools` : `${names.size} files`
}

export function groupSteps(steps: TurnStep[]): Array<TurnStep | StepGroup> {
  if (steps.length <= GROUP_STEPS_ABOVE) return steps
  const rows: Array<TurnStep | StepGroup> = []
  let run: TurnStep[] = []
  const flush = () => {
    if (run.length === 1) rows.push(run[0])
    else if (run.length > 1) {
      rows.push({
        id: `group:${run[0].id}`,
        kind: run[0].kind,
        name: groupName(run[0].kind, run),
        from: run[0].from,
        to: Math.max(...run.map((step) => step.to)),
        segments: run.flatMap((step) => step.segments),
        failedCount: run.filter((step) => step.failed).length,
        steps: run,
      })
    }
    run = []
  }
  for (const step of steps) {
    const joins = GROUPED_KINDS.has(step.kind) && run.length > 0 && run[0].kind === step.kind
    if (!joins) flush()
    run.push(step)
  }
  flush()
  return rows
}

export function isStepGroup(row: TurnStep | StepGroup): row is StepGroup {
  return 'steps' in row
}

export interface StepLine {
  id: string
  row: TurnStep | StepGroup
  depth: number
  opens: boolean
  open: boolean
}

export function stepLines(rows: Array<TurnStep | StepGroup>, openIds: ReadonlySet<string>, depth = 0): StepLine[] {
  return rows.flatMap((row) => {
    const children = isStepGroup(row) ? row.steps : row.nested
    const open = children.length > 0 && openIds.has(row.id)
    const line: StepLine = { id: row.id, row, depth, opens: children.length > 0, open }
    return open ? [line, ...stepLines(children, openIds, depth + 1)] : [line]
  })
}

export function findStep(steps: TurnStep[], spanId: string | null): TurnStep | null {
  if (!spanId) return null
  for (const step of steps) {
    if (step.id === spanId || step.spanIds.includes(spanId)) return step
    const nested = findStep(step.nested, spanId)
    if (nested) return nested
  }
  return null
}

export function idsOpenFor(rows: Array<TurnStep | StepGroup>, stepId: string): string[] {
  for (const row of rows) {
    const children = isStepGroup(row) ? row.steps : row.nested
    if (children.some((child) => child.id === stepId)) return [row.id]
    const below = idsOpenFor(children, stepId)
    if (below.length > 0) return [row.id, ...below]
  }
  return []
}

export function mergeSegments(segments: StepSegment[], gapMs: number): StepSegment[] {
  const merged: StepSegment[] = []
  for (const segment of segments.slice().sort((a, b) => a.from - b.from)) {
    const last = merged[merged.length - 1]
    if (last && last.role === segment.role && segment.from - last.to <= gapMs) last.to = Math.max(last.to, segment.to)
    else merged.push({ ...segment })
  }
  return merged
}

export function checkRunNumbers(targets: Array<{ runs: Array<{ spanId: string }> }>): Map<string, number> {
  const repeated = targets.filter((target) => target.runs.length > 1)
  const main = repeated.reduce<{ runs: Array<{ spanId: string }> } | null>(
    (best, target) => (best && best.runs.length >= target.runs.length ? best : target),
    null,
  )
  return new Map((main?.runs ?? []).map((run, index) => [run.spanId, index + 1]))
}
