import type { SshAddProgress } from '@solus/contracts/remote-machines'
import type { StatusCardState, StatusCardStep } from '@solus/contracts/types'


export type SshAddStanding = 'running' | 'failed' | 'done'

export interface SshAddCardInput {
  target: string
  standing: SshAddStanding
  resultMessage: string
  error: string
}

export function sshAddStatusCard(progress: readonly SshAddProgress[], input: SshAddCardInput): StatusCardState {
  const steps: StatusCardStep[] = []
  for (const event of progress) {
    const index = steps.findIndex((step) => step.id === event.step)
    const step: StatusCardStep = { id: event.step, label: event.message, status: 'done' }
    if (event.percent !== undefined) step.percent = event.percent
    if (index >= 0) steps.splice(index, 1)
    steps.push(step)
  }
  const last = steps.at(-1)
  if (last && input.standing === 'running') last.status = 'active'
  if (last && input.standing === 'failed') {
    last.status = 'error'
    if (input.error) last.detail = input.error
  }
  for (const step of steps) if (step.status !== 'active') delete step.percent
  if (input.standing !== 'failed') {
    steps.push(input.standing === 'done'
      ? { id: 'connected', label: input.resultMessage || 'Connected', status: 'done' }
      : { id: 'connected', label: 'Connected', status: 'pending' })
  }
  return {
    id: `ssh-add:${progress[0]?.requestId ?? 'pending'}`,
    title: `Adding ${input.target}`,
    icon: 'server',
    status: input.standing === 'running' ? 'active' : input.standing === 'failed' ? 'error' : 'done',
    steps,
  }
}
