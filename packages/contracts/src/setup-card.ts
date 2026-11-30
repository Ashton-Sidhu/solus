import type { SessionStatus, StatusCardState, StatusCardStep, StatusCardStepStatus } from './types'

/** The host's card for the worktree it prepares before a new run starts. */
export function worktreeSetupCardId(sessionId: string): string {
  return `worktree-${sessionId}`
}

/** The steps of a new worktree, in order, after any copy of the repository.
 *  The fetch and the checkout can be active at the same time. */
export const WORKTREE_SETUP_STEPS = [
  { id: 'fetch', label: 'Fetch base branch' },
  { id: 'checkout', label: 'Check out files' },
  { id: 'submodules', label: 'Init submodules' },
] as const satisfies ReadonlyArray<Pick<StatusCardStep, 'id' | 'label'>>

/** The label of the `repository` step of a Run on send that copies its codebase: each member is a sub-step. */
export const CODEBASE_COPY_STEP_LABEL = 'Copying codebase'

/** The setup step that makes a host current for a session before its provider starts (docs/plans/continue-on-another-host.md decision 13). */
export const SESSION_SYNC_SETUP_STEP = { id: 'sync', label: 'Syncing session' } as const satisfies Pick<StatusCardStep, 'id' | 'label'>

/** The last step of every host setup card: the workspace links and the agent starts. */
export const AGENT_SETUP_STEP = { id: 'agent', label: 'Start agent' } as const satisfies Pick<StatusCardStep, 'id' | 'label'>

/**
 * The host's worktree card at its first step, before git does any work. The
 * host publishes this card when it starts the worktree; a client shows the same
 * card at Send, so the host's card replaces it with no change.
 */
export function pendingWorktreeSetupCard(sessionId: string, baseBranch: string): StatusCardState {
  return {
    id: worktreeSetupCardId(sessionId),
    title: 'Preparing worktree…',
    icon: 'git-branch',
    status: 'active',
    output: [`Creating worktree from ${baseBranch}`],
    worktreeBaseBranch: baseBranch,
    // The host stamps the first step's start time on its next card.
    steps: [...WORKTREE_SETUP_STEPS, AGENT_SETUP_STEP].map((step, i): StatusCardStep => ({ ...step, status: i === 0 ? 'active' : 'pending' })),
  }
}

export function isWorktreeSetupCard(card: StatusCardState): boolean {
  return card.id.startsWith('worktree-')
}

/** A session start can use the same card id when it only prepares a repository. */
export function isSessionWorktreeSetup(card: StatusCardState, sessionId: string): boolean {
  return card.id === worktreeSetupCardId(sessionId)
    && (card.icon === 'git-branch' || card.steps.some(step => step.id === 'checkout'))
}

const WORKTREE_STEP_IDS: ReadonlySet<string> = new Set(WORKTREE_SETUP_STEPS.map((step) => step.id))

/**
 * Whether the person can stop this setup and work in the project folder: the
 * host makes a worktree now. A Run on card keeps the client's id when the
 * host's card joins it, so its steps decide.
 */
export function mayWorkLocallyDuringSetup(card: StatusCardState): boolean {
  return card.status === 'active'
    && (isWorktreeSetupCard(card) || card.id.startsWith('remote-dispatch-'))
    && card.steps.some((step) => step.status === 'active' && WORKTREE_STEP_IDS.has(step.id))
}

/**
 * An active setup card once the session left `connecting`. A run that started
 * or ended means setup succeeded; any other status means setup stopped. A live
 * card and a replayed card settle the same way.
 */
export function settleSetupCard(card: StatusCardState, status: SessionStatus | undefined): StatusCardState {
  const succeeded = status === 'running' || status === 'idle' || status === 'completed'
  // A Run on card keeps the client's server icon, but it made a worktree too.
  const isWorktree = card.icon === 'git-branch' || card.steps.some((step) => step.id === 'checkout')
  return {
    ...card,
    status: succeeded ? 'done' : 'error',
    title: succeeded
      ? (isWorktree ? 'Worktree ready' : 'Setup complete')
      : (isWorktree ? 'Worktree setup stopped' : 'Setup stopped'),
    // The sub-steps of a step settle by the same rule as the step.
    steps: card.steps.map((step) => ({
      ...step,
      status: settledStepStatus(step.status, succeeded),
      ...(step.substeps && { substeps: step.substeps.map((substep) => ({ ...substep, status: settledStepStatus(substep.status, succeeded) })) }),
    })),
  }
}

/** A skipped step and a step with a warning keep their status: setup went on past them. */
function settledStepStatus(status: StatusCardStepStatus, succeeded: boolean): StatusCardStepStatus {
  if (status !== 'active' && status !== 'pending') return status
  return succeeded ? 'done' : status === 'active' ? 'error' : 'pending'
}

/** The host did setup work for this card: a step has the host's start time.
 *  A card the client showed at Send has none until the host confirms it. */
export function hostReportedSetup(card: StatusCardState): boolean {
  return card.steps.some((step) => step.startedAt !== undefined)
}

/** How long a step or a sub-step took, from the host's times. Undefined while
 *  it runs or when the card has no times. */
export function stepDurationMs(step: Pick<StatusCardStep, 'startedAt' | 'endedAt'>): number | undefined {
  return step.startedAt !== undefined && step.endedAt !== undefined ? step.endedAt - step.startedAt : undefined
}

/** From the first step's start to the last step's end, from the host's times.
 *  Steps that ran at the same time count once. */
export function setupSpanMs(card: StatusCardState): number | undefined {
  const starts = card.steps.flatMap((step) => step.startedAt ?? [])
  const ends = card.steps.flatMap((step) => step.endedAt ?? [])
  if (!starts.length || !ends.length) return undefined
  return Math.max(...ends) - Math.min(...starts)
}

/** `0.4s`, `2.1s`, `1m 04s` — the rail is narrow, so nothing wider. */
export function formatStepDuration(ms: number): string {
  // A time that rounds to 0.0s says nothing.
  if (!Number.isFinite(ms) || ms < 100) return ''
  const seconds = ms / 1000
  if (seconds < 10) return `${seconds.toFixed(1)}s`
  if (seconds < 60) return `${Math.round(seconds)}s`
  const minutes = Math.floor(seconds / 60)
  return `${minutes}m ${String(Math.round(seconds % 60)).padStart(2, '0')}s`
}

/** How the status row says each setup step while it runs. Other steps use their label. */
const RUNNING_STEP_PHRASES: Readonly<Partial<Record<string, string>>> = {
  repository: 'Preparing repository',
  fetch: 'Fetching base branch',
  checkout: 'Checking out files',
  submodules: 'Initializing submodules',
  agent: 'Starting agent',
}

/**
 * What the conversation's status row says while a setup card runs: the step
 * that runs now, with its percentage. When the fetch and the checkout run at
 * the same time, the later step speaks. Null when no setup runs.
 */
export function setupActivityLabel(card: StatusCardState | null | undefined): string | null {
  if (card?.status !== 'active') return null
  const step = card.steps.findLast((candidate) => candidate.status === 'active')
  if (!step) return null
  const running = step.label === CODEBASE_COPY_STEP_LABEL ? step.label : RUNNING_STEP_PHRASES[step.id] ?? step.label
  const phrase = `${running}…`
  return step.percent === undefined ? phrase : `${phrase} ${step.percent}%`
}

/** The end of the setup output, for the terminal panel: the error is the last thing git prints. */
export function setupOutputTail(output: readonly string[] | undefined, size = 8): string {
  return output?.slice(-size).join('\n') ?? ''
}
