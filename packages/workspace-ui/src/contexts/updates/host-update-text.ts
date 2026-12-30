import { setupAgentLabel, type UpdateCheckFailure } from '@solus/client-core/host-update-text'
import type { HostUpdateItem } from './host-updates.store.svelte'
import type { ToastRow } from '../../lib/toasts'

export interface UpdateLine { target: HostUpdateItem['target']; version: string; host: string }
export type UpdateOutcome = { phase: 'running'; detail: string | null } | { phase: 'succeeded' } | { phase: 'failed'; error: string }
interface ToastText { message: string; description?: string }
interface UpdateNoticeToast { message: string; rows?: ToastRow[] }

export function updateTargetLabel(target: HostUpdateItem['target']): string {
  return target === 'solus' ? 'Solus' : setupAgentLabel(target)
}

function lineText(line: UpdateLine): string { return `${updateTargetLabel(line.target)} ${line.version} on ${line.host}` }

export function updateNoticeText(lines: UpdateLine[]): UpdateNoticeToast {
  if (lines.length === 1) return { message: `${lineText(lines[0])} is available` }
  return { message: `${lines.length} updates available`, rows: lines.map((line) => ({ label: line.host, status: `${updateTargetLabel(line.target)} ${line.version}` })) }
}

export function manualCheckText(checked: { host: string; failures: UpdateCheckFailure[] }[]) {
  const failed = checked.filter(({ failures }) => failures.length)
  const upToDate = checked.filter(({ failures }) => !failures.length)
  const lines = failed.flatMap(({ host, failures }) => failures.map(({ target, message }) => {
    const name = failed.length === 1 ? target : target ? `${host} (${target})` : host
    return name ? `${name}: ${message}` : message
  }))
  return {
    failed: failed.length ? {
      message: failed.length === 1 ? `Update check failed on ${failed[0].host}` : `Update checks failed on ${failed.length} hosts`,
      description: lines.join('\n'),
    } : null,
    upToDate: upToDate.length ? `Checked software on ${upToDate.length === 1 ? upToDate[0].host : `${upToDate.length} hosts`} is up to date` : null,
  }
}

export type ProgressEntry = UpdateLine & { outcome: UpdateOutcome; fraction?: number; step?: string; cancel?: () => void }

export interface UpdateProgressToast { message: string; description?: string; rows?: ToastRow[]; progress?: number; cancel?: () => void }

export function updateProgressText(entries: ProgressEntry[]): UpdateProgressToast {
  const hasSolus = entries.some((entry) => entry.target === 'solus')
  if (entries.length === 1) {
    const [entry] = entries
    return {
      message: `Updating ${updateTargetLabel(entry.target)} on ${entry.host}…`,
      description: entry.step ? `${entry.step} · ${rowState(entry.outcome)}` : rowState(entry.outcome),
      progress: hasSolus ? entry.fraction ?? 0 : undefined,
      cancel: entry.cancel,
    }
  }
  const isHostsOnly = entries.every((entry) => entry.target === 'solus') && new Set(entries.map((entry) => entry.host)).size === entries.length
  const done = (entry: ProgressEntry) => entry.outcome.phase === 'running' ? entry.fraction ?? 0 : 1
  return {
    message: isHostsOnly ? `Updating ${entries.length} hosts…` : `Installing ${entries.length} updates…`,
    rows: entries.map((entry) => progressRow(entry, isHostsOnly ? entry.host : `${updateTargetLabel(entry.target)} on ${entry.host}`, rowState(entry.outcome))),
    progress: hasSolus ? entries.reduce((sum, entry) => sum + done(entry), 0) / entries.length : undefined,
  }
}

function progressRow(entry: ProgressEntry, label: string, status: string): ToastRow {
  return {
    label,
    status,
    tone: entry.outcome.phase === 'succeeded' ? 'done' : entry.outcome.phase === 'failed' ? 'failed' : 'running',
    action: entry.cancel ? { label: 'Cancel', onAction: entry.cancel } : undefined,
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
