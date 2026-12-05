import type { RepoRef } from '@solus/contracts/providers'
import type { GitHubClient } from './octokit'

const canonicalSlugs = new Map<string, Promise<string>>()

export async function canonicalRepoRef(client: GitHubClient, repo: RepoRef): Promise<RepoRef> {
  const slug = `${repo.owner}/${repo.repo}`
  let resolving = canonicalSlugs.get(slug)
  if (!resolving) {
    resolving = client.rest.repos.get({ owner: repo.owner, repo: repo.repo })
      .then(({ data }) => data.full_name)
      .catch((error) => {
        canonicalSlugs.delete(slug)
        throw error
      })
    canonicalSlugs.set(slug, resolving)
  }
  const [owner, name, ...extra] = (await resolving).split('/')
  if (!owner || !name || extra.length) return repo
  return { ...repo, owner, repo: name }
}
