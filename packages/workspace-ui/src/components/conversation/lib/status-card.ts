import type { StatusCardState, StatusCardStep, StatusCardStepStatus, StatusCardSubstep } from '@solus/contracts/types'
import { formatStepDuration, setupSpanMs, stepDurationMs } from '@solus/contracts/setup-card'
import type { StepRailState } from '../../steps/lib/step-rail'

export interface StatusCardLine {
  type: string
  rail: string
}

export function statusCardLine(card: StatusCardState, clientTotalMs: number): StatusCardLine {
  if (card.status === 'error') return { type: 'failed', rail: '' }
  if (card.status === 'done') return { type: 'ready', rail: formatStepDuration(setupSpanMs(card) ?? clientTotalMs) }
  return { type: 'setting up', rail: '' }
}

export function showsStepDetail(step: Pick<StatusCardStep, 'detail' | 'status'>): boolean {
  return !!step.detail && (step.status === 'error' || step.status === 'warning')
}

export function stepRailStateOf(status: StatusCardStepStatus): StepRailState {
  switch (status) {
    case 'active': return 'current'
    case 'pending': return 'next'
    case 'error': return 'failed'
    default: return status
  }
}

export function stepTrailingNote(step: StatusCardStep, clientMs: number | undefined): string {
  if (step.status === 'active') {
    if (!step.substeps?.length) return ''
    const finished = step.substeps.filter((substep) => substep.status !== 'active' && substep.status !== 'pending').length
    return `${finished} of ${step.substeps.length}`
  }
  if (step.status === 'skipped') return 'skipped'
  const durationMs = stepDurationMs(step) ?? clientMs
  return durationMs === undefined ? '' : formatStepDuration(durationMs)
}

export type SetupOutputHome =
  | { kind: 'substep'; stepId: string; substepId: string }
  | { kind: 'step'; stepId: string }
  | { kind: 'end' }

export function setupOutputHome(card: Pick<StatusCardState, 'status' | 'steps' | 'output'>): SetupOutputHome | null {
  if (card.status !== 'error' || !card.output?.length) return null
  for (const step of card.steps) {
    const substep = step.substeps?.find((candidate) => candidate.status === 'error')
    if (substep) return { kind: 'substep', stepId: step.id, substepId: substep.id }
  }
  const failedStep = card.steps.find((step) => step.status === 'error')
  return failedStep ? { kind: 'step', stepId: failedStep.id } : { kind: 'end' }
}

export function substepElapsedNote(substep: Pick<StatusCardSubstep, 'status' | 'startedAt'>, now: number): string {
  if (substep.status !== 'active' || substep.startedAt === undefined) return ''
  return formatStepDuration(Math.max(0, now - substep.startedAt))
}

export function substepNote(substep: StatusCardSubstep): string {
  if (substep.status === 'active') return ''
  if (substep.status === 'skipped') return substep.detail ?? 'skipped'
  const durationMs = stepDurationMs(substep)
  return durationMs === undefined ? '' : formatStepDuration(durationMs)
}
