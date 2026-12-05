import type { PullRequest } from '@solus/contracts/providers'
import type { PullRequestPermissions } from '../lib/pull-request-permissions'
import type { PullRequestDetail, PullRequestRef } from '../pull-request-directory'

export interface PullRequestView {
  readonly ref: PullRequestRef
  readonly detail: PullRequestDetail
  readonly pr: PullRequest
  readonly permissions: PullRequestPermissions
  readonly viewerLogin: string | null
}

export const OFFLINE_REASON = 'Connect to this host to make changes.'
