import type { AddMachineWay } from '@solus/contracts/add-machine'
import type { SshAddProgress } from '@solus/contracts/remote-machines'
import type { StatusCardState, StatusCardStep } from '@solus/contracts/types'
import { sshAddStatusCard, type SshAddStanding } from './ssh-progress'


export type AddMachineStanding = SshAddStanding | 'needs-auth'

export interface AddMachineProgressInput {
  attemptId: string
  way: AddMachineWay
  name: string
  sshTarget?: string
  sshSteps: readonly SshAddProgress[]
  standing: AddMachineStanding
  error: string
}

export function addMachineStatusCard(input: AddMachineProgressInput): StatusCardState {
  const steps = input.way === 'ssh' ? sshSteps(input) : pairSteps(input)
  return {
    id: `add-machine:${input.attemptId}`,
    title: `${input.standing === 'done' ? 'Added' : 'Adding'} ${input.name}`,
    icon: 'server',
    status: input.standing === 'running' ? 'active' : input.standing === 'done' ? 'done' : 'error',
    steps,
  }
}

function sshSteps(input: AddMachineProgressInput): StatusCardStep[] {
  const events = input.sshSteps.length > 0
    ? input.sshSteps
    : [{ requestId: input.attemptId, step: 'connect' as const, message: `Connecting to ${input.sshTarget ?? input.name}` }]
  const standing = input.standing === 'needs-auth' ? 'failed' : input.standing
  const { steps } = sshAddStatusCard(events, { target: input.name, standing, resultMessage: 'Connected', error: input.error })
  if (input.standing === 'needs-auth') {
    const last = steps.at(-1)
    if (last) last.status = 'warning'
  }
  return steps
}

function pairSteps(input: AddMachineProgressInput): StatusCardStep[] {
  const label = input.way === 'approve' ? `Waiting for approval on ${input.name}` : `Pairing with ${input.name}`
  const id = input.way === 'approve' ? 'approve' : 'pair'
  if (input.standing === 'running') {
    return [{ id, label, status: 'active' }, { id: 'connected', label: 'Connected', status: 'pending' }]
  }
  if (input.standing === 'done') {
    return [{ id, label, status: 'done' }, { id: 'connected', label: 'Connected', status: 'done' }]
  }
  const failed: StatusCardStep = { id, label, status: 'error' }
  if (input.error) failed.detail = input.error
  return [failed]
}
