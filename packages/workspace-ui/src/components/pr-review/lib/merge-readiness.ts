import type { PrChecksSummary } from '@solus/contracts/checks-types'
import type { PrLifecycleAction, PrPendingWorkflowRuns, PullRequest } from '@solus/contracts/providers'
import type { MergeMethod } from '@solus/contracts/types'
import { isFailing } from '../../prs/lib/checks'
import { MERGE_METHOD_OPTIONS, defaultMergeMethod } from './merge-method'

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

export type MergeAction =
  | { kind: 'merge'; label: string; method: MergeMethod }
  | { kind: 'enable-auto-merge'; label: string; method: MergeMethod }
  | { kind: 'mark-ready'; label: string }
  | { kind: 'resolve-conflicts'; label: string }
  | { kind: 'fix-checks'; label: string }
  | { kind: 'update-branch'; label: string }
  | { kind: 'approve-workflows'; label: string; headSha: string }

export interface MergeReadiness {
  key: MergeReadinessKey
  headline: string
  note: string
  blocked: boolean
  action: MergeAction | null
}

export interface MergeReadinessInput {
  detail: PullRequest
  checks: PrChecksSummary | undefined
  checksLoadFailed?: boolean
  unresolvedCount?: number
  approvedReviewCount?: number
  openedTime?: string | null
  pendingWorkflowRuns?: PrPendingWorkflowRuns
}

interface Blocker {
  key: MergeReadinessKey
  headline: string
  note: string
  blocked: boolean
  action: MergeAction | null
  awaitsRequirements?: boolean
}



const HOST_MERGEABLE_STATUSES = new Set(['clean', 'has_hooks', 'unstable'])

function hostCanMerge(detail: PullRequest): boolean {
  return (
    detail.mergeable === true &&
    detail.mergeStateStatus !== null &&
    HOST_MERGEABLE_STATUSES.has(detail.mergeStateStatus)
  )
}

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

function viewerMayAutoMerge(detail: PullRequest): boolean {
  return (
    !belongsToStack(detail) && (detail.mergeStateStatus === 'blocked' || detail.mergeStateStatus === 'behind') &&
    detail.capabilities.actions.includes('enable-auto-merge') &&
    detail.viewerPermissions.actions.includes('enable-auto-merge') &&
    detail.capabilities.mergeMethods.length > 0
  )
}

export function autoMergeLabel(method: MergeMethod): string {
  const label = MERGE_METHOD_OPTIONS.find((option) => option.value === method)?.label ?? 'Merge commit'
  return `Auto-merge (${label.toLowerCase()})`
}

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

export interface PrMenuHostActions {
  enableAutoMerge: boolean
  disableAutoMerge: boolean
  mergeNow: boolean
  revert: boolean
  method: MergeMethod
}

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

export function waitingWorkflowRuns(detail: PullRequest, runs: PrPendingWorkflowRuns | undefined): PrPendingWorkflowRuns | null {
  return detail.state === 'open' && runs && runs.runs.length > 0 && runs.headSha === detail.headSha ? runs : null
}

function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? '' : 's'}`
}

function waiting(headline: string, note: string, awaitsRequirements = false): Blocker {
  return { key: 'open', headline, note, blocked: false, action: null, awaitsRequirements }
}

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
      action: viewerMayUpdateHead(detail) ? { kind: 'update-branch', label: 'Update branch' } : null,
    })
  }
  return blockers
}

function waitingBlockers(
  { detail, checks, checksLoadFailed = false, unresolvedCount, approvedReviewCount }: MergeReadinessInput,
  checksCurrent: boolean,
  workflowsWait: boolean,
): Blocker[] {
  const blockers: Blocker[] = []
  if (checksLoadFailed) {
    blockers.push(waiting('Checks unavailable', 'Refresh the checks to continue'))
  } else if (checks && !workflowsWait && (!checksCurrent || checks.state === 'pending')) {
    blockers.push(
      waiting('Checks in progress', checksCurrent ? 'Wait for checks to finish' : 'Checks are refreshing', true),
    )
  }
  if (unresolvedCount) {
    blockers.push(waiting('Review in progress', plural(unresolvedCount, 'unresolved thread'), true))
  }
  const remainingApprovals =
    approvedReviewCount === undefined ? 0 : (detail.requiredApprovingReviewCount ?? 0) - approvedReviewCount
  if (remainingApprovals > 0) {
    blockers.push(
      waiting('Review in progress', `${plural(remainingApprovals, 'approving review')} required`, true),
    )
  }
  return blockers
}

function blockersOf(input: MergeReadinessInput): Blocker[] {
  const { detail, checks } = input
  const checksCurrent = !checks || checks.headSha === detail.headSha
  const waitingRuns = waitingWorkflowRuns(detail, input.pendingWorkflowRuns)
  const blockers = [
    ...branchBlockers(detail, checks && checksCurrent ? checks.state : undefined, waitingRuns),
    ...waitingBlockers(input, checksCurrent, waitingRuns !== null),
  ]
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
  const armed = armedAutoMergeLabel(detail) !== null
  if (!first) {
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
  return {
    key: first.key,
    headline: first.headline,
    note: (second ?? first).note,
    blocked: first.blocked,
    action: first.awaitsRequirements
      ? armed ? null : autoMergeAction(detail)
      : first.action,
  }
}

export type MergeReadinessTone = 'positive' | 'negative' | 'review' | 'neutral'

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
