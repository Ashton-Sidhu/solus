import type { AppCaller, AppRunDetail, AppStepRetryPolicy, AppStepSource, AppStepState, AppStepView } from '@solus/contracts/apps'
import { formatDuration } from '../../../insights/lib/format'
import { stepKindLabel } from './runs'


export interface GraphStep {
  name: string
  step: AppStepView | null
}

export interface RunGraph {
  layers: GraphStep[][]
  steps: GraphStep[]
}

function layersOf(steps: readonly AppStepView[]): AppStepView[][] {
  const layers: AppStepView[][] = []
  for (const step of [...steps].sort((a, b) => a.startedAt - b.startedAt)) {
    const last = layers.at(-1)
    const lastEnd = last ? Math.min(...last.map((entry) => entry.finishedAt ?? Number.POSITIVE_INFINITY)) : null
    if (last && lastEnd !== null && step.startedAt < lastEnd) last.push(step)
    else layers.push([step])
  }
  return layers
}

export function runGraph(run: Pick<AppRunDetail, 'state' | 'steps'>, lastGood: Pick<AppRunDetail, 'steps'> | null): RunGraph {
  const layers: GraphStep[][] = layersOf(run.steps).map((layer) => layer.map((step) => ({ name: step.name, step })))
  if (run.state !== 'succeeded' && lastGood) {
    const ran = new Set(run.steps.map((step) => step.name))
    for (const layer of layersOf(lastGood.steps)) {
      const missing = layer.filter((step) => !ran.has(step.name)).map((step): GraphStep => ({ name: step.name, step: null }))
      if (missing.length > 0) layers.push(missing)
    }
  }
  return { layers, steps: layers.flat() }
}

export function focusStep(graph: RunGraph): string | null {
  const ran = graph.steps.filter((entry) => entry.step !== null)
  const failed = ran.find((entry) => entry.step?.state === 'failed')
  const open = ran.find((entry) => entry.step?.state === 'running' || entry.step?.state === 'sleeping')
  return (failed ?? open ?? ran.at(-1))?.name ?? null
}


export function triggerKindLabel(caller: AppCaller): string {
  const labels = { ui: 'Person', agent: 'Agent', schedule: 'Schedule', webhook: 'Webhook', workflow: 'Workflow', model: 'Model' } satisfies { [Kind in AppCaller['kind']]: string }
  return labels[caller.kind]
}

export function triggerDetailText(run: Pick<AppRunDetail, 'startedBy' | 'startedAt'>): string {
  return `${triggerKindLabel(run.startedBy)} · ${new Date(run.startedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}`
}

const STEP_STATE_LABELS = {
  running: 'Running',
  done: 'Done',
  failed: 'Failed',
  sleeping: 'Sleeping',
} satisfies { [State in AppStepState]: string }

export function stepStateLabel(state: AppStepState): string {
  return STEP_STATE_LABELS[state]
}

export function stepNodeText(entry: GraphStep, nowMs = Date.now()): string {
  const { step } = entry
  if (!step) return 'Not run'
  const time = formatDuration((step.finishedAt ?? nowMs) - step.startedAt)
  if (step.state === 'failed') return step.attempts > 1 ? `${step.attempts} tries failed · ${time}` : `Failed · ${time}`
  if (step.state === 'sleeping') return 'Sleeping'
  if (step.state === 'running') return step.attempts > 1 ? `Try ${step.attempts} · ${time}` : `Running · ${time}`
  return time
}

function seconds(ms: number): string {
  return ms % 1000 === 0 ? `${ms / 1000} s` : formatDuration(ms)
}

export function retryPolicyText(policy: AppStepRetryPolicy): string {
  const limit = `${seconds(policy.timeoutMs)} limit`
  if (policy.limit === 0) return `No retry, ${limit}`
  const retries = policy.limit === 1 ? '1 retry' : `${policy.limit} retries`
  const wait = policy.backoff === 'constant' ? `${seconds(policy.delayMs)} apart` : `${policy.backoff === 'linear' ? 'linear' : ''} backoff from ${seconds(policy.delayMs)}`.trim()
  return `${retries}, ${wait}, ${limit}`
}

export function stepPolicyLine(step: AppStepView): string {
  if (step.retryPolicy) return retryPolicyText(step.retryPolicy)
  return stepKindLabel(step.kind)
}

