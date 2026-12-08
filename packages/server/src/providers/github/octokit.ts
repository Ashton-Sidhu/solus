import type { Octokit } from '@octokit/rest'
import type { graphql as octokitGraphql } from '@octokit/graphql'
import { z } from 'zod'
import { createLogger } from '../../logger'
import { githubRateLimitOf } from './rate-limit'
import { ConditionalReads } from './conditional-reads'
import { RequestBudget, restResourceOf, withRequestSlot } from './request-budget'
import { githubCredentials, type GithubCredential, type GitHubCredentials } from './credentials'
import { unixSocketFetch } from './unix-socket-fetch'

const log = createLogger('main', 'github-octokit')

export type GraphQLParameters = NonNullable<Parameters<typeof octokitGraphql>[1]>

export type GraphQLClient = <ResponseData>(query: string, parameters?: GraphQLParameters) => Promise<ResponseData>

export interface GitHubClient {
  rest: Octokit
  graphql: GraphQLClient
  credential: GithubCredential
}

export class GitHubReauthRequiredError extends Error {
  constructor() {
    super('Your GitHub authorization is no longer valid. Reconnect GitHub to continue.')
    this.name = 'GitHubReauthRequiredError'
  }
}

const unauthorizedSchema = z.object({ status: z.literal(401) })
const credentialAccessFailureSchema = z.object({ status: z.union([z.literal(403), z.literal(404)]) })
const graphqlCredentialAccessFailureSchema = z.object({
  errors: z.array(z.object({
    type: z.string().optional(),
  })).refine((errors) => errors.some(({ type }) => type === 'FORBIDDEN' || type === 'NOT_FOUND')),
})
const githubResponseHeadersSchema = z.object({
  'x-github-request-id': z.string().optional(),
  'content-type': z.string().optional(),
  'retry-after': z.string().optional(),
  'x-ratelimit-remaining': z.string().optional(),
  'x-ratelimit-reset': z.string().optional(),
})
const githubFailureSchema = z.object({
  status: z.number().optional(),
  errors: z.array(z.object({ type: z.string().optional() })).optional(),
  headers: githubResponseHeadersSchema.optional(),
  response: z.object({ headers: githubResponseHeadersSchema.optional() }).optional(),
})

function errorMessage<Failure>(error: Failure): string {
  return error instanceof Error ? error.message : String(error)
}

export function githubFailureFacts<Failure>(error: Failure) {
  const parsed = githubFailureSchema.safeParse(error)
  const headers = parsed.success ? parsed.data.response?.headers ?? parsed.data.headers : undefined
  return {
    status: parsed.success ? parsed.data.status ?? null : null,
    errorTypes: parsed.success ? parsed.data.errors?.flatMap(({ type }) => type ? [type] : []) ?? [] : [],
    githubRequestId: headers?.['x-github-request-id'] ?? null,
    responseContentType: headers?.['content-type'] ?? null,
    retryAfter: headers?.['retry-after'] ?? null,
    rateLimitRemaining: headers?.['x-ratelimit-remaining'] ?? null,
    rateLimitReset: headers?.['x-ratelimit-reset'] ?? null,
  }
}

function requestPath(url: string): string {
  try {
    return new URL(url).pathname
  } catch {
    return url.split('?')[0]
  }
}

function graphqlOperation(document: string): string {
  return /\b(?:query|mutation)\s+([A-Za-z_][A-Za-z0-9_]*)/.exec(document)?.[1] ?? 'anonymous'
}

export function isGithubCredentialAccessFailure<Failure>(error: Failure): boolean {
  if (githubRateLimitOf(error)) return false
  return error instanceof GitHubReauthRequiredError
    || credentialAccessFailureSchema.safeParse(error).success
    || graphqlCredentialAccessFailureSchema.safeParse(error).success
}

const notFoundSchema = z.object({ status: z.literal(404) })

