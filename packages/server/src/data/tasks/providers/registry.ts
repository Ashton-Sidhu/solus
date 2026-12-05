import { LinearTaskProvider, LinearTeamSource } from './linear'
import type { IssueRef, IssueSource } from '@solus/contracts/task-sources'
import { atlassianRequest, connectedSite, connectedSiteUrl } from '../../../atlassian/api'
import { githubCredentials } from '../../../providers/github/credentials'
import { runGithubRequest } from '../../../providers/github/request'
import { GitHubProjectSource } from '../sources/github-project'
import { GitHubRepoSource } from '../sources/github-repo'
import { JiraBoardSource } from '../sources/jira-board'
import { JiraProjectSource } from '../sources/jira-project'
import { GitHubTaskProvider } from './github'
import { JiraTaskProvider } from './jira'
import {
  JiraRequestError,
  TaskProviderError,
  type GithubRun,
  type JiraTransport,
  type TaskProviderAdapter,
  type TaskSourceAdapter,
} from './types'

const GITHUB_HOST = 'github.com'

export const githubRun: GithubRun = async (operation, run) =>
  runGithubRequest(operation, GITHUB_HOST, await githubCredentials().clients(GITHUB_HOST), run)

export const jiraTransport: JiraTransport = {
  async request(request, schema) {
    if (!(await connectedSite('jira'))) throw new TaskProviderError('not_connected', 'Connect Atlassian to read Jira tasks.')
    return atlassianRequest(
      { ...request, product: 'jira', failure: (failure) => new JiraRequestError(failure.status, failure.detail) },
      schema,
    )
  },
  siteUrl: connectedSiteUrl,
}

export interface TaskAdapters {
  source(kind: IssueSource['kind']): TaskSourceAdapter
  provider(id: IssueRef['provider']): TaskProviderAdapter
}

function createTaskAdapters(github: GithubRun, jira: JiraTransport): TaskAdapters {
  const sources: TaskSourceAdapter[] = [
    new GitHubRepoSource(github),
    new GitHubProjectSource(github),
    new JiraProjectSource(jira),
    new LinearTeamSource(),
    new JiraBoardSource(jira),
  ]
  const providers: TaskProviderAdapter[] = [new GitHubTaskProvider(github), new JiraTaskProvider(jira), new LinearTaskProvider()]
  return {
    source(kind) {
      const adapter = sources.find((candidate) => candidate.kind === kind)
      if (!adapter) throw new Error(`Task source kind "${kind}" is not supported.`)
      return adapter
    },
    provider(id) {
      const adapter = providers.find((candidate) => candidate.id === id)
      if (!adapter) throw new Error(`Task provider "${id}" is not supported.`)
      return adapter
    },
  }
}

let adapters: TaskAdapters | null = null

export function taskAdapters(): TaskAdapters {
  adapters ??= createTaskAdapters(githubRun, jiraTransport)
  return adapters
}

export function useTaskAdaptersForTests(next: TaskAdapters | null): void {
  adapters = next
}
