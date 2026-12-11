import type { PrLifecycleAction, PrMergeMethod, PrReviewVerdict, PrStateAction, PullRequest } from '@solus/contracts/providers'
import { canGiveVerdict } from './pr-presentation'


export interface PullRequestPermissions {
  connected: boolean
  verdicts: PrReviewVerdict[]
  canInlineComment: boolean
  canComment: boolean
  canReply: boolean
  canResolve: boolean
  mergeMethods: PrMergeMethod[]
  defaultMergeMethod: PrMergeMethod | null
  canMerge: boolean
  mergeUnavailableReason: string | null
  canEnableAutoMerge: boolean
  canDisableAutoMerge: boolean
  canUpdateBranch: boolean
  lifecycle: PrStateAction[]
  canRequestReviewers: boolean
  hasReviewerCandidates: boolean
  canManageLabels: boolean
  canEditPullRequest: boolean
  canUpdateHead: boolean
  canRevert: boolean
  canApproveWorkflows: boolean
  canMergeStack: boolean
  canEnableStackAutoMerge: boolean
  canDisableStackAutoMerge: boolean
}

const NONE: PullRequestPermissions = {
  connected: false, verdicts: [], canInlineComment: false, canComment: false, canReply: false, canResolve: false,
  mergeMethods: [], defaultMergeMethod: null, canMerge: false, mergeUnavailableReason: null, canEnableAutoMerge: false,
  canDisableAutoMerge: false, canUpdateBranch: false, lifecycle: [], canRequestReviewers: false, hasReviewerCandidates: false,
  canManageLabels: false, canEditPullRequest: false, canUpdateHead: false, canRevert: false, canApproveWorkflows: false,
  canMergeStack: false, canEnableStackAutoMerge: false, canDisableStackAutoMerge: false,
}

export function hasMergeConflicts(pr: Pick<PullRequest, 'state' | 'mergeable' | 'mergeStateStatus'>): boolean {
  return pr.state === 'open' && (pr.mergeStateStatus === 'dirty' || pr.mergeable === false)
}

function may(pr: PullRequest, action: PrLifecycleAction): boolean {
  return pr.capabilities.actions.includes(action) && pr.viewerPermissions.actions.includes(action)
}

function mayUpdateHead(pr: PullRequest): boolean {
  return !pr.headRepo.isFork && pr.viewerPermissions.actions.includes('ready')
}

function lifecycleAllowed(pr: PullRequest, action: PrStateAction): boolean {
  if (!may(pr, action)) return false
  if (action === 'reopen') return pr.state === 'closed'
  if (pr.state !== 'open') return false
  if (action === 'ready') return pr.draft
  if (action === 'draft') return !pr.draft
  return true
}

export function mergeUnavailableReason(pr: PullRequest, connected: boolean): string | null {
  if (pr.state === 'merged') return 'This pull request is merged.'
  if (pr.state === 'closed') return 'Reopen this pull request before you merge it.'
  if (!connected) return 'Connect to this host to merge.'
  if (!pr.capabilities.actions.includes('merge')) return 'This host cannot merge here.'
  if (!pr.viewerPermissions.actions.includes('merge')) return 'Your account cannot merge this pull request.'
  if (pr.draft) return 'Mark this draft ready for review before you merge it.'
  if (hasMergeConflicts(pr)) return 'Resolve the conflicts with the base branch before you merge.'
  if (pr.capabilities.mergeMethods.length === 0) return 'This repository allows no merge method.'
  return null
}

type ReviewPermissions = Pick<PullRequestPermissions, 'verdicts' | 'canInlineComment' | 'canComment' | 'canReply' | 'canResolve'>
type MergePermissions = Pick<PullRequestPermissions, 'mergeMethods' | 'defaultMergeMethod' | 'canMerge' | 'mergeUnavailableReason' | 'canEnableAutoMerge' | 'canDisableAutoMerge' | 'canUpdateBranch'>

function reviewPermissions(pr: PullRequest, viewerLogin: string | null): ReviewPermissions {
  const verdicts = pr.state === 'open' ? pr.capabilities.reviewVerdicts.filter((verdict) => canGiveVerdict(pr, verdict, viewerLogin)) : []
  return {
    verdicts,
    canInlineComment: verdicts.length > 0 && pr.capabilities.inlineComments && pr.viewerPermissions.comment,
    canComment: pr.viewerPermissions.comment,
    canReply: pr.capabilities.threadReplies && pr.viewerPermissions.comment,
    canResolve: pr.capabilities.threadResolution && pr.viewerPermissions.resolveThreads,
  }
}

function mergePermissions(pr: PullRequest, connected: boolean): MergePermissions {
  const open = pr.state === 'open'
  const mergeMethods = pr.capabilities.mergeMethods
  const reason = mergeUnavailableReason(pr, connected)
  const armed = open && pr.autoMergeEnabled === true
  const landable = open && !pr.draft && !hasMergeConflicts(pr)
  const held = pr.mergeStateStatus === 'blocked' || pr.mergeStateStatus === 'behind'
  return {
    mergeMethods,
    defaultMergeMethod: pr.capabilities.defaultMergeMethod ?? mergeMethods[0] ?? null,
    canMerge: reason === null,
    mergeUnavailableReason: reason,
    canEnableAutoMerge: landable && !armed && held && may(pr, 'enable-auto-merge') && mergeMethods.length > 0,
    canDisableAutoMerge: armed && may(pr, 'disable-auto-merge'),
    canUpdateBranch: open && pr.mergeStateStatus === 'behind' && mayUpdateHead(pr),
  }
}

export function pullRequestPermissions(pr: PullRequest | null, viewerLogin: string | null, connected: boolean): PullRequestPermissions {
  if (!pr) return { ...NONE, connected }
  const merge = mergePermissions(pr, connected)
  const facts = {
    hasReviewerCandidates: pr.capabilities.reviewerCandidates,
    canUpdateHead: mayUpdateHead(pr),
    mergeMethods: merge.mergeMethods,
    defaultMergeMethod: merge.defaultMergeMethod,
    mergeUnavailableReason: merge.mergeUnavailableReason,
  }
  if (!connected) return { ...NONE, ...facts }
  return {
    ...reviewPermissions(pr, viewerLogin),
    ...merge,
    ...facts,
    connected,
    lifecycle: (['ready', 'draft', 'close', 'reopen'] as const).filter((action) => lifecycleAllowed(pr, action)),
    canRequestReviewers: pr.state === 'open' && pr.capabilities.reviewerRequests && pr.viewerPermissions.requestReviewers,
    canManageLabels: pr.capabilities.labelManagement && pr.viewerPermissions.manageLabels,
    canEditPullRequest: pr.viewerPermissions.editPullRequest,
    canRevert: pr.state === 'merged' && may(pr, 'revert'),
    canApproveWorkflows: pr.state === 'open' && may(pr, 'approve-workflows'),
    canMergeStack: pr.state === 'open' && may(pr, 'merge-stack'),
    canEnableStackAutoMerge: pr.state === 'open' && pr.autoMergeEnabled !== true && may(pr, 'enable-stack-auto-merge'),
    canDisableStackAutoMerge: pr.state === 'open' && pr.autoMergeEnabled === true && may(pr, 'disable-stack-auto-merge'),
  }
}


