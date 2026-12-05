import type { SubagentRow } from './subagent-group'
import { hostPathBaseName, hostPathSegments, hostPathSeparator } from '@solus/contracts/host-path'

const PATH_SEGMENTS = 3

export function subagentTargetPath(target: string): string {
  const trimmed = target.trim()
  if (hostPathBaseName(trimmed) === trimmed || /\s/.test(trimmed)) return trimmed
  return hostPathSegments(trimmed).slice(-PATH_SEGMENTS).join(hostPathSeparator(trimmed))
}

export function subagentDetail(row: Pick<SubagentRow, 'state' | 'activity' | 'target'>): string {
  const activity = row.activity.trim()
  if (row.state !== 'running') return activity
  const target = row.target ? subagentTargetPath(row.target) : ''
  return [activity, target].filter(Boolean).join(' ')
}
