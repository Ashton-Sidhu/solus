import { prSortSchema } from '@solus/contracts/pr-views'
import type { PullRequest } from '@solus/contracts/providers'
import { z } from 'zod'
import type { PrListView } from './prs-list-view'

type ListStorage = Pick<Storage, 'getItem' | 'setItem'>

function deviceStorage(): ListStorage | undefined {
  return globalThis.localStorage
}


const PREFERENCES_KEY = 'solus.prs.preferences'

export type PrListPreferences = Pick<
  PrListView,
  'sortMode' | 'statusKeys' | 'involvement' | 'author' | 'label' | 'labelGroups' | 'labels' | 'excludedLabels' | 'draft' | 'review' | 'checks' | 'guide' | 'lens'
>

const bounded = z.string().max(200)
const preferencesSchema = z.object({
  sortMode: prSortSchema,
  statusKeys: z.array(z.enum(['open', 'draft', 'merged', 'closed'])).max(4),
  involvement: z.enum(['all', 'created', 'assigned', 'review-requested', 'others']),
  author: bounded.nullable(),
  label: bounded.nullable(),
  labelGroups: z.array(z.array(bounded).max(20)).max(20).optional(),
  labels: z.array(bounded).max(100).optional(),
  excludedLabels: z.array(bounded).max(100).optional(),
  draft: z.enum(['all', 'ready', 'draft']),
  review: z.enum(['all', 'approved', 'changes-requested', 'review-required', 'no-reviews']),
  checks: z.enum(['all', 'passing', 'pending', 'failing']),
  guide: z.enum(['all', 'has-guide']),
  lens: z.enum(['all', 'has-lens']).default('all'),
})

export function readPrListPreferences(storage: ListStorage | undefined = deviceStorage()): PrListPreferences | null {
  try {
    const raw = storage?.getItem(PREFERENCES_KEY)
    if (!raw) return null
    const parsed = preferencesSchema.safeParse(JSON.parse(raw))
    return parsed.success ? parsed.data : null
  } catch {
    return null
  }
}

export function prListPreferencesOf(view: PrListView): PrListPreferences {
  return {
    sortMode: view.sortMode,
    statusKeys: [...view.statusKeys],
    involvement: view.involvement,
    author: view.author,
    label: view.label,
    labels: view.labels,
    labelGroups: view.labelGroups,
    excludedLabels: view.excludedLabels,
    draft: view.draft,
    review: view.review,
    checks: view.checks,
    guide: view.guide,
    lens: view.lens,
  }
}

export function writePrListPreferences(
  preferences: PrListPreferences,
  storage: ListStorage | undefined = deviceStorage(),
): void {
  try {
    storage?.setItem(PREFERENCES_KEY, JSON.stringify(preferences))
  } catch {
  }
}


const SNAPSHOT_PREFIX = 'solus.prs.list:'
const SNAPSHOT_MAX_ROWS = 99
const SNAPSHOT_MAX_AGE_MS = 7 * 24 * 60 * 60_000
const SNAPSHOT_VERSION = 1

export type PrListScopeKey = string

export interface PrListSnapshotProject {
  serverId: string
  projectRoot: string
  items: PullRequest[]
}

export interface PrListSnapshot {
  state: 'open' | 'closed' | 'all'
  savedAt: number
  projects: PrListSnapshotProject[]
}

const snapshotRowSchema = z.object({
  number: z.number(),
  url: z.string(),
  title: z.string(),
  headSha: z.string(),
  baseRepo: z.object({ host: z.string(), owner: z.string(), repo: z.string() }),
  author: z.string(),
  authorAvatarUrl: z.string(),
  state: z.enum(['open', 'closed', 'merged']),
  createdAt: z.string(),
  updatedAt: z.string(),
  draft: z.boolean(),
  labels: z.array(z.object({ name: z.string(), color: z.string() })),
  additions: z.number(),
  deletions: z.number(),
  headRef: z.string(),
  defaultBranch: z.string().nullable().optional(),
})
const snapshotRow = z.custom<PullRequest>((value) => snapshotRowSchema.safeParse(value).success)

const snapshotSchema = z.object({
  version: z.literal(SNAPSHOT_VERSION),
  state: z.enum(['open', 'closed', 'all']),
  savedAt: z.number(),
  projects: z.array(z.object({
    serverId: z.string(),
    projectRoot: z.string(),
    items: z.array(snapshotRow),
  })),
})

export function readPrListSnapshot(
  scope: PrListScopeKey,
  state: PrListSnapshot['state'],
  now = Date.now(),
  storage: ListStorage | undefined = deviceStorage(),
): PrListSnapshot | null {
  try {
    const raw = storage?.getItem(SNAPSHOT_PREFIX + scope)
    if (!raw) return null
    const parsed = snapshotSchema.safeParse(JSON.parse(raw))
    if (!parsed.success) return null
    const snapshot = parsed.data
    if (snapshot.state !== state || now - snapshot.savedAt > SNAPSHOT_MAX_AGE_MS) return null
    return { state: snapshot.state, savedAt: snapshot.savedAt, projects: snapshot.projects }
  } catch {
    return null
  }
}

function snapshotRowOf(pr: PullRequest): PullRequest {
  return {
    number: pr.number,
    url: pr.url,
    title: pr.title,
    headSha: pr.headSha,
    baseSha: pr.baseSha,
    baseRepo: { ...pr.baseRepo },
    headRepo: { ...pr.headRepo },
    author: pr.author,
    authorAvatarUrl: pr.authorAvatarUrl,
    state: pr.state,
    createdAt: pr.createdAt,
    updatedAt: pr.updatedAt,
    draft: pr.draft,
    labels: pr.labels.map(({ name, color }) => ({ name, color })),
    additions: pr.additions,
    deletions: pr.deletions,
    body: '',
    baseRef: pr.baseRef,
    defaultBranch: pr.defaultBranch,
    headRef: pr.headRef,
    changedFiles: pr.changedFiles,
    mergeable: pr.mergeable,
    mergeStateStatus: pr.mergeStateStatus,
    capabilities: pr.capabilities,
    viewerPermissions: pr.viewerPermissions,
    requestedReviewers: pr.requestedReviewers?.map(({ login, avatarUrl }) => ({ login, avatarUrl })),
    assignees: pr.assignees ? [...pr.assignees] : undefined,
    reviewAttention: pr.reviewAttention,
    needsMyReview: pr.needsMyReview,
    reviewStatus: pr.reviewStatus,
  }
}

export function writePrListSnapshot(
  scope: PrListScopeKey,
  snapshot: PrListSnapshot,
  storage: ListStorage | undefined = deviceStorage(),
): void {
  let budget = SNAPSHOT_MAX_ROWS
  const projects = snapshot.projects.flatMap((project) => {
    const items = project.items.slice(0, budget).map(snapshotRowOf)
    budget -= items.length
    return items.length > 0 ? [{ ...project, items }] : []
  })
  try {
    storage?.setItem(
      SNAPSHOT_PREFIX + scope,
      JSON.stringify({ version: SNAPSHOT_VERSION, state: snapshot.state, savedAt: snapshot.savedAt, projects }),
    )
  } catch {
  }
}