export interface TryRow {
  label: string
  detail: string
  isFailure: boolean
  isFinal: boolean
}

export function tryRows(step: AppStepView, nowMs = Date.now()): TryRow[] {
  const tries = step.tries ?? []
  if (tries.length === 0) {
    const time = formatDuration((step.finishedAt ?? nowMs) - step.startedAt)
    const outcome = step.state === 'done' ? 'done' : step.state === 'failed' ? 'failed' : step.state === 'sleeping' ? 'sleeping' : 'running'
    return [{ label: step.attempts > 1 ? `Try ${step.attempts}` : 'Try 1', detail: `${outcome} · ${time}`, isFailure: step.state === 'failed', isFinal: step.state === 'failed' }]
  }
  return tries.map((attempt, index) => {
    const isLast = index === tries.length - 1
    const outcome = attempt.ok ? 'done' : shortError(attempt.error)
    return { label: `Try ${attempt.attempt}`, detail: `${outcome} · ${formatDuration(attempt.durationMs)}`, isFailure: !attempt.ok, isFinal: isLast && !attempt.ok && step.state === 'failed' }
  })
}

export function stepCodeRefusal(step: string, version: number | null, source: AppStepSource | null | undefined, error: string | null): string | null {
  if (error) return `The source was not read: ${error}`
  if (source === undefined) return 'Finding the step in the source…'
  if (source === null) return `The source of ${version === null ? 'the active version' : `version ${version}`} has no step.do('${step}') call.`
  return null
}

export function notRunText(lastGood: Pick<AppStepView, 'startedAt' | 'finishedAt'> | null): string {
  if (!lastGood || lastGood.finishedAt === null) return 'This run did not reach this step.'
  return `This run did not reach this step. In the newest run that succeeded, it took ${formatDuration(lastGood.finishedAt - lastGood.startedAt)}.`
}

function shortError(error: string | null): string {
  const line = (error ?? 'failed').split('\n')[0].trim()
  return line.length > 32 ? `${line.slice(0, 31)}…` : line || 'failed'
}


export interface TimelineBar {
  key: string
  left: number
  width: number
  tone: 'ok' | 'failed' | 'final' | 'running'
}

export interface TimelineLane {
  name: string
  bars: TimelineBar[]
  gaps: { key: string; left: number; width: number }[]
}

export interface RunTimeline {
  spanMs: number
  ticks: { at: number; label: string }[]
  lanes: TimelineLane[]
}

export function runTimeline(run: Pick<AppRunDetail, 'startedAt' | 'finishedAt' | 'steps'>, nowMs = Date.now()): RunTimeline {
  const end = Math.max(run.finishedAt ?? nowMs, ...run.steps.map((step) => step.finishedAt ?? nowMs))
  const spanMs = Math.max(end - run.startedAt, 1)
  const share = (ms: number) => Math.max(0, Math.min(100, (ms / spanMs) * 100))
  const lanes = [...run.steps].sort((a, b) => a.startedAt - b.startedAt).map((step): TimelineLane => {
    const tries = step.tries ?? []
    const spans = tries.length > 0
      ? tries.map((attempt, index) => ({ start: attempt.startedAt, ms: attempt.durationMs, ok: attempt.ok, isLast: index === tries.length - 1 }))
      : [{ start: step.startedAt, ms: (step.finishedAt ?? nowMs) - step.startedAt, ok: step.state !== 'failed', isLast: true }]
    const bars = spans.map((part, index): TimelineBar => ({
      key: `${step.name}:${index}`,
      left: share(part.start - run.startedAt),
      width: share(part.ms),
      tone: !part.ok ? (part.isLast && step.state === 'failed' ? 'final' : 'failed') : part.isLast && (step.state === 'running' || step.state === 'sleeping') ? 'running' : 'ok',
    }))
    const gaps = bars.slice(1).map((bar, index) => {
      const before = bars[index]
      return { key: `${step.name}:gap:${index}`, left: before.left + before.width, width: Math.max(bar.left - before.left - before.width, 0) }
    })
    return { name: step.name, bars, gaps }
  })
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((part) => ({ at: part * 100, label: part === 0 ? '0s' : formatDuration(part * spanMs) }))
  return { spanMs, ticks, lanes }
}
