import {
  GitMergeIcon,
  GitPullRequestIcon,
  GitPullRequestClosedIcon,
  GitPullRequestDraftIcon,
} from '../../ui/octicons'
import type { PrStackMembership, PullRequest } from '@solus/contracts/providers'
import type { PrGuideStatus, ReviewLensJob } from '@solus/contracts/review'
import { z } from 'zod'
import {
  absoluteTime,
  compactRelativeTime,
  personFrom,
  type ListChecksSpec,
  type ListGroupSpec,
  type ListIcon,
  type ListRevealSpec,
  type ListRowSpec,
  type ListTint,
} from '../../ui/list-page/list-page'
import { Clock, CircleAlert, CircleMinus, ClipboardCheck, Aperture } from '@lucide/svelte'
import { relativeTime, type PrSortMode } from './pr-utils'
import { hasMergeConflicts } from '../../pr-review/lib/merge-readiness'
import { PR_STATUS_TONE } from './pr-row-styles'

export interface PrRowLabel {
  name: string
  color: string
}

export type PrVerdict = 'approved' | 'changes-requested'

export interface PrRowSpec extends ListRowSpec {
  status: PrStatusKey
  conflictLabel: string | null
  verdict: PrVerdict | null
  repo: string
  project: string | null
  labels: PrRowLabel[]
  moreLabels: number
  updated: string
  stack: PrStackMembership | null
}

export const PR_LIST_ROW_HEIGHT = 62
export const PR_LIST_SPLIT_ROW_HEIGHT = 76

export const PR_LIST_LOAD_CAP = 500

const LABELS_SHOWN = 3

export interface PrStatusGlyph {
  icon: ListIcon
  label: string
  toneClass: string
}

export function prStatusGlyph(status: PrStatusKey): PrStatusGlyph {
  switch (status) {
    case 'open':
      return { icon: GitPullRequestIcon, label: 'Open', toneClass: PR_STATUS_TONE.open }
    case 'draft':
      return { icon: GitPullRequestDraftIcon, label: 'Draft', toneClass: PR_STATUS_TONE.draft }
    case 'merged':
      return { icon: GitMergeIcon, label: 'Merged', toneClass: PR_STATUS_TONE.merged }
    case 'closed':
      return { icon: GitPullRequestClosedIcon, label: 'Closed', toneClass: PR_STATUS_TONE.closed }
  }
}

export interface PrRowContext {
  guideStatus?: (pr: PullRequest) => PrGuideStatus | undefined
  lensJob?: (pr: PullRequest) => ReviewLensJob | null
  hasLens?: (pr: PullRequest) => boolean
  isMine: (pr: PullRequest) => boolean
  isReviewRequested?: (pr: PullRequest) => boolean
}

function guideChips(pr: PullRequest, ctx: PrRowContext): ListRowSpec['chips'] {
  const status = ctx.guideStatus?.(pr)
  if (!status) return []
  const states = {
    ready: { label: 'Review guide available', statusIcon: undefined, tint: 'success' },
    outdated: { label: 'Review guide outdated', statusIcon: CircleAlert, tint: 'warning' },
    queued: { label: 'Review guide queued', statusIcon: Clock, tint: 'neutral' },
    generating: { label: 'Generating review guide', statusIcon: undefined, tint: 'info' },
    failed: { label: 'Review guide generation failed', statusIcon: CircleAlert, tint: 'failure' },
    cancelled: { label: 'Review guide generation cancelled', statusIcon: CircleMinus, tint: 'neutral' },
  } satisfies Record<PrGuideStatus, { label: string; statusIcon: ListIcon | undefined; tint: ListTint }>
  return [{ ...states[status], icon: ClipboardCheck, iconOnly: true, pulsing: status === 'generating' }]

}

function lensChips(pr: PullRequest, ctx: PrRowContext): ListRowSpec['chips'] {
  const status = ctx.lensJob?.(pr)?.status
  if (!status || status === 'outdated') {
    return ctx.hasLens?.(pr) ? [{ label: 'Review lens available', tint: 'success', icon: Aperture, iconOnly: true }] : []
  }
  const states = {
    ready: { label: 'Review lens ready', statusIcon: undefined, tint: 'success' },
    queued: { label: 'Review lens queued', statusIcon: Clock, tint: 'neutral' },
    generating: { label: 'Generating review lens', statusIcon: undefined, tint: 'info' },
    failed: { label: 'Review lens failed', statusIcon: CircleAlert, tint: 'failure' },
    cancelled: { label: 'Review lens cancelled', statusIcon: CircleMinus, tint: 'neutral' },
  } satisfies Record<Exclude<ReviewLensJob['status'], 'outdated'>, { label: string; statusIcon: ListIcon | undefined; tint: ListTint }>
  return [{ ...states[status], icon: Aperture, iconOnly: true, pulsing: status === 'generating' }]
}

