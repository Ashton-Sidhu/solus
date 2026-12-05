import { prSortSchema } from '@solus/contracts/pr-views'
import { z } from 'zod'
import type { KeyValueStore } from '../../platform/ports'
import type { PullRequestListFilter } from '../prs/pull-request-directory'
import {
  DEFAULT_PULL_REQUEST_LIST_CONTROLS,
  type PullRequestInvolvement,
  type PullRequestListControls,
  type PullRequestListFilters,
  type PullRequestListSort,
} from '../prs/lib/pull-request-list'


export const THREAD_LIST_FILTERS_KEY = 'solus.mobile.threadListFilters'
export const PULL_REQUEST_LIST_FILTERS_KEY = 'solus.mobile.pullRequestListFilters'

export interface ThreadListFilters {
  environmentId: string | null
  projectKey: string | null
}

const ThreadListFiltersSchema = z.object({
  environmentId: z.string().nullable(),
  projectKey: z.string().nullable(),
})

export const DEFAULT_THREAD_LIST_FILTERS: ThreadListFilters = { environmentId: null, projectKey: null }

export interface PullRequestListProject {
  hostId: string
  projectPath: string
}

export interface PullRequestListPreferences {
  state: PullRequestListFilter['state']
  hostId: string | null
  project: PullRequestListProject | null
  involvement: PullRequestInvolvement
  filters: PullRequestListFilters
  sort: PullRequestListSort
}

const PullRequestListPreferencesSchema = z.object({
  state: z.enum(['open', 'closed', 'merged', 'all']),
  hostId: z.string().nullable(),
  project: z.object({ hostId: z.string(), projectPath: z.string() }).nullable(),
  involvement: z.enum(['all', 'authored', 'assigned', 'reviewing', 'others']),
  filters: z.object({
    guide: z.boolean().optional(),
    lens: z.boolean().optional(),
    labels: z.array(z.array(z.string())).optional(),
    excludedLabels: z.array(z.string()).optional(),
    author: z.string().optional(),
    draft: z.enum(['only', 'hide']).optional(),
    review: z.enum(['approved', 'changes-requested', 'review-required', 'none']).optional(),
    checks: z.enum(['pending', 'passing', 'failing']).optional(),
  }),
  sort: prSortSchema,
})

export const DEFAULT_PULL_REQUEST_LIST_PREFERENCES: PullRequestListPreferences = {
  state: 'open',
  hostId: null,
  project: null,
  involvement: DEFAULT_PULL_REQUEST_LIST_CONTROLS.involvement,
  filters: {},
  sort: DEFAULT_PULL_REQUEST_LIST_CONTROLS.sort,
}

function readSaved<T>(storage: KeyValueStore, key: string, schema: z.ZodType<T>, fallback: T): T {
  const raw = storage.getItem(key)
  if (!raw) return fallback
  try {
    const parsed = schema.safeParse(JSON.parse(raw))
    return parsed.success ? parsed.data : fallback
  } catch {
    return fallback
  }
}

export function readThreadListFilters(storage: KeyValueStore): ThreadListFilters {
  return readSaved(storage, THREAD_LIST_FILTERS_KEY, ThreadListFiltersSchema, DEFAULT_THREAD_LIST_FILTERS)
}

export function readPullRequestListPreferences(storage: KeyValueStore): PullRequestListPreferences {
  return readSaved(storage, PULL_REQUEST_LIST_FILTERS_KEY, PullRequestListPreferencesSchema, DEFAULT_PULL_REQUEST_LIST_PREFERENCES)
}

export function pullRequestPreferencesForHost(preferences: PullRequestListPreferences, hostId: string): PullRequestListPreferences {
  return {
    ...preferences,
    hostId,
    project: preferences.project?.hostId === hostId ? preferences.project : null,
  }
}

export interface PullRequestListScope {
  hostIds: string[]
  controls: PullRequestListControls
  hostId: string | null
  project: PullRequestListProject | null
}

export function resolvePullRequestListScope(preferences: PullRequestListPreferences, pairedHostIds: readonly string[]): PullRequestListScope {
  const hostId = preferences.hostId !== null && pairedHostIds.includes(preferences.hostId) ? preferences.hostId : null
  const project = preferences.project && pairedHostIds.includes(preferences.project.hostId) && (hostId === null || hostId === preferences.project.hostId)
    ? preferences.project
    : null
  const scopeHostId = project?.hostId ?? hostId
  const controls: PullRequestListControls = { state: preferences.state, involvement: preferences.involvement, filters: preferences.filters, sort: preferences.sort }
  if (scopeHostId) controls.hostId = scopeHostId
  if (project) controls.projectPath = project.projectPath
  return { hostIds: scopeHostId ? [scopeHostId] : [...pairedHostIds], controls, hostId, project }
}

export function activePullRequestFilterCount(preferences: PullRequestListPreferences): number {
  const { filters } = preferences
  return Number(preferences.state !== 'open')
    + Number(preferences.involvement !== 'all')
    + (filters.excludedLabels?.length ?? 0)
    + Number(!!filters.guide) + Number(!!filters.lens)
    + Number(Boolean(filters.author))
    + (filters.labels?.flat().length ?? 0)
    + Number(Boolean(filters.draft))
    + Number(Boolean(filters.review))
    + Number(Boolean(filters.checks))
    + Number(preferences.project !== null)
}
