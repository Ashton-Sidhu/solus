import type { StatusCardState, StatusCardStep } from '@solus/contracts/types'
import { AGENT_SETUP_STEP, CODEBASE_COPY_STEP_LABEL, WORKTREE_SETUP_STEPS } from '@solus/contracts/setup-card'

export type RemoteDispatchPhase = 'connecting' | 'repository' | 'ready'

export interface RemoteDispatchCardOptions {
  tabId: string
  hostLabel: string
  phase: RemoteDispatchPhase
  copiesCodebase?: boolean
  error?: {
    step: 'connection' | 'repository'
    message: string
  }
}

const FUTURE_STEPS: StatusCardStep[] = [...WORKTREE_SETUP_STEPS, AGENT_SETUP_STEP].map((step): StatusCardStep => ({ ...step, status: 'pending' }))

export function buildRemoteDispatchCard(options: RemoteDispatchCardOptions): StatusCardState {
  const { tabId, hostLabel, phase, copiesCodebase, error } = options
  const connectionDone = phase !== 'connecting' || error?.step === 'repository'
  const repositoryDone = phase === 'ready'
  const connectionStep: StatusCardStep = {
      id: 'connection',
      label: `Connecting to ${hostLabel}`,
      status: error?.step === 'connection' ? 'error' : connectionDone ? 'done' : 'active',
    }
  if (error?.step === 'connection') connectionStep.detail = error.message
  const repositoryStep: StatusCardStep = {
      id: 'repository',
      label: copiesCodebase ? CODEBASE_COPY_STEP_LABEL : 'Preparing repository',
      status: error?.step === 'repository'
        ? 'error'
        : repositoryDone
          ? 'done'
          : phase === 'repository'
            ? 'active'
            : 'pending',
    }
  if (error?.step === 'repository') repositoryStep.detail = error.message
  const steps: StatusCardStep[] = [
    connectionStep,
    repositoryStep,
    ...FUTURE_STEPS.map((step) => ({ ...step })),
  ]
  const card: StatusCardState = {
    id: `remote-dispatch-${tabId}`,
    title: error ? `Couldn’t prepare ${hostLabel}` : `Starting on ${hostLabel}`,
    icon: 'server',
    status: error ? 'error' : 'active',
    steps,
  }
  return card
}

export function mergeRemoteDispatchProgress(
  current: StatusCardState | null,
  incoming: StatusCardState,
): StatusCardState {
  if (!current?.id.startsWith('remote-dispatch-') || !incoming.id.startsWith('worktree-')) {
    return incoming
  }
  const hostPreparesRepository = incoming.steps.some((step) => step.id === 'repository')
  const preparationSteps = current.steps
    .filter((step) => step.id === 'connection' || (step.id === 'repository' && !hostPreparesRepository))
    .map((step) => ({ ...step, status: 'done' as const, detail: undefined }))
  return {
    ...incoming,
    id: current.id,
    title: incoming.status === 'error' ? incoming.title : current.title,
    icon: current.icon,
    steps: [...preparationSteps, ...incoming.steps],
  }
}
