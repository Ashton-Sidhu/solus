import type { PrChecksSummary } from '@solus/contracts/checks-types'
import type { PrLifecycleAction, PrPendingWorkflowRuns, PullRequest } from '@solus/contracts/providers'
import type { MergeMethod } from '@solus/contracts/types'
import { isFailing } from '../../prs/lib/checks'
import { MERGE_METHOD_OPTIONS, defaultMergeMethod } from './merge-method'

/**
 * One reading of whether a pull request can land, shared by the pull request
 * page's status card and the project rail's pull request row. Both surfaces
 * say the same three things from it: the state, what stands in the way, and
 * the one move that changes it. They cannot disagree because there is one
 * table, walked in one order.
 *
 * The order is the order of blockers a reader must clear: a conflict first,
 * because nothing else can be judged until the branch merges cleanly; then
 * workflows that wait for approval, because their checks cannot run before it;
 * then the checks, then an out-of-date head; then the states that only ask for
 * patience.
 */
export type MergeReadinessKey =
  | 'merged'
  | 'closed'
  | 'draft'
  | 'ready'
  | 'checks'
  | 'workflows'
  | 'conflicts'
  | 'behind'
  | 'open'

/**
 * The move that changes the state. Host actions — merge, auto-merge, mark
 * ready, update branch — run against the code host on one click; agent actions
 * open a new session for the head branch — a draft composer with the prompt
 * filled in, or the conflict resolver's own session.
 */
export type MergeAction =
  | { kind: 'merge'; label: string; method: MergeMethod }
  | { kind: 'enable-auto-merge'; label: string; method: MergeMethod }
  | { kind: 'mark-ready'; label: string }
  | { kind: 'resolve-conflicts'; label: string }
  | { kind: 'fix-checks'; label: string }
  | { kind: 'update-branch'; label: string }
  /** The head the waiting runs belong to: the host refuses the approval if
   *  the branch moved since. */
  | { kind: 'approve-workflows'; label: string; headSha: string }

export interface MergeReadiness {
  key: MergeReadinessKey
  headline: string
  /** The quieter second line. Empty when there is nothing worth stating. */
  note: string
  blocked: boolean
  /** Null when the next step is someone else's — a reviewer, the host, CI. */
  action: MergeAction | null
}

export interface MergeReadinessInput {
  detail: PullRequest
  checks: PrChecksSummary | undefined
  /** The checks could not be read at all. Not the same as "no checks". */
  checksLoadFailed?: boolean
  /** Undefined when the surface has not read the threads — the project rail
   *  reads only what the host's detail says. */
  unresolvedCount?: number
  /** Undefined when the surface has not read the reviews — the project rail.
   *  The host's merge state then speaks for the approval requirement. */
  approvedReviewCount?: number
  openedTime?: string | null
  /** The workflow runs that wait for a maintainer, as last read. Undefined
   *  when the surface does not read them. Runs read for an older head are
   *  ignored. */
  pendingWorkflowRuns?: PrPendingWorkflowRuns
}

interface Blocker {
  key: MergeReadinessKey
  headline: string
  note: string
  blocked: boolean
  action: MergeAction | null
  /** Clears on its own — CI finishing, a reviewer approving — so the host's
   *  auto-merge can wait on it in the reader's place. */
  awaitsRequirements?: boolean
}

// `unstable` is GitHub's yellow button: mergeable, with a non-required status
// not passing. Whether a *required* check failed is the checks snapshot's
// answer, never this status — a commit with no checks at all can sit at
// `unstable`, and reading that as "fix failing checks" contradicted the
// "No checks" row beside it.
const HOST_MERGEABLE_STATUSES = new Set(['clean', 'has_hooks', 'unstable'])

function hostCanMerge(detail: PullRequest): boolean {
  return (
    detail.mergeable === true &&
    detail.mergeStateStatus !== null &&
    HOST_MERGEABLE_STATUSES.has(detail.mergeStateStatus)
  )
}

/**
 * The host has finished computing the merge and found it cannot happen.
 * `mergeable: null` is still computing, so it says nothing. The one
 * definition the list's chip, the status badge, and the readiness card share.
 */
export function hasMergeConflicts(detail: {
  state: PullRequest['state']
  mergeable?: boolean | null
  mergeStateStatus?: string | null
}): boolean {
  return (
    detail.state === 'open' &&
    (detail.mergeStateStatus === 'dirty' || detail.mergeable === false)
  )
}

