import type { AppCallStats, AppCallView } from '@solus/contracts/apps'
import type { GraphData } from '../../../insights/lib/turn-graph'
import { callerKindLabel, callFieldValue, type CallFieldName } from './activity'

export function callGraph(source: readonly AppCallView[] | AppCallStats): GraphData {
  if ('buckets' in source) {
    return {
      points: null,
      buckets: source.buckets.map(({ start, calls }) => ({ at: start, endAt: start + source.bucketMs, total: calls })),
    }
  }
  return {
    points: source.map((call) => ({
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

export function callColumnValue(call: AppCallView, key: CallColumn['key']): string | number | undefined {
  if (key === 'startedAt' || key === 'version') return call[key]
  if (key === 'duration') return call.durationMs ?? undefined
  if (key === 'caller') return callerKindLabel(call.caller)
  return callFieldValue(call, key) ?? undefined
}
