import type { AppCallView } from '@solus/contracts/apps'
import type { GraphData } from '../../../insights/lib/turn-graph'
import { callChipText, type CallFieldName } from './activity'

export function callGraph(calls: readonly AppCallView[]): GraphData {
  return {
    points: calls.map((call) => ({
      key: call.id,
      traceId: call.traceId ?? call.id,
      spanId: call.spanId,
      at: call.startedAt,
      status: call.outcome === 'failed' ? 'error' : call.outcome === 'running' ? 'unknown' : 'ok',
      title: call.operation,
      durationMs: call.durationMs,
      costUsd: null,
      tokens: null,
    })),
    buckets: [],
  }
}

interface CallColumn {
  key: CallFieldName | 'startedAt'
  label: string
  align: 'start' | 'end'
  size: number
}

export const CALL_COLUMNS: CallColumn[] = [
  { key: 'startedAt', label: 'Time', align: 'start', size: 182 },
  { key: 'operation', label: 'Operation', align: 'start', size: 220 },
  { key: 'caller', label: 'Caller', align: 'start', size: 112 },
  { key: 'run', label: 'Run', align: 'start', size: 160 },
  { key: 'outcome', label: 'Outcome', align: 'start', size: 104 },
  { key: 'error', label: 'Error', align: 'start', size: 240 },
  { key: 'version', label: 'Version', align: 'end', size: 88 },
  { key: 'duration', label: 'Duration', align: 'end', size: 104 },
]

export function callColumn(columnId: string): CallColumn {
  return CALL_COLUMNS.find((column) => column.key === columnId) ?? CALL_COLUMNS[0]
}

export function callSortValue(call: AppCallView, key: CallColumn['key']): string | number | undefined {
  if (key === 'startedAt' || key === 'version') return call[key]
  if (key === 'duration') return call.durationMs ?? undefined
  return callChipText(call, key) ?? undefined
}