function mergeStatusPending(detail: PullRequest): boolean {
  return detail.mergeStateStatus === null || detail.mergeStateStatus === 'unknown'
}

function belongsToStack(detail: PullRequest & { fullStack?: { layers: Array<{ number: number }> } | null }): boolean {
  return detail.stack !== null && (!!detail.stack || detail.fullStack?.layers.some((layer) => layer.number === detail.number) === true)
}

function viewerMayMerge(detail: PullRequest): boolean {
  return (
    !belongsToStack(detail) && detail.capabilities.actions.includes('merge') &&
    detail.viewerPermissions.actions.includes('merge') &&
    detail.capabilities.mergeMethods.length > 0
  )
}

/**
 * Whether an agent session for this branch is worth opening: the head lives in
 * the base repository, and the viewer may push there or wrote the pull request.
 * The host grants `ready` to exactly those two groups, so it stands in for
 * "may update the head" without a second permission read.
 */
function viewerMayUpdateHead(detail: PullRequest): boolean {
  return !detail.headRepo.isFork && detail.viewerPermissions.actions.includes('ready')
}

function mergeAction(detail: PullRequest): MergeAction | null {
  if (!viewerMayMerge(detail)) return null
  const method = defaultMergeMethod(detail.capabilities)
  const label =
    MERGE_METHOD_OPTIONS.find((option) => option.value === method)?.action ?? 'Merge pull request'
  return { kind: 'merge', label, method }
}

/**
 * Whether the host can arm its auto-merge here and this viewer may do it.
 * GitHub arms it only while the merge is held — `blocked` by a requirement or
 * `behind` its base. A pull request it could merge now (`clean`, `unstable`,
 * `has_hooks`) is refused with "Pull request is in clean status", and a status
 * still computing says nothing either way.
 */
function viewerMayAutoMerge(detail: PullRequest): boolean {
  return (
    !belongsToStack(detail) && (detail.mergeStateStatus === 'blocked' || detail.mergeStateStatus === 'behind') &&
    detail.capabilities.actions.includes('enable-auto-merge') &&
    detail.viewerPermissions.actions.includes('enable-auto-merge') &&
    detail.capabilities.mergeMethods.length > 0
  )
}

/** "Auto-merge (squash)": the move and the method it will land with. */
export function autoMergeLabel(method: MergeMethod): string {
  const label = MERGE_METHOD_OPTIONS.find((option) => option.value === method)?.label ?? 'Merge commit'
  return `Auto-merge (${label.toLowerCase()})`
}

/**
 * The armed state, said where the merge button would stand: "Auto-merge on
 * (squash)". Null unless the host holds a standing instruction to merge an open
 * pull request.
 */
export function armedAutoMergeLabel(detail: PullRequest): string | null {
  if (detail.state !== 'open' || detail.autoMergeEnabled !== true) return null
  if (!detail.autoMergeMethod) return 'Auto-merge on'
  return autoMergeLabel(detail.autoMergeMethod).replace('Auto-merge', 'Auto-merge on')
}

function autoMergeAction(detail: PullRequest): MergeAction | null {
  if (!viewerMayAutoMerge(detail)) return null
  const method = defaultMergeMethod(detail.capabilities)
  return { kind: 'enable-auto-merge', label: autoMergeLabel(method), method }
}

/** Which host actions the pull request menu offers beside the card's move. */
export interface PrMenuHostActions {
  enableAutoMerge: boolean
  disableAutoMerge: boolean
  /** Merge at once, for a reader whose card offers to wait instead. */
  mergeNow: boolean
  revert: boolean
  /** The method an armed or offered auto-merge names, which "Enable
   *  auto-merge" and "Merge now" use too, so the menu never lands a pull
   *  request differently from what the card says. */
  method: MergeMethod
}

/** True when the host offers `action` on this pull request and the viewer may take it. */
export function prActionAllowed(detail: PullRequest, action: PrLifecycleAction): boolean {
  return detail.capabilities.actions.includes(action) && detail.viewerPermissions.actions.includes(action)
}

