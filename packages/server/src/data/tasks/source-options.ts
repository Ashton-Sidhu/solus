import { linearConnection } from './providers/linear-api'
import { z } from 'zod'
import type { IssueSourceOptions } from '@solus/contracts/task-types'
import type { AuthStatus } from '@solus/contracts/types'
import { connectedSite } from '../../atlassian/api'
import { createLogger } from '../../logger'
import { githubCredentials } from '../../providers/github/credentials'
import { classifyProviderFailure } from './providers/failures'
import { githubRun, jiraTransport } from './providers/registry'
import { TaskProviderError, type GithubRun, type JiraTransport } from './providers/types'


const log = createLogger('main', 'task-source-options')

const MAX_PROJECT_REPOSITORIES = 5

const MAX_OPTIONS = 50

const VIEWER_REPOSITORIES_QUERY = `
  query {
    viewer {
      repositories(first: ${MAX_OPTIONS}, orderBy: { field: PUSHED_AT, direction: DESC }, affiliations: [OWNER, COLLABORATOR, ORGANIZATION_MEMBER]) {
        nodes { owner { login } name }
      }
    }
  }
`

const VIEWER_PROJECTS_QUERY = `
  query {
    viewer {
      login
      projectsV2(first: ${MAX_OPTIONS}) { nodes { number title closed } }
      organizations(first: 20) {
        nodes { login projectsV2(first: 20) { nodes { number title closed } } }
      }
    }
  }
`

const projectNodesSchema = z.object({
  nodes: z.array(z.object({ number: z.number(), title: z.string(), closed: z.boolean().nullish() }).nullable()),
})
const viewerRepositoriesSchema = z.object({
  viewer: z.object({
    repositories: z.object({
      nodes: z.array(z.object({ owner: z.object({ login: z.string() }), name: z.string() }).nullable()),
    }),
  }),
})
const viewerProjectsSchema = z.object({
  viewer: z.object({
    login: z.string(),
    projectsV2: projectNodesSchema,
    organizations: z.object({
      nodes: z.array(z.object({ login: z.string(), projectsV2: projectNodesSchema }).nullable()),
    }),
  }),
})
const jiraProjectPageSchema = z.object({ values: z.array(z.object({ key: z.string(), name: z.string() })) })
const jiraBoardPageSchema = z.object({
  values: z.array(z.object({
    id: z.number(),
    name: z.string(),
    location: z.object({ projectKey: z.string().nullish() }).nullish(),
  })),
})

export interface TaskSourceOptionsDeps {
  githubStatus(): Promise<AuthStatus>
  hasGithubCredential(): Promise<boolean>
  github: GithubRun
  jiraSite(): Promise<{ cloudId: string; siteUrl: string } | null>
  jira: JiraTransport
  linear?: typeof linearConnection
  projectRepositories?: () => Promise<ProjectRepository[]>
}

export const defaultTaskSourceOptionsDeps: TaskSourceOptionsDeps = {
  githubStatus: () => githubCredentials().status(),
  hasGithubCredential: () => githubCredentials().hasCredential('github.com'),
  github: githubRun,
  jiraSite: () => connectedSite('jira'),
  jira: jiraTransport,
  linear: linearConnection,
}

type GithubOptions = IssueSourceOptions['github']
type JiraOptions = IssueSourceOptions['jira']

async function githubRepositories(github: GithubRun): Promise<GithubOptions['repositories']> {
  const answer = viewerRepositoriesSchema.parse(await github('list_github_task_repositories', ({ graphql }) => graphql(VIEWER_REPOSITORIES_QUERY)))
  return answer.viewer.repositories.nodes
    .flatMap((repository) => repository ? [{ owner: repository.owner.login, repo: repository.name }] : [])
    .slice(0, MAX_OPTIONS)
}

async function githubProjects(github: GithubRun): Promise<GithubOptions['projects']> {
  const answer = viewerProjectsSchema.parse(await github('list_github_task_projects', ({ graphql }) => graphql(VIEWER_PROJECTS_QUERY)))
  const owners = [
    { login: answer.viewer.login, projectsV2: answer.viewer.projectsV2 },
    ...answer.viewer.organizations.nodes.flatMap((organization) => organization ? [organization] : []),
  ]
  const projects: GithubOptions['projects'] = []
  for (const owner of owners) {
    for (const project of owner.projectsV2.nodes) {
      if (!project || project.closed) continue
      projects.push({ owner: owner.login, number: project.number, title: project.title })
    }
  }
  return projects.slice(0, MAX_OPTIONS)
}

export interface ProjectRepository {
  repositoryKey: string
  isFork: boolean
}

