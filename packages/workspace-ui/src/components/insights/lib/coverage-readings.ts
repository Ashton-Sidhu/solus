import type { MetricsSpan } from '@solus/contracts/observability-types'
import { formatCost, formatDuration, formatPercent } from './format'
import { estimatedKindCosts, waitingOn } from './turn-analysis'
import type { TraceView } from './waterfall'

export type CoverageReadingId = 'kind' | 'waiting' | 'cost'

export interface CoverageEntry {
  key: string
  label: string
  color: string
  share: number
  value: string
  secondary: string | null
  title: string
}

export interface CoverageReading {
  id: CoverageReadingId
  label: string
  description: string
  entries: CoverageEntry[]
  note: string | null
}

export function coverageReadings(root: MetricsSpan, view: TraceView): CoverageReading[] {
  const readings: CoverageReading[] = [
    {
      id: 'kind',
      label: 'Span kind',
      description: 'Duration share by span kind',
      entries: view.legend.map((entry) => ({
        key: entry.kind,
        label: entry.label,
        color: entry.color,
        share: entry.share,
        value: formatPercent(entry.share),
        secondary: formatDuration(entry.ms),
        title: `${entry.label} — ${formatPercent(entry.share)} · ${formatDuration(entry.ms)}`,
      })),
      note: null,
    },
  ]

  const waits = waitingOn(view)
  if (waits.length > 0) {
    readings.push({
      id: 'waiting',
      label: 'Waiting on',
      description: 'Turn time by who was being waited on',
      entries: waits.map((wait) => ({
        key: wait.party,
        label: wait.label,
        color: wait.color,
        share: wait.share,
        value: formatPercent(wait.share),
        secondary: formatDuration(wait.ms),
        title: `${wait.label} — ${formatPercent(wait.share)} · ${formatDuration(wait.ms)} · ${wait.detail}`,
      })),
      note: null,
    })
  }

  const costs = estimatedKindCosts(root, view)
  const costTotal = costs.reduce((total, entry) => total + entry.usd, 0)
  if (costs.length > 0 && costTotal > 0) {
    readings.push({
      id: 'cost',
      label: 'Est. cost',
      description: 'Estimated cost by span kind',
      entries: costs.map((cost) => ({
        key: cost.kind,
        label: cost.label,
        color: cost.color,
        share: cost.share,
        value: `≈${formatCost(cost.usd)}`,
        secondary: formatPercent(cost.share),
        title: `${cost.label} — about ${formatCost(cost.usd)} · ${formatPercent(cost.share)}`,
      })),
      note: `of ${formatCost(costTotal)}, split by thinking and streaming time`,
    })
  }

  return readings
}
