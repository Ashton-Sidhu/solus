import { Effect, Layer } from 'effect'
import { z } from 'zod'
import { App, Host, graphql, integration, operations, requestJson } from '@solus/app/effect'

const { query } = operations(Layer.empty)
const RepositoryName = z.string().regex(/^[A-Za-z0-9_-][A-Za-z0-9._-]*$/)
const Repository = z.object({ owner: RepositoryName, repo: RepositoryName })
const RestRelease = z.object({ tag_name: z.string() })
const GraphRelease = z.object({
  repository: z.object({ latestRelease: z.object({ tagName: z.string() }).nullable() }).nullable(),
})
const LatestRelease = `query LatestRelease($owner: String!, $repo: String!) {
  repository(owner: $owner, name: $repo) { latestRelease { tagName } }
}`

export const app = App.layer({
  name: 'Release lookup',
  ui: false,
  permissions: { network: ['api.github.com'] },
  secrets: { token: { label: 'GitHub GraphQL token' } },
  integrations: ['github-mcp'],
  operations: {
    publicTag: query({
      description: 'Read the latest public release tag from the GitHub REST API.', input: Repository, output: z.string(),
    }, ({ owner, repo }) => Effect.gen(function* () {
      const url = new URL(`/repos/${owner}/${repo}/releases/latest`, 'https://api.github.com')
      const release = yield* requestJson(url, { method: 'GET', headers: { Accept: 'application/vnd.github+json' } }, RestRelease)
      return release.tag_name
    })),
    configuredTag: query({
      description: 'Read the latest release tag with the configured GitHub token.', input: Repository, output: z.string().nullable(),
    }, (input) => Effect.gen(function* () {
      const host = yield* Host
      if (host.caller.kind !== 'ui' || host.caller.role !== 'owner') {
        return yield* Effect.fail(new Error('Use this operation from the owner’s app window.'))
      }
      if (!host.secrets.token) return yield* Effect.fail(new Error('Set GitHub GraphQL token in Manage.'))
      const data = yield* graphql(new URL('https://api.github.com/graphql'), LatestRelease, input, GraphRelease, {
        Authorization: `Bearer ${host.secrets.token}`,
      })
      return data.repository?.latestRelease?.tagName ?? null
    })),
    connectedTag: query({
      description: 'Read the latest release through the caller’s connected GitHub MCP server.', input: Repository, output: z.string(),
    }, (input) => Effect.gen(function* () {
      const release = yield* integration('github-mcp', 'get_latest_release', input, RestRelease)
      return release.tag_name
    })),
  },
})