export function prMenuHostActions(detail: PullRequest, primary: MergeAction | null): PrMenuHostActions {
  const may = (action: PrLifecycleAction) => prActionAllowed(detail, action)
  const open = detail.state === 'open'
  const armed = armedAutoMergeLabel(detail) !== null
  const landable = open && !detail.draft && !hasMergeConflicts(detail)
  const waiting = primary?.kind === 'enable-auto-merge' || armed
  const methods = detail.capabilities.mergeMethods
  const method =
    primary?.kind === 'enable-auto-merge'
      ? primary.method
      : detail.autoMergeMethod && methods.includes(detail.autoMergeMethod)
        ? detail.autoMergeMethod
        : defaultMergeMethod(detail.capabilities)
  return {
    enableAutoMerge: landable && !armed && primary?.kind !== 'enable-auto-merge' && viewerMayAutoMerge(detail),
    disableAutoMerge: !belongsToStack(detail) && open && armed && may('disable-auto-merge'),
    mergeNow: landable && waiting && viewerMayMerge(detail),
    revert: detail.state === 'merged' && may('revert'),
    method,
  }
}

function agentAction(
  detail: PullRequest,
  action: Extract<MergeAction, { kind: 'resolve-conflicts' | 'fix-checks' }>,
): MergeAction | null {
  return viewerMayUpdateHead(detail) ? action : null
}

/** The runs that wait for approval on the current head, or none. The status
 *  and the rail's Checks rows read this one rule, so they never disagree. */
export function waitingWorkflowRuns(detail: PullRequest, runs: PrPendingWorkflowRuns | undefined): PrPendingWorkflowRuns | null {
  return detail.state === 'open' && runs && runs.runs.length > 0 && runs.headSha === detail.headSha ? runs : null
}

