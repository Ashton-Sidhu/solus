import type { PrSort } from '@solus/contracts/pr-views'
import { comparePrs } from '@solus/client-core/pr-sort'
import { hostSearchQuery, withMenuQualifiers } from '@solus/client-core/pr-host-query'
import type { PrChecksState } from '@solus/contracts/checks-types'
import type { PullRequest } from '@solus/contracts/providers'
import type { HostPullRequests } from '../pull-request-directory'


export interface PullRequestRow {
  hostId: string
  projectPath: string
  folderName: string
  pr: PullRequest
  checks: PrChecksState | null
}

export type PullRequestInvolvement = 'all' | 'authored' | 'assigned' | 'reviewing' | 'others'
export type PullRequestListSort = PrSort
export type PullRequestReviewFilter = 'approved' | 'changes-requested' | 'review-required' | 'none'

export interface PullRequestListFilters {
  guide?: boolean
  lens?: boolean
  labels?: string[][]
  excludedLabels?: string[]
  author?: string
  draft?: 'only' | 'hide'
  review?: PullRequestReviewFilter
  checks?: Exclude<PrChecksState, 'none'>
}

export interface PullRequestListControls {
  state?: 'open' | 'closed' | 'merged' | 'all'
  involvement: PullRequestInvolvement
  filters: PullRequestListFilters
  hostId?: string
  projectPath?: string
  sort: PullRequestListSort
}

export const DEFAULT_PULL_REQUEST_LIST_CONTROLS: PullRequestListControls = {
  involvement: 'all',
  filters: {},
  sort: 'updated',
}

export function pullRequestRowKey(row: Pick<PullRequestRow, 'hostId' | 'pr'>): string {
  return `${row.hostId}\u0000${pullRequestRepositoryKey(row.pr)}#${row.pr.number}`
}

export function pullRequestRepositoryKey(pr: Pick<PullRequest, 'baseRepo'>): string {
  return `${pr.baseRepo.host}/${pr.baseRepo.owner}/${pr.baseRepo.repo}`.toLowerCase()
}

export function pullRequestRows(listings: readonly { hostId: string; listing: HostPullRequests | null }[], previous: readonly PullRequestRow[] = []): PullRequestRow[] {
  const held = new Map(previous.map((row) => [row.pr, row]))
  const rows: PullRequestRow[] = []
  for (const { hostId, listing } of listings) {
    for (const project of listing?.projects ?? []) {
      if (project.kind !== 'page') continue
      for (const pr of project.prs) {
        const kept = held.get(pr)
        rows.push(kept && kept.hostId === hostId && kept.projectPath === project.projectPath && kept.folderName === project.folderName ? kept : {
          hostId,
          projectPath: project.projectPath,
          folderName: project.folderName,
          pr,
          checks: pr.checksState && pr.checksState !== 'none' ? pr.checksState : null,
        })
      }
    }
  }
  return rows
}

const normalize = (value: string) => value.toLowerCase()

export function pullRequestHostQuery(text: string, filters: PullRequestListFilters): string {
  const { labels, excludedLabels, author, draft } = filters
  return hostSearchQuery(withMenuQualifiers({ text, qualifiers: {} }, { labels, excludedLabels, author, draft }))
}

export function filterPullRequestRows(
  rows: readonly PullRequestRow[],
  controls: PullRequestListControls,
  viewerOf: (hostId: string) => string | null,
  connectedHostIds?: ReadonlySet<string>,
): PullRequestRow[] {
  const kept = rows.filter((row) => {
    if (controls.hostId && row.hostId !== controls.hostId) return false
    if (controls.projectPath && row.projectPath !== controls.projectPath) return false
    if (controls.state && controls.state !== 'all' && row.pr.state !== controls.state) return false
    const viewer = viewerOf(row.hostId)
    return matchesInvolvement(row.pr, controls.involvement, viewer) && matchesFilters(row, controls.filters, viewer)
  })
  const reachable = (row: PullRequestRow) => !connectedHostIds || connectedHostIds.has(row.hostId)
  const unique = new Map<string, PullRequestRow>()
  for (const row of kept) {
    const key = `${pullRequestRepositoryKey(row.pr)}#${row.pr.number}`
    const held = unique.get(key)
    if (!held || (!reachable(held) && reachable(row))) unique.set(key, row)
  }
  return Array.from(unique.values()).sort((a, b) => comparePrs(a.pr, b.pr, controls.sort))
}