function rowLabels(pr: PullRequest): Pick<PrRowSpec, 'labels' | 'moreLabels'> {
  return {
    labels: pr.labels.slice(0, LABELS_SHOWN).map(({ name, color }) => ({ name, color })),
    moreLabels: Math.max(0, pr.labels.length - LABELS_SHOWN),
  }
}

export type PrStatusKey = 'open' | 'draft' | 'merged' | 'closed'

export const PR_STATUS_OPTIONS: { value: PrStatusKey; label: string }[] = [
  { value: 'open', label: 'Open' },
  { value: 'draft', label: 'Draft' },
  { value: 'merged', label: 'Merged' },
  { value: 'closed', label: 'Closed' },
]

export const OPEN_PR_STATUS_KEYS: PrStatusKey[] = ['open', 'draft']

const LEGACY_REVIEWER_LOGIN = z.string()

export function prStatusOf(pr: PullRequest): PrStatusKey {
  if (pr.state === 'merged') return 'merged'
  if (pr.state === 'closed') return 'closed'
  return pr.draft ? 'draft' : 'open'
}

export function prFetchScope(statuses: readonly string[]): 'open' | 'closed' | 'all' {
  const wantsOpen = statuses.includes('open') || statuses.includes('draft')
  const wantsClosed = statuses.includes('merged') || statuses.includes('closed')
  if (wantsOpen && wantsClosed) return 'all'
  return wantsClosed ? 'closed' : 'open'
}

const BRANCH_PRINTS_WHOLE = 26
const BRANCH_HEAD = 12
const BRANCH_TAIL = 9

export function shortBranch(ref: string): string {
  if (ref.length <= BRANCH_PRINTS_WHOLE) return ref
  return `${ref.slice(0, BRANCH_HEAD)}…${ref.slice(-BRANCH_TAIL)}`
}

function revealFor(pr: PullRequest, stackParent: number | null): ListRevealSpec | undefined {
  if (!pr.headRef && stackParent === null) return undefined
  return {
    label: pr.headRef ? shortBranch(pr.headRef) : '',
    title: pr.headRef,
    lead: stackParent === null ? undefined : `stacked on #${stackParent}`,
  }
}

function checksFor(pr: PullRequest): ListChecksSpec {
  if (pr.checksState === 'failing') return { state: 'failing', label: 'Checks failing' }
  if (pr.checksState === 'passing') return { state: 'passing', label: 'Checks passing' }
  if (pr.checksState === 'pending') return { state: 'pending', label: 'Checks running' }
  return { state: 'none', label: '' }
}

export function prRow(
  pr: PullRequest,
  ctx: PrRowContext,
  now: number,
  stackParent: number | null = null,
  key: string = String(pr.number),
  project: string | null = null,
): PrRowSpec {
  const reviewers = (pr.requestedReviewers ?? []).map((reviewer) => {
    const legacyLogin = LEGACY_REVIEWER_LOGIN.safeParse(reviewer)
    return legacyLogin.success
      ? personFrom(legacyLogin.data)
      : personFrom(reviewer.login, undefined, reviewer.avatarUrl)
  })
  return {
    key,
    ident: `#${pr.number}`,
    title: pr.title,
    status: prStatusOf(pr),
    conflictLabel: hasMergeConflicts(pr)
      ? pr.defaultBranch ? `Conflicts with ${pr.defaultBranch}` : 'Conflicts'
      : null,
    verdict: pr.reviewStatus === 'approved' || pr.reviewStatus === 'changes-requested' ? pr.reviewStatus : null,
    repo: `${pr.baseRepo.owner}/${pr.baseRepo.repo}`,
    project,
    ...rowLabels(pr),
    updated: relativeTime(pr.updatedAt, now),
    stack: pr.stack ?? null,
    chips: [...guideChips(pr, ctx), ...lensChips(pr, ctx)],
    reveal: revealFor(pr, stackParent),
    checks: checksFor(pr),
    meta: '',
    churn: pr.additions + pr.deletions > 0 ? { additions: pr.additions, deletions: pr.deletions } : undefined,
    people: [personFrom(pr.author, undefined, pr.authorAvatarUrl), ...reviewers],
    time: compactRelativeTime(pr.updatedAt, now),
    timeTitle: absoluteTime(pr.updatedAt),
  }
}