function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? '' : 's'}`
}

function waiting(headline: string, note: string, awaitsRequirements = false): Blocker {
  return { key: 'open', headline, note, blocked: false, action: null, awaitsRequirements }
}

/** The branch's own state: a conflict, workflows that wait for approval, red
 *  checks, or a head behind its base. */
function branchBlockers(
  detail: PullRequest,
  checksState: PrChecksSummary['state'] | undefined,
  waitingRuns: PrPendingWorkflowRuns | null,
): Blocker[] {
  const base = detail.baseRef ?? 'main'
  const blockers: Blocker[] = []
  if (hasMergeConflicts(detail)) {
    blockers.push({
      key: 'conflicts',
      headline: `Conflicts with ${base}`,
      note: `Rebase onto ${base} to continue`,
      blocked: true,
      action: agentAction(detail, { kind: 'resolve-conflicts', label: 'Resolve conflicts with agent' }),
    })
  }
  if (waitingRuns) {
    const count = waitingRuns.runs.length
    const mayApprove = prActionAllowed(detail, 'approve-workflows')
    blockers.push({
      key: 'workflows',
      headline: 'Workflows need approval',
      note: mayApprove
        ? `${plural(count, 'workflow')} ${count === 1 ? 'waits' : 'wait'} for your approval`
        : `A maintainer must approve ${plural(count, 'workflow')}`,
      // Not a fault on the branch: the next step is a maintainer's.
      blocked: false,
      action: mayApprove
        ? { kind: 'approve-workflows', label: `Approve and run ${plural(count, 'workflow')}`, headSha: waitingRuns.headSha }
        : null,
    })
  }
  if (checksState === 'failing') {
    blockers.push({
      key: 'checks',
      headline: 'Checks need attention',
      note: 'Fix failing checks to continue',
      blocked: true,
      action: agentAction(detail, { kind: 'fix-checks', label: 'Fix failing checks with agent' }),
    })
  }
  if (detail.mergeStateStatus === 'behind') {
    blockers.push({
      key: 'behind',
      headline: 'Branch is out of date',
      note: `Update this branch with ${base}`,
      blocked: true,
      // The host brings the base in itself; no session is needed for it.
      action: viewerMayUpdateHead(detail) ? { kind: 'update-branch', label: 'Update branch' } : null,
    })
  }
  return blockers
}

/** The states that only ask for patience: CI, reviewers, the host itself. */
function waitingBlockers(
  { detail, checks, checksLoadFailed = false, unresolvedCount, approvedReviewCount }: MergeReadinessInput,
  checksCurrent: boolean,
  workflowsWait: boolean,
): Blocker[] {
  const blockers: Blocker[] = []
  if (checksLoadFailed) {
    blockers.push(waiting('Checks unavailable', 'Refresh the checks to continue'))
  } else if (checks && !workflowsWait && (!checksCurrent || checks.state === 'pending')) {
    // Checks held for approval do not finish by waiting, so "Wait for checks
    // to finish" would contradict the approval above it.
    blockers.push(
      waiting('Checks in progress', checksCurrent ? 'Wait for checks to finish' : 'Checks are refreshing', true),
    )
  }
  if (unresolvedCount) {
    blockers.push(waiting('Review in progress', plural(unresolvedCount, 'unresolved thread'), true))
  }
  // Without the reviews there is no count to compare. Zero would hold an
  // approved pull request forever, so the host's catch-all verdict decides.
  const remainingApprovals =
    approvedReviewCount === undefined ? 0 : (detail.requiredApprovingReviewCount ?? 0) - approvedReviewCount
  if (remainingApprovals > 0) {
    blockers.push(
      waiting('Review in progress', `${plural(remainingApprovals, 'approving review')} required`, true),
    )
  }
  return blockers
}

/** Everything standing between this pull request and a merge, worst first. */
function blockersOf(input: MergeReadinessInput): Blocker[] {
  const { detail, checks } = input
  // A result computed against a head the branch has since moved past is not
  // asserted either way — the same refusal the checks chip makes.
  const checksCurrent = !checks || checks.headSha === detail.headSha
  const waitingRuns = waitingWorkflowRuns(detail, input.pendingWorkflowRuns)
  const blockers = [
    ...branchBlockers(detail, checks && checksCurrent ? checks.state : undefined, waitingRuns),
    ...waitingBlockers(input, checksCurrent, waitingRuns !== null),
  ]
  // The host's own verdict is the catch-all: every blocker above already
  // explains a refusal, so this only speaks when none of them did.
  if (blockers.length === 0 && !hostCanMerge(detail)) {
    blockers.push(
      mergeStatusPending(detail)
        ? waiting('Merge status pending', 'GitHub is calculating merge readiness')
        : waiting('Review in progress', 'Merge requirements are still pending', true),
    )
  }
  return blockers
}

export function mergeReadiness(input: MergeReadinessInput): MergeReadiness {
  const { detail, checks, openedTime = null } = input
  const base = detail.baseRef ?? 'main'
  const opened = openedTime ? `Opened ${openedTime}` : ''

  if (detail.state === 'merged') {
    return { key: 'merged', headline: `Merged into ${base}`, note: opened, blocked: false, action: null }
  }
  if (detail.state === 'closed') {
    return { key: 'closed', headline: 'Closed', note: opened, blocked: false, action: null }
  }

  const blockers = blockersOf(input)
  if (detail.draft) {
    // A draft cannot merge whatever else is true, so the move is the one that
    // ends the draft; the note still names what waits behind it.
    return {
      key: 'draft',
      headline: 'Still a draft',
      note: blockers[0]?.note ?? opened,
      blocked: blockers.some((blocker) => blocker.blocked),
      action: detail.viewerPermissions.actions.includes('ready')
        ? { kind: 'mark-ready', label: 'Mark ready for review' }
        : null,
    }
  }
  const [first, second] = blockers
  // An armed auto-merge is the host's standing move: the card offers no merge
  // of its own beside it. A branch blocker still gets its fix, because the
  // host will wait forever on a conflict or a red check.
  const armed = armedAutoMergeLabel(detail) !== null
  if (!first) {
    // A red optional check does not hold the merge, but it is the one thing a
    // green card would otherwise hide — so it takes the note over the date.
    const optionalFailing =
      checks && checks.headSha === detail.headSha
        ? checks.optional.filter(isFailing).length
        : 0
    return {
      key: 'ready',
      headline: 'Ready to merge',
      note: optionalFailing > 0 ? `${plural(optionalFailing, 'optional check')} failing` : opened,
      blocked: false,
      action: armed ? null : mergeAction(detail),
    }
  }
  // The headline names the first blocker, so the note spends its one line on
  // the next one rather than saying the headline again.
  return {
    key: first.key,
    headline: first.headline,
    note: (second ?? first).note,
    blocked: first.blocked,
    // Nothing on the branch to fix, only something to wait for: the host can
    // do the waiting, so the move is to ask it to merge when it is done.
    action: first.awaitsRequirements
      ? armed ? null : autoMergeAction(detail)
      : first.action,
  }
}

export type MergeReadinessTone = 'positive' | 'negative' | 'review' | 'neutral'

/**
 * The colour the status card's glyph takes. It follows the same host palette
 * the list's status dots use — merged is purple, a blocker is red, ready is
 * green — and everything still in motion stays neutral, so the card is only
 * ever coloured when the colour says something the headline does not.
 */
export function readinessTone(key: MergeReadinessKey): MergeReadinessTone {
  switch (key) {
    case 'ready':
      return 'positive'
    case 'checks':
    case 'conflicts':
    case 'behind':
    case 'closed':
      return 'negative'
    case 'merged':
      return 'review'
    default:
      return 'neutral'
  }
}