function matchesInvolvement(pr: PullRequest, involvement: PullRequestInvolvement, viewer: string | null): boolean {
  const authored = viewer !== null && normalize(pr.author) === normalize(viewer)
  if (involvement === 'assigned') return viewer !== null && !!pr.assignees?.some((assignee) => normalize(assignee) === normalize(viewer))
  if (involvement === 'authored') return authored
  const reviewing = !!pr.needsMyReview || (viewer !== null && !!pr.requestedReviewers?.some((person) => normalize(person.login) === normalize(viewer)))
  if (involvement === 'reviewing') return reviewing
  if (involvement === 'others') return !authored && !reviewing
  return true
}

function matchesFilters(row: PullRequestRow, filters: PullRequestListFilters, viewer: string | null): boolean {
  const { pr } = row
  if ((filters.draft === 'only' && !pr.draft) || (filters.draft === 'hide' && pr.draft)) return false
  if (filters.author) {
    const author = filters.author === 'me' ? viewer : filters.author
    if (!author || normalize(pr.author) !== normalize(author)) return false
  }
  if (filters.review && !matchesReview(pr.reviewStatus, filters.review)) return false
  if (filters.checks && row.checks && row.checks !== filters.checks) return false
  const labels = new Set(pr.labels.map((label) => normalize(label.name)))
  if (filters.labels?.some((group) => !group.some((label) => labels.has(normalize(label))))) return false
  return !filters.excludedLabels?.some((label) => labels.has(normalize(label)))
}

function matchesReview(status: PullRequest['reviewStatus'], filter: PullRequestReviewFilter): boolean {
  if (filter === 'none') return status === undefined || status === 'no-reviews'
  return status === undefined || status === filter
}

export interface PullRequestListFacets {
  authors: string[]
  labels: string[]
}

export function pullRequestListFacets(rows: readonly PullRequestRow[]): PullRequestListFacets {
  const sorted = (values: Iterable<string>) => Array.from(new Set(values)).sort((a, b) => a.localeCompare(b))
  return {
    authors: sorted(rows.map((row) => row.pr.author)),
    labels: sorted(rows.flatMap((row) => row.pr.labels.map((label) => label.name))),
  }
}

export function hostNoticesSummary(noticeCount: number, rowCount: number): string | null {
  if (noticeCount === 0 || rowCount === 0) return null
  return `${noticeCount} ${noticeCount === 1 ? 'host' : 'hosts'} could not be read`
}

export function pullRequestRowReviewStatus(pr: Pick<PullRequest, 'reviewStatus' | 'needsMyReview'>): { label: string; accessibleLabel: string; tone: 'danger' | 'success' | 'warning' | 'muted' } | null {
  if (pr.reviewStatus === 'changes-requested') return { label: 'Changes', accessibleLabel: 'Changes requested', tone: 'danger' }
  if (pr.reviewStatus === 'approved') return { label: 'Approved', accessibleLabel: 'Reviews approved', tone: 'success' }
  if (pr.needsMyReview) return { label: 'Your review', accessibleLabel: 'Your review requested', tone: 'warning' }
  if (pr.reviewStatus === 'review-required') return { label: 'Review', accessibleLabel: 'Review required', tone: 'muted' }
  return null
}

export function pullRequestLabelColor(color: string | null | undefined): string | null {
  const hex = color?.replace(/^#/, '')
  return hex && /^[\da-f]{6}$/i.test(hex) ? `#${hex}` : null
}
