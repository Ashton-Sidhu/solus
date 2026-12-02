import { isServerUpdateActive, type ServerUpdateOperation } from '@solus/contracts/server-update'
import type { HostUpdateStatus } from '@solus/contracts/host-update-types'

export type ServerUpdateStepState = 'done' | 'current' | 'pending'

export interface ServerUpdateStep {
  key: 'download' | 'wait' | 'restart'
  label: string
  state: ServerUpdateStepState
}

/** A Solus update that runs on a host, as its steps. Every client draws it from this. */
export interface ServerUpdateProgress {
  /** The release the host updates to. */
  version: string
  steps: ServerUpdateStep[]
  /** The current step in a few words: "Downloading 78%", "Waiting for active work", "Reconnecting". */
  current: string
  /** The whole update, 0 to 1, for a ring or a bar. Each step is one equal part; the download fills its part by its percent. */
  fraction: number
  /** The download percent, 0 to 100, while the host downloads and reports it. */
  downloadPercent: number | null
}

const STEPS = [
  { key: 'download', label: 'Download', phase: 'downloading' },
  { key: 'wait', label: 'Wait for active work', phase: 'waiting' },
  { key: 'restart', label: 'Restart', phase: 'restarting' },
] as const

/**
 * The host's answer as every client reads it. A host that answers on the version
 * its update installs has finished that update, even when the supervisor's
 * result has not reached this client: it is sent while the new server starts,
 * before any client is connected again.
 */
export function settledHostUpdate(status: HostUpdateStatus): HostUpdateStatus {
  const serverUpdate = status.serverUpdate
  const operation = serverUpdate?.operation
  if (!serverUpdate || !operation || !isServerUpdateActive(operation) || status.currentVersion !== operation.version) return status
  return { ...status, serverUpdate: { ...serverUpdate, operation: { ...operation, phase: 'succeeded', progress: undefined } } }
}

/**
 * The steps of an update that runs, in the order the host supervisor does them:
 * download (and verify), wait until no work runs, then restart on the new version.
 * Null when the update has ended: the caller shows its result instead.
 * `connected` is false while this client cannot reach the host, which is
 * normal during the restart.
 */
export function serverUpdateProgress(operation: ServerUpdateOperation | null | undefined, connected: boolean): ServerUpdateProgress | null {
  if (!operation || !isServerUpdateActive(operation)) return null
  const index = STEPS.findIndex((step) => step.phase === operation.phase)
  const steps = STEPS.map((step, at): ServerUpdateStep => ({ key: step.key, label: step.label, state: at < index ? 'done' : at === index ? 'current' : 'pending' }))
  const downloadPercent = operation.phase === 'downloading' && operation.progress !== undefined ? Math.round(operation.progress * 100) : null
  const stepFraction = operation.phase === 'downloading' ? operation.progress ?? 0 : operation.phase === 'restarting' && !connected ? 0.5 : 0
  return {
    version: operation.version,
    steps,
    current: currentText(operation, connected, downloadPercent),
    fraction: Math.min(1, (index + stepFraction) / STEPS.length),
    downloadPercent,
  }
}

function currentText(operation: ServerUpdateOperation, connected: boolean, downloadPercent: number | null): string {
  if (!connected) return 'Reconnecting'
  if (operation.phase === 'waiting') return 'Waiting for active work'
  if (operation.phase === 'restarting') return 'Restarting'
  // At 100% the host still checks and unpacks the archive.
  if (downloadPercent === 100) return 'Verifying'
  return downloadPercent === null ? 'Downloading' : `Downloading ${downloadPercent}%`
}

/** "Step 2 of 3 · Waiting for active work": the step line of a toast or a tooltip. */
export function serverUpdateStepLine(progress: ServerUpdateProgress): string {
  const number = progress.steps.findIndex((step) => step.state === 'current') + 1
  return `Step ${number} of ${progress.steps.length} · ${progress.current}`
}
