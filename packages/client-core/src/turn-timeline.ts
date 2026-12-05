import { formatElapsed } from './elapsed-time'


export interface TimelineTurn {
  id: string
  startedAt: number
  endedAt: number
  prompt: string
}

export interface TurnCost {
  startedAt: number
  endedAt: number
  costUsd: number
}

export interface BarSpan {
  seconds: number
  label: string
}

export const BAR_SPANS: readonly BarSpan[] = [
  { seconds: 15, label: '15 seconds' },
  { seconds: 30, label: '30 seconds' },
  { seconds: 60, label: 'minute' },
  { seconds: 120, label: '2 minutes' },
  { seconds: 300, label: '5 minutes' },
  { seconds: 600, label: '10 minutes' },
  { seconds: 1800, label: '30 minutes' },
  { seconds: 3600, label: 'hour' },
]

const MIN_TURN_BARS = 2

const MIN_FULL_HEIGHT_CALLS = 10

const BREAK_MS = 60 * 60 * 1000
const BREAK_BARS = 6

export interface TimelineBar {
  turn: number | null
  startedAt: number
  calls: number
  agentCalls: number
  waitMs: number
  costUsd: number
}

export interface TurnRange {
  from: number
  to: number
}

export interface TimelineGap {
  from: number
  to: number
  waitMs: number
  isBreak: boolean
}

export interface TimelineLayout {
  span: BarSpan
  bars: TimelineBar[]
  ranges: TurnRange[]
  gaps: TimelineGap[]
  fullHeightCalls: number
  turnCostUsd: (number | null)[]
  runningCostUsd: number[]
  totalCostUsd: number
}

function turnBarCount(turn: TimelineTurn, span: BarSpan): number {
  return Math.max(MIN_TURN_BARS, Math.ceil((turn.endedAt - turn.startedAt) / (span.seconds * 1000)))
}

function waitMsAfter(turns: readonly TimelineTurn[], index: number): number {
  return Math.max(0, turns[index + 1]!.startedAt - turns[index]!.endedAt)
}

function gapBarCount(waitMs: number): number {
  return waitMs >= BREAK_MS ? BREAK_BARS : 1
}

function barTotal(turns: readonly TimelineTurn[], span: BarSpan): number {
  let total = 0
  turns.forEach((turn, index) => {
    total += turnBarCount(turn, span)
    if (index < turns.length - 1) total += gapBarCount(waitMsAfter(turns, index))
  })
  return total
}

export function turnIndexAt(turns: readonly TimelineTurn[], time: number): number {
  let low = 0
  let high = turns.length - 1
  let found = -1
  while (low <= high) {
    const middle = (low + high) >> 1
    if (turns[middle]!.startedAt <= time) {
      found = middle
      low = middle + 1
    } else {
      high = middle - 1
    }
  }
  return found
}

