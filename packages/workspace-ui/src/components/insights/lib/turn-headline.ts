import type { MetricsSessionSummary, MetricsSpan } from '@solus/contracts/observability-types'
import { formatCost, formatDuration, formatPercent } from './format'
import { BASELINE_WARNING_RATIO, cacheEconomics, contextGrowth, CONTEXT_FILL_WARNING, turnBaselines, type TurnBaseline } from './turn-analysis'
import type { TurnRow } from './turn-rows'
import type { CheckTarget, TurnVerification } from './turn-verification'

export interface AmountReading {
  value: string
  multiple: string | null
  note: string | undefined
}

export interface ContextReading {
  value: string
  startShare: number
  addedShare: number
  isFull: boolean
  note: string
}

export type CheckState = 'passed' | 'failed' | 'stale' | 'unchecked'

export interface CheckReading {
  state: CheckState
  label: string
  run: number | null
  spanId: string | null
  note: string | undefined
}

export interface TurnHeadline {
  duration: AmountReading
  cost: AmountReading | null
  context: ContextReading | null
  cached: string | null
  check: CheckReading | null
}

function amount(value: string, baseline: TurnBaseline | undefined): AmountReading {
  const bySession = baseline?.sessionRatio ?? null
  const ratio = bySession ?? baseline?.modelRatio ?? null
  if (!baseline || ratio == null || ratio < BASELINE_WARNING_RATIO) return { value, multiple: null, note: undefined }
  const note = bySession != null
    ? `A typical turn in this session: ${baseline.sessionMedian}`
    : `A typical turn with this model: ${baseline.modelMedian}`
  return { value, multiple: `${ratio < 10 ? ratio.toFixed(1).replace(/\.0$/, '') : Math.round(ratio)}×`, note }
}

function contextReading(root: MetricsSpan, session: MetricsSessionSummary | null): ContextReading | null {
  const growth = contextGrowth(root, session)
  if (!growth || growth.fill == null || !growth.windowTokens) return null
  const startShare = Math.min(growth.fill, (growth.previousUsedTokens ?? 0) / growth.windowTokens)
  return {
    value: formatPercent(growth.fill),
    startShare,
    addedShare: Math.max(0, growth.fill - startShare),
    isFull: growth.fill >= CONTEXT_FILL_WARNING,
    note: growth.previousUsedTokens == null
      ? `${growth.usedTokens.toLocaleString()} of ${growth.windowTokens.toLocaleString()} tokens`
      : `${formatPercent(startShare)} before this turn, ${growth.usedTokens.toLocaleString()} of ${growth.windowTokens.toLocaleString()} tokens after it`,
  }
}

function mostRun(targets: CheckTarget[]): CheckTarget | null {
  return targets.reduce<CheckTarget | null>((best, target) => (best && best.runs.length >= target.runs.length ? best : target), null)
}

function runReading(target: CheckTarget | null, labelWithRun: string, label: string): Omit<CheckReading, 'state'> {
  const runs = target?.runs.length ?? 0
  return { label: runs > 1 ? labelWithRun : label, run: runs > 1 ? runs : null, spanId: target?.last.spanId ?? null, note: target?.command }
}

function checkReading(verification: TurnVerification): CheckReading | null {
  const { verdict } = verification
  if (verdict.kind === 'failing') return { state: 'failed', ...runReading(mostRun(verdict.targets), 'Failed on run', 'A check failed') }
  if (verdict.kind === 'verified') {
    const passed = verification.targets.filter((candidate) => candidate.last.result === 'passed')
    return { state: 'passed', ...runReading(mostRun(passed), 'Passed on run', 'Checks passed') }
  }
  if (verdict.kind === 'stale') {
    const target = mostRun(verification.targets)
    return { state: 'stale', label: 'Edited after the last check', run: null, spanId: target?.last.spanId ?? null, note: verdict.files.map((file) => file.path).join('\n') }
  }
  if (verdict.kind === 'unchecked') return { state: 'unchecked', label: 'Not checked', run: null, spanId: null, note: 'No test, type check, or lint ran after the edits.' }
  return null
}

export function turnHeadline(
  root: MetricsSpan,
  session: MetricsSessionSummary | null,
  listedRows: TurnRow[],
  verification: TurnVerification,
  elapsedMs: number,
): TurnHeadline {
  const baselines = turnBaselines(root, session, listedRows)
  const costUsd = root.attrs.costUsd ?? null
  const hitRate = cacheEconomics(root)?.hitRate ?? null
  return {
    duration: amount(formatDuration(root.durationMs ?? elapsedMs), baselines.find((baseline) => baseline.label === 'Duration')),
    cost: costUsd == null ? null : amount(formatCost(costUsd), baselines.find((baseline) => baseline.label === 'Cost')),
    context: contextReading(root, session),
    cached: hitRate == null ? null : formatPercent(hitRate),
    check: checkReading(verification),
  }
}
