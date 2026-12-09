import { isServerUpdateActive, type ServerUpdateOperation } from '@solus/contracts/server-update'
import type { HostUpdateStatus } from '@solus/contracts/host-update-types'

export type ServerUpdateStepState = 'done' | 'current' | 'pending'

export interface ServerUpdateStep {
  key: 'download' | 'wait' | 'restart'
  label: string
  state: ServerUpdateStepState
}

export interface ServerUpdateProgress {
  version: string
  steps: ServerUpdateStep[]
  current: string
  fraction: number
  downloadPercent: number | null
}

const STEPS = [
  { key: 'download', label: 'Download', phase: 'downloading' },
  { key: 'wait', label: 'Wait for active work', phase: 'waiting' },
  { key: 'restart', label: 'Restart', phase: 'restarting' },
] as const

export function settledHostUpdate(status: HostUpdateStatus): HostUpdateStatus {
  const serverUpdate = status.serverUpdate
  const operation = serverUpdate?.operation
  if (!serverUpdate || !operation || !isServerUpdateActive(operation) || status.currentVersion !== operation.version) return status
  return { ...status, serverUpdate: { ...serverUpdate, operation: { ...operation, phase: 'succeeded', progress: undefined } } }
}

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
  if (downloadPercent === 100) return 'Verifying'
  return downloadPercent === null ? 'Downloading' : `Downloading ${downloadPercent}%`
}

export function serverUpdateStepLabel(progress: ServerUpdateProgress): string {
  const number = progress.steps.findIndex((step) => step.state === 'current') + 1
  return `Step ${number} of ${progress.steps.length}`
}

export function serverUpdateStepLine(progress: ServerUpdateProgress): string {
  return `${serverUpdateStepLabel(progress)} · ${progress.current}`
}
