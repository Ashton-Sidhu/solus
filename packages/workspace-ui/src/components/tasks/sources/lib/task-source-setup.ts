import { parseManualTaskSource } from '@solus/client-core/task-source-input'
export { parseManualTaskSource } from '@solus/client-core/task-source-input'

import type { PersonalSettings } from '@solus/contracts/settings'
import { MAX_ISSUE_SOURCES, issueSourceKey, type IssueSource } from '@solus/contracts/task-sources'
import type { IssueSourceHealth, IssueSourceOptions, IssueSourceState } from '@solus/contracts/task-types'

type TaskSourceConfig = Pick<PersonalSettings, 'issueSources'>

export const SOURCE_KIND_NAMES = {
  'github-repo': 'GitHub repository',
  'github-project': 'GitHub Project',
  'jira-project': 'Jira project',
  'linear-team': 'Linear team',
  'jira-board': 'Jira board',
} satisfies Record<IssueSource['kind'], string>

export function taskSourceLabel(source: IssueSource): string {
  switch (source.kind) {
    case 'github-repo':
      return `${source.owner}/${source.repo}`
    case 'github-project':
      return `${source.owner} #${source.number}`
    case 'linear-team': return source.teamKey
    case 'jira-project':
      return source.projectKey
    case 'jira-board':
      return `Board ${source.boardId}`
  }
}


export function withTaskSource(config: TaskSourceConfig, source: IssueSource): TaskSourceConfig | null {
  const sources = config.issueSources
  const sourceKey = issueSourceKey(source)
  if (sources.length >= MAX_ISSUE_SOURCES) return null
  if (sources.some((held) => issueSourceKey(held) === sourceKey)) return null
  return { issueSources: [...sources, source] }
}

export function withTaskSources(config: TaskSourceConfig, sources: readonly IssueSource[]): TaskSourceConfig | null {
  let next = config
  for (const source of sources) next = withTaskSource(next, source) ?? next
  return next === config ? null : next
}

export function withoutTaskSource(config: TaskSourceConfig, sourceKey: string): TaskSourceConfig {
  return { issueSources: config.issueSources.filter((held) => issueSourceKey(held) !== sourceKey) }
}


export type SourceHealthTone = 'warning' | 'failure'

export interface SourceHealthNote {
  label: string
  tone: SourceHealthTone
  message: string
}

const HEALTH_NOTES = {
  not_connected: { label: 'Not connected', tone: 'failure', message: 'Connect the provider to read this source.' },
  reconnect: { label: 'Needs sign-in', tone: 'failure', message: 'The connection lacks a permission this source needs.' },
  no_access: { label: 'No access', tone: 'failure', message: 'Your provider account cannot read this source.' },
  error: { label: 'Read failed', tone: 'failure', message: 'The provider did not answer the last read.' },
} satisfies Record<Exclude<IssueSourceHealth, 'ok'>, SourceHealthNote>

export function sourceHealthNote(state: Pick<IssueSourceState, 'health' | 'message' | 'truncated'>): SourceHealthNote | null {
  if (state.health !== 'ok') {
    const note = HEALTH_NOTES[state.health]
    return state.message ? { ...note, message: state.message } : note
  }
  if (state.truncated) {
    return {
      label: 'Truncated',
      tone: 'warning',
      message: 'This source holds more issues than Solus read. Search reaches the rest.',
    }
  }
  return null
}


export interface SourceStripRow {
  sourceKey: string
  source: IssueSource
  label: string
  state: IssueSourceState | null
}

export function sourceStripRows(config: TaskSourceConfig, states: readonly IssueSourceState[]): SourceStripRow[] {
  return config.issueSources.map((source) => {
    const sourceKey = issueSourceKey(source)
    const state = states.find((candidate) => candidate.sourceKey === sourceKey) ?? null
    return { sourceKey, source, label: state?.label ?? taskSourceLabel(source), state }
  })
}


export interface SourceChoice {
  source: IssueSource
  sourceKey: string
  label: string
  detail?: string
  searchText: string
}

export interface SourceChoiceGroup {
  kind: IssueSource['kind']
  choices: SourceChoice[]
}

export const SOURCE_KIND_SHORT_NAMES = {
  'github-repo': 'Repository',
  'github-project': 'Project',
  'jira-project': 'Jira project',
  'linear-team': 'Linear team',
  'jira-board': 'Jira board',
} satisfies Record<IssueSource['kind'], string>