export function timelineLayout(
  turns: readonly TimelineTurn[],
  toolCallTimes: readonly number[],
  maxBars: number,
  agentCallTimes: readonly number[] = [],
  costs: readonly TurnCost[] = [],
): TimelineLayout {
  const span = BAR_SPANS.find((candidate) => barTotal(turns, candidate) <= maxBars) ?? BAR_SPANS[BAR_SPANS.length - 1]!
  const spanMs = span.seconds * 1000
  const bars: TimelineBar[] = []
  const ranges: TurnRange[] = []
  const gaps: TimelineGap[] = []
  turns.forEach((turn, index) => {
    const from = bars.length
    const count = turnBarCount(turn, span)
    for (let offset = 0; offset < count; offset++) {
      bars.push({ turn: index, startedAt: turn.startedAt + offset * spanMs, calls: 0, agentCalls: 0, waitMs: 0, costUsd: 0 })
    }
    ranges.push({ from, to: bars.length })
    if (index === turns.length - 1) return
    const waitMs = waitMsAfter(turns, index)
    const gapFrom = bars.length
    for (let offset = 0; offset < gapBarCount(waitMs); offset++) bars.push({ turn: null, startedAt: turn.endedAt, calls: 0, agentCalls: 0, waitMs, costUsd: 0 })
    gaps.push({ from: gapFrom, to: bars.length, waitMs, isBreak: waitMs >= BREAK_MS })
  })
  const barAt = (time: number): TimelineBar | null => {
    const index = turnIndexAt(turns, time)
    if (index === -1) return null
    const range = ranges[index]!
    return bars[Math.min(range.to - 1, range.from + Math.floor((time - turns[index]!.startedAt) / spanMs))]!
  }
  for (const time of toolCallTimes) {
    const bar = barAt(time)
    if (bar) bar.calls += 1
  }
  for (const time of agentCallTimes) {
    const bar = barAt(time)
    if (bar) bar.agentCalls += 1
  }
  const turnCostUsd: (number | null)[] = turns.map(() => null)
  for (const cost of costs) {
    const index = turnIndexAt(turns, (cost.startedAt + cost.endedAt) / 2)
    if (index === -1) continue
    turnCostUsd[index] = (turnCostUsd[index] ?? 0) + cost.costUsd
    const range = ranges[index]!
    for (let bar = range.from; bar < range.to; bar++) bars[bar]!.costUsd += cost.costUsd / (range.to - range.from)
  }
  let spent = 0
  const runningCostUsd = bars.map((bar) => (spent += bar.costUsd))
  const counts = bars.flatMap((bar) => (bar.calls + bar.agentCalls > 0 ? [bar.calls + bar.agentCalls] : [])).sort((a, b) => a - b)
  const fullHeightCalls = Math.max(MIN_FULL_HEIGHT_CALLS, counts[Math.floor(counts.length * 0.95)] ?? 0)
  return { span, bars, ranges, gaps, fullHeightCalls, turnCostUsd, runningCostUsd, totalCostUsd: spent }
}

export function costAxisTop(totalCostUsd: number): number {
  if (totalCostUsd <= 0) return 0
  const magnitude = 10 ** Math.floor(Math.log10(totalCostUsd))
  const step = [1, 2, 2.5, 5, 10].map((factor) => factor * magnitude).find((candidate) => candidate * 2 >= totalCostUsd)!
  return step * 2
}

export interface TimelineChartRow {
  index: number
  own: [number, number] | null
  agents: [number, number] | null
  cost: number
}

const BAR_ROOM = 0.88

export function timelineChartRows(layout: TimelineLayout, costTop: number, minBarShare: number): TimelineChartRow[] {
  return layout.bars.map((bar, index) => {
    const total = bar.calls + bar.agentCalls
    const cost = costTop > 0 ? layout.runningCostUsd[index]! / costTop : 0
    if (total === 0) return { index, own: null, agents: null, cost }
    const height = Math.max(minBarShare, barHeightShare(total, layout.fullHeightCalls) * BAR_ROOM)
    const ownTop = height * (bar.calls / total)
    return {
      index,
      own: bar.calls > 0 ? [0, ownTop] : null,
      agents: bar.agentCalls > 0 ? [ownTop, height] : null,
      cost,
    }
  })
}

export function barHeightShare(calls: number, fullHeightCalls: number): number {
  return Math.min(1, calls / fullHeightCalls)
}

export function breakLabel(waitMs: number): string {
  const hours = waitMs / (60 * 60 * 1000)
  return hours < 24 ? `${Math.round(hours)}h` : `${Math.round(hours / 24)}d`
}

export function timelineLabels(ranges: readonly TurnRange[], pitch: number, plotWidth: number, labelWidth: number): number[] {
  const labelled: number[] = []
  let previousLeft = -labelWidth
  ranges.forEach((range, index) => {
    const left = range.from * pitch
    if (left - previousLeft < labelWidth || left > plotWidth - labelWidth) return
    labelled.push(index)
    previousLeft = left
  })
  return labelled
}

export function timelineBarText(bar: TimelineBar): string {
  if (bar.turn === null) return `Waited ${formatElapsed(bar.waitMs)} for a prompt`
  if (bar.calls + bar.agentCalls === 0) return 'No tool calls'
  const own = `${bar.calls} tool ${bar.calls === 1 ? 'call' : 'calls'}`
  return bar.agentCalls > 0 ? `${own}, ${bar.agentCalls} by agents` : own
}

export function timelineWorkMs(turns: readonly TimelineTurn[]): number {
  return turns.reduce((total, turn) => total + Math.max(0, turn.endedAt - turn.startedAt), 0)
}
