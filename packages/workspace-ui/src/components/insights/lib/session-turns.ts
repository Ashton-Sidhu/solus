import { matchesSearch } from '../../../lib/search-match'
import type { SessionTurnRow } from './session-summary'

export interface TurnBar {
  share: number
  isCurrent: boolean
  failed: boolean
  traceId: string
}

export function turnBars(rows: SessionTurnRow[], maxBars: number): TurnBar[] {
  if (rows.length === 0 || maxBars <= 0) return []
  const longest = Math.max(1, ...rows.map((row) => row.durationMs ?? 0))
  const perBar = Math.ceil(rows.length / maxBars)
  const bars: TurnBar[] = []
  for (let start = 0; start < rows.length; start += perBar) {
    const group = rows.slice(start, start + perBar)
    const tallest = group.reduce((best, row) => ((row.durationMs ?? 0) > (best.durationMs ?? 0) ? row : best))
    const current = group.find((row) => row.isCurrent)
    const shown = current ?? tallest
    bars.push({
      share: Math.sqrt((shown.durationMs ?? 0) / longest),
      isCurrent: current !== undefined,
      failed: shown.status === 'error',
      traceId: shown.traceId,
    })
  }
  return bars
}

export interface BarPaths {
  usual: string
  failed: string
  current: string
}

const MIN_BAR_PX = 3

export function barPaths(bars: TurnBar[], width: number, height: number): BarPaths {
  const paths: BarPaths = { usual: '', failed: '', current: '' }
  if (bars.length === 0 || width <= 0) return paths
  const slot = Math.min(width / bars.length, 20)
  const gap = slot >= 12 ? 3 : slot >= 4 ? 1.5 : 1
  const left = width - slot * bars.length
  const radius = slot >= 8 ? 2 : 0
  bars.forEach((bar, index) => {
    const barWidth = Math.max(1, slot - gap)
    const barHeight = Math.max(MIN_BAR_PX, bar.share * height)
    const x = left + index * slot + gap
    const y = height - barHeight
    const inner = Math.min(radius, barHeight / 2)
    const path = `M${x.toFixed(1)} ${height}V${(y + inner).toFixed(1)}q0 ${-inner} ${inner} ${-inner}h${(barWidth - inner * 2).toFixed(1)}q${inner} 0 ${inner} ${inner}V${height}z`
    paths[bar.isCurrent ? 'current' : bar.failed ? 'failed' : 'usual'] += path
  })
  return paths
}

export function barAt(bars: TurnBar[], x: number, width: number): TurnBar | null {
  const slot = Math.min(width / Math.max(1, bars.length), 20)
  return bars[Math.floor((x - (width - slot * bars.length)) / slot)] ?? null
}

export type SessionTurnLine = { kind: 'day'; id: string; label: string } | { kind: 'turn'; id: string; row: SessionTurnRow }

export function dayLabel(at: number, now: number): string {
  const day = new Date(at).toDateString()
  if (day === new Date(now).toDateString()) return 'Today'
  if (day === new Date(now - 86_400_000).toDateString()) return 'Yesterday'
  const sameYear = new Date(at).getFullYear() === new Date(now).getFullYear()
  return new Date(at).toLocaleDateString(undefined, { day: 'numeric', month: 'short', ...(sameYear ? {} : { year: 'numeric' }) })
}

export function sessionTurnLines(rows: SessionTurnRow[], search: string, onlyFailed: boolean, now: number): SessionTurnLine[] {
  const lines: SessionTurnLine[] = []
  let day = ''
  for (const row of rows) {
    if (onlyFailed && row.status !== 'error') continue
    if (!matchesSearch(`${row.turnNumber} ${row.title}`, search)) continue
    const label = dayLabel(row.startedAt, now)
    if (label !== day) {
      day = label
      lines.push({ kind: 'day', id: `day:${row.traceId}`, label })
    }
    lines.push({ kind: 'turn', id: row.traceId, row })
  }
  return lines
}