export function sourceChoiceGroups(
  options: IssueSourceOptions,
  configured: readonly IssueSource[],
): SourceChoiceGroup[] {
  const held = new Set(configured.map(issueSourceKey))
  const group = (kind: IssueSource['kind'], sources: Array<{ source: IssueSource; label: string; detail?: string }>): SourceChoiceGroup => ({
    kind,
    choices: sources
      .map(({ source, label, detail }) => ({
        source,
        sourceKey: issueSourceKey(source),
        label,
        detail: detail ? `${SOURCE_KIND_SHORT_NAMES[kind]} · ${detail}` : SOURCE_KIND_SHORT_NAMES[kind],
        searchText: `${SOURCE_KIND_NAMES[kind]} ${label} ${detail ?? ''}`.toLowerCase(),
      }))
      .filter((choice, index, all) => !held.has(choice.sourceKey) && all.findIndex((other) => other.sourceKey === choice.sourceKey) === index),
  })

  const { github, jira } = options
  const cloudId = jira.cloudId

  const projectRepositories = github.projectRepositories ?? []
  const isProjectRepository = (repository: { owner: string; repo: string }) =>
    projectRepositories.some((project) => project.owner === repository.owner && project.repo === repository.repo)

  return [
    group('github-repo', [
      ...projectRepositories.map((repository) => ({ repository, detail: repository.isFork ? 'Your project, a fork' : 'Your project' })),
      ...github.repositories.filter((repository) => !isProjectRepository(repository)).map((repository) => ({ repository, detail: undefined })),
    ].map(({ repository, detail }) => ({
      source: { kind: 'github-repo', owner: repository.owner, repo: repository.repo },
      label: `${repository.owner}/${repository.repo}`,
      detail,
    }))),
    group('github-project', github.projects.map((project) => ({
      source: { kind: 'github-project', owner: project.owner, number: project.number },
      label: project.title,
      detail: `${project.owner} #${project.number}`,
    }))),
    group('linear-team', options.linear?.workspaceId ? options.linear.teams.map((team) => ({ source: { kind: 'linear-team', workspaceId: options.linear!.workspaceId!, teamId: team.id, teamKey: team.key }, label: team.key, detail: team.name })) : []),
    group('jira-project', cloudId ? jira.projects.map((project) => ({
      source: { kind: 'jira-project', cloudId, projectKey: project.projectKey },
      label: project.projectKey,
      detail: project.name,
    })) : []),
    group('jira-board', cloudId ? jira.boards.map((board) => ({
      source: { kind: 'jira-board', cloudId, boardId: board.boardId },
      label: board.name,
      detail: board.projectKey,
    })) : []),
  ]
}

export interface SourceConnectionNote {
  provider: 'github' | 'jira' | 'linear'
  text: string
}

export function sourceConnectionNotes(options: IssueSourceOptions): SourceConnectionNote[] {
  const { github, jira, linear } = options
  const notes: SourceConnectionNote[] = []
  if (!github.connected) notes.push({ provider: 'github', text: 'Connect GitHub to add repositories and Projects.' })
  else if (github.hasProjectScope === false) notes.push({ provider: 'github', text: 'Connect GitHub again to add Projects.' })
  if (!jira.connected) notes.push({ provider: 'jira', text: 'Connect Atlassian to add Jira projects and boards.' })
  else if (!jira.cloudId) notes.push({ provider: 'jira', text: 'This Atlassian connection does not reach Jira.' })
  else if (jira.boardsError) notes.push({ provider: 'jira', text: jira.boardsError })
  if (linear?.error) notes.push({ provider: 'linear', text: linear.error })
  else if (linear && !linear.connected) notes.push({ provider: 'linear', text: 'Connect Linear to add teams.' })
  return notes
}

export const SOURCE_PROVIDER_NAMES = { github: 'GitHub', jira: 'Jira', linear: 'Linear' } satisfies Record<SourceConnectionNote['provider'], string>

export function matchingChoices(group: SourceChoiceGroup, query: string): SourceChoice[] {
  const needle = query.trim().toLowerCase()
  return needle ? group.choices.filter((choice) => choice.searchText.includes(needle)) : group.choices
}



export function manualSourceChoice(
  query: string,
  configured: readonly IssueSource[],
  groups: readonly SourceChoiceGroup[],
): SourceChoice | null {
  const source = parseManualTaskSource(query)
  if (!source) return null
  const sourceKey = issueSourceKey(source)
  if (configured.some((held) => issueSourceKey(held) === sourceKey)) return null
  for (const group of groups) {
    const offered = group.choices.find((choice) => choice.sourceKey === sourceKey)
    if (offered) return offered
  }
  return {
    source,
    sourceKey,
    label: taskSourceLabel(source),
    detail: SOURCE_KIND_NAMES[source.kind],
    searchText: query.trim().toLowerCase(),
  }
}

export function manualSourceKey(query: string): string | null {
  const source = parseManualTaskSource(query)
  return source ? issueSourceKey(source) : null
}


export interface ProjectSourceRow {
  source: IssueSource
  sourceKey: string
  label: string
  isFork: boolean
  isAdded: boolean
}

export interface SetupProject {
  repositoryKey: string | null
  lastUsedAt: string
  originKey: string | null
}

export const MAX_SETUP_PROJECT_ROWS = 6

export function projectSourceRows(projects: readonly SetupProject[], configured: readonly IssueSource[]): ProjectSourceRow[] {
  const held = new Set(configured.map(issueSourceKey))
  const rows: ProjectSourceRow[] = []
  for (const project of [...projects].sort((a, b) => b.lastUsedAt.localeCompare(a.lastUsedAt))) {
    const [host, owner, repo, ...rest] = (project.repositoryKey ?? '').split('/')
    if (host !== 'github.com' || !owner || !repo || rest.length > 0) continue
    const source: IssueSource = { kind: 'github-repo', owner, repo }
    const sourceKey = issueSourceKey(source)
    if (rows.some((row) => row.sourceKey === sourceKey)) continue
    const isFork = project.originKey !== null && project.originKey !== project.repositoryKey
    rows.push({ source, sourceKey, label: `${owner}/${repo}`, isFork, isAdded: held.has(sourceKey) })
    if (rows.length === MAX_SETUP_PROJECT_ROWS) break
  }
  return rows
}
