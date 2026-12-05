import { z } from 'zod'
import { CONNECTION_LABELS, type ConnectionProvider } from '@solus/contracts/connections'
import { atlassianRequest, connectedSite } from '../atlassian/api'
import { loadCredential as loadAtlassianCredential } from '../atlassian/token-store'
import { githubCredentials } from '../providers/github/credentials'
import { runGithubRequest } from '../providers/github/request'
import type { StoredValue } from './app-storage'


export const CONNECTION_TOOL = 'request'

export interface AppConnections {
  connected(provider: ConnectionProvider): Promise<boolean>
  request(provider: ConnectionProvider, input: StoredValue): Promise<StoredValue>
}

const GITHUB_HOST = 'github.com'

const pathSchema = z.string().regex(/^\/(?!\/)/, 'A path starts with one /, for example /user.')
const queryScalarSchema = z.union([z.string(), z.number(), z.boolean()]).transform(String)
const querySchema = z.record(z.string(), z.union([queryScalarSchema, z.array(queryScalarSchema).transform((values) => values.join(',')), z.null()]))
  .transform((query): { [key: string]: string } => Object.fromEntries(Object.entries(query).filter((entry): entry is [string, string] => entry[1] !== null)))
  .optional()

function methodSchema<const Methods extends readonly [string, ...string[]]>(methods: Methods) {
  return z.string().transform((method) => method.toUpperCase()).pipe(z.enum(methods)).default(methods[0])
}

const requestSchema = z.object({
  method: methodSchema(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']),
  path: pathSchema,
  query: querySchema,
  body: z.json().optional(),
})

const atlassianRequestSchema = z.object({
  product: z.literal('jira').optional(),
  method: methodSchema(['GET', 'POST', 'PUT', 'DELETE']),
  path: pathSchema,
  query: querySchema,
  body: z.json().optional(),
}).transform((request) => ({ ...request, product: 'jira' as const }))

function parsed<Schema extends z.ZodType>(schema: Schema, input: StoredValue): z.output<Schema> {
  const result = schema.safeParse(input)
  if (result.success) return result.data
  throw new Error(`This request is not one the ${CONNECTION_TOOL} tool takes: ${z.prettifyError(result.error).replaceAll('\n', ' ')}`)
}

function withQuery(path: string, query: { [key: string]: string } | undefined): string {
  const search = new URLSearchParams(query).toString()
  return search ? `${path}${path.includes('?') ? '&' : '?'}${search}` : path
}

async function githubCall(input: StoredValue): Promise<StoredValue> {
  const { method, path, query, body } = parsed(requestSchema, input)
  const clients = await githubCredentials().clients(GITHUB_HOST)
  const url = withQuery(path, query)
  const data = await runGithubRequest('app_request', GITHUB_HOST, clients, async (client) => (
    body === undefined ? await client.rest.request({ method, url }) : await client.rest.request({ method, url, data: body })
  ).data)
  return z.json().parse(data ?? null)
}

async function atlassianCall(input: StoredValue): Promise<StoredValue> {
  const { product, method, path, query, body } = parsed(atlassianRequestSchema, input)
  const site = await connectedSite(product)
  if (!site) throw new Error(`Connect Atlassian with ${product} access in Settings → Integrations to use this app.`)
  return (await atlassianRequest({ product, cloudId: site.cloudId, method, path, query, body }, z.json().optional())) ?? null
}

const CALLS = {
  github: githubCall,
  atlassian: atlassianCall,
} satisfies { [provider in ConnectionProvider]: (input: StoredValue) => Promise<StoredValue> }

const CONNECTED = {
  github: async () => (await githubCredentials().chain(GITHUB_HOST)).length > 0,
  atlassian: async () => (await loadAtlassianCredential()) !== null,
} satisfies { [provider in ConnectionProvider]: () => Promise<boolean> }

export const hostConnections: AppConnections = {
  connected: (provider) => CONNECTED[provider]().catch(() => false),
  request: (provider, input) => CALLS[provider](input),
}
