import { setupAgentLabel } from '@solus/client-core/host-update-text'
import type { HostUpdateItem } from './host-updates.store.svelte'

export interface UpdateLine { target: HostUpdateItem['target']; version: string; host: string }
export type UpdateOutcome = { phase: 'running'; detail: string | null } | { phase: 'succeeded' } | { phase: 'failed'; error: string }
interface ToastText { message: string; description?: string }

export function updateTargetLabel(target: HostUpdateItem['target']): string {
  return target === 'solus' ? 'Solus' : setupAgentLabel(target)
}

function lineText(line: UpdateLine): string { return `${updateTargetLabel(line.target)} ${line.version} on ${line.host}` }

export function updateNoticeText(lines: UpdateLine[]): ToastText {
  if (lines.length === 1) return { message: `${lineText(lines[0])} is available` }
  return { message: `${lines.length} updates available`, description: lines.map(lineText).join(' · ') }
}

export type ProgressEntry = UpdateLine & { outcome: UpdateOutcome; fraction?: number }

export function updateProgressText(entries: ProgressEntry[]): ToastText & { list: boolean; progress?: number } {
  const hasSolus = entries.some((entry) => entry.target === 'solus')
  if (entries.length === 1) {
    const [entry] = entries
    const detail = entry.outcome.phase === 'running' ? entry.outcome.detail : null
    return { message: `Updating ${updateTargetLabel(entry.target)} on ${entry.host}…`, list: false, ...(detail ? { description: detail, progress: entry.fraction } : {}) }
  }
  const isHostsOnly = entries.every((entry) => entry.target === 'solus') && new Set(entries.map((entry) => entry.host)).size === entries.length
  const rows = entries.map((entry) => `${isHostsOnly ? entry.host : `${updateTargetLabel(entry.target)} on ${entry.host}`}: ${rowState(entry.outcome)}`)
  const done = (entry: ProgressEntry) => entry.outcome.phase === 'running' ? entry.fraction ?? 0 : 1
  return {
    message: isHostsOnly ? `Updating ${entries.length} hosts…` : `Installing ${entries.length} updates…`,
    description: rows.join('\n'),
    list: true,
    progress: hasSolus ? entries.reduce((sum, entry) => sum + done(entry), 0) / entries.length : undefined,
  }
}

function rowState(outcome: UpdateOutcome): string {
  if (outcome.phase === 'succeeded') return 'Done'
  if (outcome.phase === 'failed') return 'Failed'
  return outcome.detail ?? 'Starting…'
}

export function updateSummaryText(entries: Array<UpdateLine & { outcome: UpdateOutcome }>): ToastText & { hasFailed: boolean } {
  const failures = entries.flatMap((entry) => entry.outcome.phase === 'failed' ? [`${updateTargetLabel(entry.target)} on ${entry.host}: ${entry.outcome.error}`] : [])
  if (!failures.length) {
    return { hasFailed: false, message: entries.length === 1 ? `${updateTargetLabel(entries[0].target)} on ${entries[0].host} updated to ${entries[0].version}` : `${entries.length} updates installed` }
  }
  const message = failures.length === entries.length
    ? entries.length === 1 ? `Could not update ${updateTargetLabel(entries[0].target)} on ${entries[0].host}` : 'Updates failed'
    : `${failures.length} of ${entries.length} updates failed`
  return { hasFailed: true, message, description: failures.join('\n') }
}
