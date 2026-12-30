import { Octokit } from '@octokit/rest'
import type { GithubClonePreview } from '@solus/contracts/types'
import { githubCredentials } from './credentials'
import { runGithubRequest } from './request'

export async function githubClonePreview(repository: string): Promise<GithubClonePreview> {
  const [owner, repo] = repository.split('/')
  const params = { owner, repo, request: { timeout: 6000 } }
  const clients = await githubCredentials().clients('github.com', undefined, repository)
  const result = clients.length
    ? await runGithubRequest('clone_preview', 'github.com', clients, (client) => client.rest.repos.get(params))
    : await new Octokit().repos.get(params)
  const data = result.data
  return {
    fullName: data.full_name,
    description: data.description,
    visibility: data.visibility ?? (data.private ? 'private' : 'public'),
    defaultBranch: data.default_branch,
    language: data.language,
    stars: data.stargazers_count,
    pushedAt: data.pushed_at,
    archived: data.archived,
  }
}
