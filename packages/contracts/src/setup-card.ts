import type { SessionStatus, StatusCardState, StatusCardStep, StatusCardStepStatus } from './types'

export function worktreeSetupCardId(sessionId: string): string {
  return `worktree-${sessionId}`
}

export const WORKTREE_SETUP_STEPS = [
  { id: 'fetch', label: 'Fetch base branch' },
  { id: 'checkout', label: 'Check out files' },
  { id: 'submodules', label: 'Init submodules' },
] as const satisfies ReadonlyArray<Pick<StatusCardStep, 'id' | 'label'>>

export const CODEBASE_COPY_STEP_LABEL = 'Copying codebase'

export const SESSION_SYNC_SETUP_STEP = { id: 'sync', label: 'Syncing session' } as const satisfies Pick<StatusCardStep, 'id' | 'label'>

export const AGENT_SETUP_STEP = { id: 'agent', label: 'Start agent' } as const satisfies Pick<StatusCardStep, 'id' | 'label'>

export const PROJECT_SETUP_SCRIPT_STEP = { id: 'project_setup', label: 'Run the project setup script' } as const satisfies Pick<StatusCardStep, 'id' | 'label'>

export function pendingWorktreeSetupCard(sessionId: string, baseBranch: string): StatusCardState {
  return {
    id: worktreeSetupCardId(sessionId),
    title: 'Preparing worktree…',
    icon: 'git-branch',
    status: 'active',
    output: [`Creating worktree from ${baseBranch}`],
    worktreeBaseBranch: baseBranch,
    steps: [...WORKTREE_SETUP_STEPS, AGENT_SETUP_STEP].map((step, i): StatusCardStep => ({ ...step, status: i === 0 ? 'active' : 'pending' })),
  }
}

export function isWorktreeSetupCard(card: StatusCardState): boolean {
  return card.id.startsWith('worktree-')
}

export function isSessionWorktreeSetup(card: StatusCardState, sessionId: string): boolean {
  return card.id === worktreeSetupCardId(sessionId)
    && (card.icon === 'git-branch' || card.steps.some(step => step.id === 'checkout'))
}

const WORKTREE_STEP_IDS: ReadonlySet<string> = new Set(WORKTREE_SETUP_STEPS.map((step) => step.id))

export function mayWorkLocallyDuringSetup(card: StatusCardState): boolean {
  return card.status === 'active'
    && (isWorktreeSetupCard(card) || card.id.startsWith('remote-dispatch-'))
    && card.steps.some((step) => step.status === 'active' && WORKTREE_STEP_IDS.has(step.id))
}

export function settleSetupCard(card: StatusCardState, status: SessionStatus | undefined): StatusCardState {
  const succeeded = status === 'running' || status === 'idle' || status === 'completed'
  const isWorktree = card.icon === 'git-branch' || card.steps.some((step) => step.id === 'checkout')
  return {
    ...card,
    status: succeeded ? 'done' : 'error',
    title: succeeded
      ? (isWorktree ? 'Worktree ready' : 'Setup complete')
      : (isWorktree ? 'Worktree setup stopped' : 'Setup stopped'),
    steps: card.steps.map((step) => ({
      ...step,
      status: settledStepStatus(step.status, succeeded),
      ...(step.substeps && { substeps: step.substeps.map((substep) => ({ ...substep, status: settledStepStatus(substep.status, succeeded) })) }),
    })),
  }
}

function settledStepStatus(status: StatusCardStepStatus, succeeded: boolean): StatusCardStepStatus {
  if (status !== 'active' && status !== 'pending') return status
  return succeeded ? 'done' : status === 'active' ? 'error' : 'pending'
}

export function hostReportedSetup(card: StatusCardState): boolean {
  return card.steps.some((step) => step.startedAt !== undefined)
}

export function stepDurationMs(step: Pick<StatusCardStep, 'startedAt' | 'endedAt'>): number | undefined {
  return step.startedAt !== undefined && step.endedAt !== undefined ? step.endedAt - step.startedAt : undefined
}

export function setupSpanMs(card: StatusCardState): number | undefined {
  const starts = card.steps.flatMap((step) => step.startedAt ?? [])
  const ends = card.steps.flatMap((step) => step.endedAt ?? [])
  if (!starts.length || !ends.length) return undefined
  return Math.max(...ends) - Math.min(...starts)
}

export function formatStepDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms < 100) return ''
  const seconds = ms / 1000
  if (seconds < 10) return `${seconds.toFixed(1)}s`
  if (seconds < 60) return `${Math.round(seconds)}s`
  const minutes = Math.floor(seconds / 60)
  return `${minutes}m ${String(Math.round(seconds % 60)).padStart(2, '0')}s`
}

const RUNNING_STEP_PHRASES: Readonly<Partial<Record<string, string>>> = {
  repository: 'Preparing repository',
  fetch: 'Fetching base branch',
  checkout: 'Checking out files',
  submodules: 'Initializing submodules',
  agent: 'Starting agent',
}

export function setupActivityLabel(card: StatusCardState | null | undefined): string | null {
  if (card?.status !== 'active') return null
  const step = card.steps.findLast((candidate) => candidate.status === 'active')
  if (!step) return null
  const running = step.label === CODEBASE_COPY_STEP_LABEL ? step.label : RUNNING_STEP_PHRASES[step.id] ?? step.label
  const phrase = `${running}…`
  const percent = step.percent ?? step.substeps?.findLast((substep) => substep.status === 'active')?.percent
  return percent === undefined ? phrase : `${phrase} ${percent}%`
}

export function setupOutputTail(output: readonly string[] | undefined, size = 8): string {
  return output?.slice(-size).join('\n') ?? ''
}