export function isGithubNotFound<Failure>(error: Failure): boolean {
  return notFoundSchema.safeParse(error).success
}


const clientsByCredential = new Map<string, Promise<GitHubClient>>()

function credentialKey(credential: GithubCredential): string {
  return credential.unixSocket ? `${credential.token}\0${credential.unixSocket}` : credential.token
}

export function clientFor(credential: GithubCredential): Promise<GitHubClient> {
  const key = credentialKey(credential)
  const cached = clientsByCredential.get(key)
  if (cached) return cached
  const pending = createClient(credential).catch((error) => {
    if (clientsByCredential.get(key) === pending) clientsByCredential.delete(key)
    throw error
  })
  clientsByCredential.set(key, pending)
  return pending
}

export async function buildClient(auth: GitHubCredentials): Promise<GitHubClient> {
  return clientFor({ source: 'host', token: await auth.getAccessToken() })
}

async function createClient(credential: GithubCredential): Promise<GitHubClient> {
  const [{ Octokit: OctokitCtor }, { graphql: octokitGraphql }] = await Promise.all([
    import('@octokit/rest'),
    import('@octokit/graphql'),
  ])
  const rejected = (): never => {
    clientsByCredential.delete(credentialKey(credential))
    if (credential.source === 'host') {
      log.warn('github_unauthorized_token_cleared')
      void githubCredentials().clear()
    } else {
      log.warn('github_unauthorized_credential', { source: credential.source })
    }
    throw new GitHubReauthRequiredError()
  }

  const budget = new RequestBudget(Date.now, credential.unixSocket ? unixSocketFetch(credential.unixSocket) : undefined)
  const rest = new OctokitCtor({ auth: credential.token, userAgent: 'Solus', request: { fetch: budget.fetch } })
  const conditionalReads = new ConditionalReads<Awaited<ReturnType<Octokit['request']>>>()
  rest.hook.wrap('request', async (request, options) => {
    const endpoint = rest.request.endpoint(options)
    log.info('github_rest_request_started', {
      source: credential.source,
      method: endpoint.method,
      path: requestPath(endpoint.url),
    })
    try {
      budget.admit(restResourceOf(endpoint.url))
      if (endpoint.method !== 'GET' || options.request?.parseSuccessResponseBody === false) return await withRequestSlot(async () => request(options))
      return await conditionalReads.read(
        `${endpoint.url}\0${endpoint.headers.accept ?? ''}`,
        (etag) => withRequestSlot(async () => {
          if (etag) options.headers['if-none-match'] = etag
          return request(options)
        }),
      )
    } catch (error) {
      const facts = githubFailureFacts(error)
      log.warn('github_rest_request_failed', {
        source: credential.source,
        ...facts,
        error: errorMessage(error),
      })
      if (unauthorizedSchema.safeParse(error).success) rejected()
      throw githubRateLimitOf(error) ?? error
    }
  })

  const query = octokitGraphql.defaults({
    headers: { authorization: `Bearer ${credential.token}`, 'user-agent': 'Solus' },
    request: { fetch: budget.fetch },
  })
  const graphql: GraphQLClient = async <ResponseData>(
    document: string,
    parameters?: GraphQLParameters,
  ): Promise<ResponseData> => {
    const operation = graphqlOperation(document)
    const startedAt = performance.now()
    log.info('github_graphql_request_started', { source: credential.source, operation })
    try {
      budget.admit('graphql')
      return await withRequestSlot(() => query<ResponseData>(document, parameters))
    } catch (error) {
      const facts = githubFailureFacts(error)
      log.warn('github_graphql_request_failed', {
        source: credential.source,
        operation,
        durationMs: Math.round(performance.now() - startedAt),
        ...facts,
        error: errorMessage(error),
      })
      if (unauthorizedSchema.safeParse(error).success) rejected()
      throw githubRateLimitOf(error) ?? error
    }
  }

  return { rest, graphql, credential }
}