export type PrSectionKey = 'authored' | 'review-requested' | 'others' | 'all'

export interface PrSection {
  key: PrSectionKey
  label: string
  prs: PullRequest[]
}

const SECTION_LABELS = {
  authored: 'Authored',
  'review-requested': 'Review requested',
  others: 'Others',
} satisfies Record<Exclude<PrSectionKey, 'all'>, string>

export function isAuthoredBy(pr: PullRequest, viewerLogin: string | null): boolean {
  return !!viewerLogin && pr.author.toLowerCase() === viewerLogin.toLowerCase()
}

export function isReviewRequestedFrom(pr: PullRequest, viewerLogin: string | null): boolean {
  const login = viewerLogin?.toLowerCase()
  return !!login && !!pr.requestedReviewers?.some((reviewer) => reviewer.login.toLowerCase() === login)
}

export function prSections(prs: readonly PullRequest[], ctx: Pick<PrRowContext, 'isMine' | 'isReviewRequested'>): PrSection[] {
  const authored: PullRequest[] = []
  const reviewRequested: PullRequest[] = []
  const others: PullRequest[] = []
  for (const pr of prs) {
    if (ctx.isMine(pr)) authored.push(pr)
    else if (pr.needsMyReview || ctx.isReviewRequested?.(pr)) reviewRequested.push(pr)
    else others.push(pr)
  }
  const sections: PrSection[] = [
    { key: 'authored', label: SECTION_LABELS.authored, prs: authored },
    { key: 'review-requested', label: SECTION_LABELS['review-requested'], prs: reviewRequested },
    { key: 'others', label: SECTION_LABELS.others, prs: others },
  ]
  return sections.filter((section) => section.prs.length > 0)
}

export function showsPrSections(involvement: PrListView['involvement'], query: string): boolean {
  return involvement === 'all' && query.trim().length === 0
}

export function flatPrSection(prs: PullRequest[]): PrSection[] {
  return prs.length > 0 ? [{ key: 'all', label: 'Pull requests', prs }] : []
}

export function prTimeLabelsMoved(prs: readonly PullRequest[], shown: number, next: number): boolean {
  return prs.some((pr) =>
    compactRelativeTime(pr.updatedAt, shown) !== compactRelativeTime(pr.updatedAt, next)
    || relativeTime(pr.updatedAt, shown) !== relativeTime(pr.updatedAt, next))
}

export function prGroups(
  sections: PrSection[],
  ctx: PrRowContext,
  now: number,
  keyFor?: (pr: PullRequest) => string,
  projectOf?: (pr: PullRequest) => string | null,
): ListGroupSpec<PrRowSpec>[] {
  return sections.map((section) => ({
    key: section.key,
    label: section.label,
    rows: section.prs.map((pr) => prRow(pr, ctx, now, null, keyFor?.(pr), projectOf?.(pr) ?? null)),
  }))
}

export interface PrListView {
  guide: 'all' | 'has-guide'
  lens: 'all' | 'has-lens'
  query: string
  statusKeys: string[]
  sortMode: PrSortMode
  involvement: 'all' | 'created' | 'assigned' | 'review-requested' | 'others'
  author: string | null
  label: string | null
  labels?: string[]
  labelGroups?: string[][]
  excludedLabels?: string[]
  draft: 'all' | 'ready' | 'draft'
  review: 'all' | 'approved' | 'changes-requested' | 'review-required' | 'no-reviews'
  checks: 'all' | 'passing' | 'pending' | 'failing'
  collapsedGroups: Record<string, boolean>
  selectedNumber: number | null
  scrollTop: number
  openNumber: number | null
  panelFullScreen: boolean
}

export function emptyListView(): PrListView {
  return {
    guide: 'all',
    lens: 'all',
    query: '',
    statusKeys: [...OPEN_PR_STATUS_KEYS],
    sortMode: 'updated',
    involvement: 'all',
    author: null,
    label: null,
    draft: 'all',
    review: 'all',
    checks: 'all',
    collapsedGroups: {},
    selectedNumber: null,
    scrollTop: 0,
    openNumber: null,
    panelFullScreen: false,
  }
}