export function githubProjectRepositories(projects: readonly ProjectRepository[]): NonNullable<GithubOptions['projectRepositories']> {
  const repositories: NonNullable<GithubOptions['projectRepositories']> = []
  for (const { repositoryKey, isFork } of projects) {
    const [host, owner, repo, ...rest] = repositoryKey.split('/')
    if (host !== 'github.com' || !owner || !repo || rest.length > 0) continue
    if (repositories.some((each) => each.owner === owner && each.repo === repo)) continue
    repositories.push(isFork ? { owner, repo, isFork } : { owner, repo })
  }
  return repositories.slice(0, MAX_PROJECT_REPOSITORIES)
}

async function githubOptions(deps: TaskSourceOptionsDeps): Promise<GithubOptions> {
  const [status, projects] = await Promise.all([
    deps.githubStatus(),
    // oxlint-disable-next-line anti-slop/no-unknown-parameters
    deps.projectRepositories?.().catch((error: unknown) => {
      log.warn('task_source_project_repositories_unreadable', { error: error instanceof Error ? error.message : String(error) })
      return []
    }) ?? [],
  ])
  const connected = status.connected || await deps.hasGithubCredential()
  const options: GithubOptions = { connected, repositories: [], projects: [], projectRepositories: githubProjectRepositories(projects) }
  if (status.login) options.login = status.login
  if (status.scopes) options.hasProjectScope = status.scopes.includes('project') || status.scopes.includes('read:project')
  if (!connected) return options
  await Promise.all([
    githubRepositories(deps.github).then((repositories) => { options.repositories = repositories }, (error: unknown) => {
      const failure = classifyProviderFailure(error)
      log.warn('task_source_github_repositories_unreadable', { health: failure.health, error: failure.message })
    }),
    options.hasProjectScope === false ? null : githubProjects(deps.github).then((projects) => { options.projects = projects }, (error: unknown) => {
      const failure = classifyProviderFailure(error)
      if (failure.health === 'reconnect') options.hasProjectScope = false
      log.warn('task_source_github_projects_unreadable', { health: failure.health, error: failure.message })
    }),
  ])
  return options
}

async function jiraOptions(deps: TaskSourceOptionsDeps): Promise<JiraOptions> {
  const site = await deps.jiraSite()
  if (!site) return { connected: false, projects: [], boards: [] }
  const options: JiraOptions = { connected: true, cloudId: site.cloudId, siteUrl: site.siteUrl, projects: [], boards: [] }
  try {
    const page = await deps.jira.request(
      { cloudId: site.cloudId, path: '/rest/api/3/project/search', query: { maxResults: String(MAX_OPTIONS), orderBy: 'name' } },
      jiraProjectPageSchema,
    )
    options.projects = page.values.map((project) => ({ projectKey: project.key, name: project.name }))
  } catch (error) {
    log.warn('task_source_jira_projects_unreadable', { error: error instanceof Error ? error.message : String(error) })
  }
  try {
    const page = await deps.jira.request(
      { cloudId: site.cloudId, path: '/rest/agile/1.0/board', query: { maxResults: String(MAX_OPTIONS) } },
      jiraBoardPageSchema,
    )
    options.boards = page.values.map((board) => {
      const projectKey = board.location?.projectKey
      return projectKey ? { boardId: board.id, name: board.name, projectKey } : { boardId: board.id, name: board.name }
    })
  } catch (error) {
    const failure = classifyProviderFailure(error)
    options.boardsError = failure.health === 'reconnect' || failure.health === 'no_access'
      ? 'Connect Atlassian again to give Solus the Jira Software permission that boards need.'
      : failure.message
    log.warn('task_source_jira_boards_unreadable', { health: failure.health, error: failure.message })
  }
  return options
}

async function linearOptions(read: typeof linearConnection): Promise<NonNullable<IssueSourceOptions['linear']>> {
  let options: NonNullable<IssueSourceOptions['linear']>
  try {
    const account = await read()
    options = { connected: true, account: account.viewer.name, workspaceId: account.organization.id, teams: account.teams.nodes }
  } catch (error) {
    if (error instanceof TaskProviderError && error.health === 'not_connected') return { connected: false, teams: [] }
    options = { connected: false, teams: [], error: error instanceof Error ? error.message : String(error) }
  }
  return options
}

export async function taskSourceOptions(deps: TaskSourceOptionsDeps = defaultTaskSourceOptionsDeps): Promise<IssueSourceOptions> {
  const [github, jira, linear] = await Promise.all([
    githubOptions(deps), jiraOptions(deps), deps.linear ? linearOptions(deps.linear) : undefined,
  ])
  const options: IssueSourceOptions = { github, jira }
  if (linear) options.linear = linear
  return options
}
