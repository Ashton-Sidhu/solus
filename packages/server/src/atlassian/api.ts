import { z } from 'zod'
import type { AtlassianProduct } from '@solus/contracts/atlassian'
import { createLogger } from '../logger'
import { currentCredential } from './oauth'
import type { AtlassianStoredCredential } from './token-store'
import { atlassianApiTokenAuthorization, atlassianApiTokenBaseUrl } from '@solus/contracts/atlassian-api-token'

const log = createLogger('main', 'atlassian-api')

export interface AtlassianRequest {
  product: AtlassianProduct
  cloudId: string
  path: string
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE'
  query?: Record<string, string>
  body?: unknown
  failure?: (failure: AtlassianFailure) => Error
}

export interface AtlassianFailure {
  status: number
  detail: string
}

class AtlassianApiError extends Error {
  constructor(readonly status: number, message: string) {
    super(message)
    this.name = 'AtlassianApiError'
  }
}

interface AtlassianConnectedSite {
  cloudId: string
  siteUrl: string
}

export async function connectedSite(product: AtlassianProduct): Promise<AtlassianConnectedSite | null> {
  const credential = await currentCredential()
  if (!credential || !credential.products.includes(product)) return null
  return { cloudId: credential.cloudId, siteUrl: credential.siteUrl }
}

export async function connectedSiteUrl(cloudId: string): Promise<string | null> {
  const credential = await currentCredential()
  return credential && credential.cloudId === cloudId ? credential.siteUrl : null
}

export const IGNORED_RESPONSE = z.unknown()

const MAX_CONCURRENT_REQUESTS = 5
const MAX_COOLDOWN_MS = 60_000
const DEFAULT_COOLDOWN_MS = 5_000

let activeRequests = 0
const waiting: (() => void)[] = []
let cooldownUntil = 0

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms)
    timer.unref?.()
  })
}

async function acquireSlot(): Promise<void> {
  if (activeRequests >= MAX_CONCURRENT_REQUESTS) {
    await new Promise<void>((resolve) => waiting.push(resolve))
  }
  activeRequests++
}

function releaseSlot(): void {
  activeRequests--
  waiting.shift()?.()
}

function cooldownFor(response: Response): number {
  const retryAfter = Number(response.headers.get('retry-after'))
  if (Number.isFinite(retryAfter) && retryAfter > 0) {
    return Math.min(retryAfter * 1_000, MAX_COOLDOWN_MS)
  }
  const reset = Date.parse(response.headers.get('x-ratelimit-reset') ?? '')
  if (Number.isFinite(reset)) {
    return Math.min(Math.max(reset - Date.now(), 0), MAX_COOLDOWN_MS)
  }
  return DEFAULT_COOLDOWN_MS
}

function productBaseUrl(credential: AtlassianStoredCredential, product: AtlassianProduct): string {
  if (credential.kind === 'apiToken') return atlassianApiTokenBaseUrl(credential, product)
  return `https://api.atlassian.com/ex/${product}/${credential.cloudId}`
}

function authorizationOf(credential: AtlassianStoredCredential): string {
  return credential.kind === 'apiToken' ? atlassianApiTokenAuthorization(credential) : `Bearer ${credential.accessToken}`
}

export async function atlassianRequest<Schema extends z.ZodType>(
  request: AtlassianRequest,
  schema: Schema,
): Promise<z.infer<Schema>> {
  const fail = (status: number, detail: string): Error => (
    request.failure?.({ status, detail }) ?? new AtlassianApiError(status, detail)
  )

  const credential = await currentCredential()
  if (!credential) {
    throw fail(401, 'No Atlassian site is connected, or the connection expired.')
  }
  if (credential.cloudId !== request.cloudId) {
    throw fail(401, `This is bound to a different Atlassian site than the connected one (${credential.siteUrl}).`)
  }
  if (!credential.products.includes(request.product)) {
    throw fail(403, `The connected Atlassian site (${credential.siteUrl}) does not grant ${request.product} access.`)
  }

  if (request.product === 'jira' && request.method === 'POST' &&
      request.path.startsWith('/rest/servicedeskapi/request/') && credential.kind !== 'apiToken') {
    const scopes = credential.scopes
    const hasGranularScopes = ['read:request.comment:jira-service-management', 'write:request.comment:jira-service-management', 'read:user:jira']
      .every((scope) => scopes.includes(scope))
    if (!scopes.includes('write:servicedesk-request') && !hasGranularScopes) {
      throw fail(401, 'Reconnect Atlassian to let Solus post Jira Service Management comments.')
    }
  }

  const url = new URL(`${productBaseUrl(credential, request.product)}${request.path}`)
  for (const [key, value] of Object.entries(request.query ?? {})) url.searchParams.set(key, value)

  const headers = new Headers({
    authorization: authorizationOf(credential),
    accept: 'application/json',
  })
  const multipart = request.body instanceof FormData
  if (multipart) headers.set('x-atlassian-token', 'no-check')
  else if (request.body !== undefined) headers.set('content-type', 'application/json')

  const send = async (): Promise<Response> => {
    const remaining = cooldownUntil - Date.now()
    if (remaining > 0) await sleep(remaining)
    await acquireSlot()
    try {
      return await fetch(url, {
        method: request.method ?? 'GET',
        headers,
        body: request.body === undefined
          ? undefined
          : request.body instanceof FormData ? request.body : JSON.stringify(request.body),
      })
    } finally {
      releaseSlot()
    }
  }

  let response = await send()
  if (response.status === 429) {
    const wait = cooldownFor(response)
    cooldownUntil = Math.max(cooldownUntil, Date.now() + wait)
    log.warn('atlassian_rate_limited', {
      product: request.product,
      path: request.path,
      waitMs: wait,
    })
    response = await send()
  }
  if (!response.ok) {
    const detail = await describeFailure(response, request)
    if (response.status === 401 || response.status === 403) {
      log.warn('atlassian_request_refused', {
        product: request.product,
        method: request.method ?? 'GET',
        path: request.path,
        status: response.status,
        detail,
        auth: credential.kind ?? 'oauth',
        grantedScopes: credential.kind === 'apiToken' ? undefined : credential.scopes,
      })
    }
    throw fail(response.status, detail)
  }
  if (response.status === 204) return schema.parse(undefined)
  return schema.parse(await response.json())
}

const jiraErrorPayloadSchema = z.object({
  errorMessages: z.array(z.string()).optional(),
  errorMessage: z.string().optional(),
  errors: z.record(z.string(), z.string()).optional(),
})

const classicErrorPayloadSchema = z.object({
  statusCode: z.number().optional(),
  message: z.string(),
})

async function describeFailure(response: Response, request: AtlassianRequest): Promise<string> {
  if (response.status === 429) {
    return 'Atlassian is rate limiting this connection. Solus will retry shortly.'
  }
  const fallback = `Atlassian refused ${request.method ?? 'GET'} ${request.path} (HTTP ${response.status}).`
  const payload = await response.json().catch(() => null)
  if (payload === null) return fallback

  const classic = classicErrorPayloadSchema.safeParse(payload)
  if (classic.success) return classic.data.message

  const jira = jiraErrorPayloadSchema.safeParse(payload)
  if (!jira.success) return fallback

  const messages = [
    ...(jira.data.errorMessages ?? []),
    ...(jira.data.errorMessage ? [jira.data.errorMessage] : []),
    ...Object.entries(jira.data.errors ?? {}).map(([field, message]) => `${field}: ${message}`),
  ]
  return messages.length ? messages.join('; ') : fallback
}
