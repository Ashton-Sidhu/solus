
import type { Issue, IssueSourceState } from '@solus/contracts/task-types'
import { issueSourceProvider } from '@solus/contracts/task-sources'

export function matchesTaskQuery(task: Pick<Issue, 'title' | 'reference' | 'labels'>, query: string): boolean {
  const needle = query.trim().toLowerCase()
  if (!needle) return true
  return `${task.title} ${task.reference ?? ''} ${task.labels.join(' ')}`.toLowerCase().includes(needle)
}

export function withProviderMatches<T extends { id: string }>(listed: readonly T[], providerMatches: readonly T[]): T[] {
  const ids = new Set(listed.map((task) => task.id))
  return [...listed, ...providerMatches.filter((task) => !ids.has(task.id))]
}

export function tasksOfSources<T extends Pick<Issue, 'placements'>>(tasks: readonly T[], sourceKeys: ReadonlySet<string>): T[] {
  return tasks.filter((task) => task.placements.some((placement) => sourceKeys.has(placement.sourceKey)))
}

export function taskCountsBySource(tasks: readonly Pick<Issue, 'placements'>[]): Map<string, number> {
  const counts = new Map<string, number>()
  for (const task of tasks) {
    for (const placement of task.placements) counts.set(placement.sourceKey, (counts.get(placement.sourceKey) ?? 0) + 1)
  }
  return counts
}

export interface SourcesSyncState {
  syncedAt: number | null
  fromCache: boolean
}

export function sourcesSyncState(sources: readonly Pick<IssueSourceState, 'fetchedAt' | 'health'>[]): SourcesSyncState {
  const readTimes = sources.flatMap((source) => (source.fetchedAt === undefined ? [] : [source.fetchedAt]))
  return {
    syncedAt: readTimes.length ? Math.min(...readTimes) : null,
    fromCache: sources.some((source) => source.health !== 'ok' && source.fetchedAt !== undefined),
  }
}

export interface SourcesFailure {
  kind: 'github-auth' | 'jira-auth' | 'generic'
  title: string
  detail: string
  key: string
}

const AUTH_HEALTHS = new Set<IssueSourceState['health']>(['not_connected', 'reconnect'])

export function sourcesFailure(sources: readonly IssueSourceState[]): SourcesFailure | null {
  const failed = sources.filter((source) => source.health !== 'ok')
  if (!failed.length) return null
  const authOf = (provider: 'github' | 'jira') =>
    failed.filter((source) => AUTH_HEALTHS.has(source.health) && issueSourceProvider(source.source) === provider)
  const kind = authOf('github').length ? 'github-auth' : authOf('jira').length ? 'jira-auth' : 'generic'
  const title = kind === 'github-auth'
    ? 'Connect GitHub to load issues.'
    : kind === 'jira-auth' ? 'Connect Atlassian to load issues.' : 'Couldn’t load issues.'
  const [first] = failed
  const detail = failed.length === 1
    ? `${first.label}: ${first.message ?? 'the provider did not answer the last read.'}`
    : `${failed.length} issue sources cannot be read: ${failed.map((source) => source.label).join(', ')}.`
  const key = failed.map((source) => `${source.sourceKey}:${source.health}`).sort().join('|')
  return { kind, title, detail, key }
}
