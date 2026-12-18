import type { PrSort } from '@solus/contracts/pr-views'
import { comparePrs } from '@solus/client-core/pr-sort'
import { hostSearchQuery, prSearchUrl, withMenuQualifiers } from '@solus/client-core/pr-host-query'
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
  const query = { text: prSearchUrl(text) ? '' : text, qualifiers: {} }
  return hostSearchQuery(withMenuQualifiers(query, { labels, excludedLabels, author, draft }))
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



export function pullRequestLabelColor(color: string | null | undefined): string | null {
  const hex = color?.replace(/^#/, '')
  return hex && /^[\da-f]{6}$/i.test(hex) ? `#${hex}` : null
}

export interface PullRequestListFolder {
  hostId: string
  projectPath: string
  folderName: string
}

export interface PullRequestListNotice {
  hostId: string
  folderName: string
  message: string
}

export function pullRequestListFolders(listings: readonly { hostId: string; listing: HostPullRequests | null }[]): PullRequestListFolder[] {
  return listings
    .flatMap(({ hostId, listing }) => (listing?.projects ?? []).map((project) => ({ hostId, projectPath: project.projectPath, folderName: project.folderName })))
    .sort((a, b) => a.folderName.localeCompare(b.folderName) || a.hostId.localeCompare(b.hostId))
}

export function pullRequestListNotices(listings: readonly { hostId: string; listing: HostPullRequests | null }[]): PullRequestListNotice[] {
  return listings.flatMap(({ hostId, listing }) => (listing?.projects ?? []).flatMap((project) =>
    project.kind === 'error' ? [{ hostId, folderName: project.folderName, message: project.message }] : []))
}

export function continuablePullRequestFolders(listing: HostPullRequests | null): string[] {
  return (listing?.projects ?? []).flatMap((project) => project.kind === 'page' && project.hasMore && project.cursor ? [project.projectPath] : [])
}

export function rowsInFolders(rows: readonly PullRequestRow[], foldersByHost: ReadonlyMap<string, readonly string[]> | null): readonly PullRequestRow[] {
  if (foldersByHost === null) return rows
  return rows.filter((row) => foldersByHost.get(row.hostId)?.includes(row.projectPath) ?? false)
}

export function pullRequestLabelColors(labels: readonly { name: string; color: string | null | undefined }[]): Readonly<Record<string, string>> {
  const colors: Record<string, string> = Object.create(null)
  for (const label of labels) {
    const key = label.name.toLowerCase()
    const color = pullRequestLabelColor(label.color)
    if (color && !(key in colors)) colors[key] = color
  }
  return colors
}

export function pullRequestRowLabelColors(rows: readonly PullRequestRow[]): Readonly<Record<string, string>> {
  return pullRequestLabelColors(rows.flatMap((row) => row.pr.labels))
}

export function pullRequestSelectionKey(hostId: string, pr: Pick<PullRequest, 'baseRepo' | 'number'>): string {
  return `${hostId}:${pr.baseRepo.host}:${pr.baseRepo.owner}/${pr.baseRepo.repo}:${pr.number}`
}
