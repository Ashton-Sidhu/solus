import { createHash } from 'node:crypto'
import { z } from 'zod'
import type { AssetCreateUrlResult } from '@solus/contracts/rpc'
import { GITHUB_REPOSITORY_PATTERN, githubMediaFetchUrl, githubMediaFileName, githubUploadRepository } from '@solus/contracts/github-media'
import { mediaTypeFor } from '@solus/contracts/media-types'
import { projectScopeOf, type IpcContext } from '@solus/contracts/types'
import { getAssetSigningSecret, readSignedToken, signToken } from '../../admission/signed-token'
import { createLogger } from '../../logger'
import { currentPersonKey, withUserScope } from '../../connection-credentials/acting-scope'
import { githubCredentials, type GithubCredential } from './credentials'
import { clientFor } from './octokit'
import { githubRateLimitOf } from './rate-limit'
import { runGithubRequest } from './request'


const log = createLogger('main', 'github-media')

export const GITHUB_MEDIA_URL_TTL_MS = 60 * 60 * 1000

interface GithubMediaTokenPayload {
  githubMediaUrl: string
  expiresAt: number
  scope?: string
  personKey: string | null
  repository?: string
}

const githubMediaTokenSchema = z.object({
  githubMediaUrl: z.string(),
  expiresAt: z.number().int(),
  scope: z.string().optional(),
  personKey: z.string().nullable(),
  repository: z.string().optional(),
}).strict()

const repositorySchema = z.string().regex(GITHUB_REPOSITORY_PATTERN).nullish()

const CREDENTIALED_HOSTS = new Set(['github.com', 'www.github.com', 'raw.githubusercontent.com', 'media.githubusercontent.com'])
const MAX_REDIRECTS = 3
const FORWARDED_RESPONSE_HEADERS = ['content-length', 'content-range', 'accept-ranges', 'etag', 'last-modified'] as const
const MEDIA_CONTENT_TYPE = /^(?:image|video|audio)\/[\w!#$&^.+-]+$/i
const SVG_CONTENT_SECURITY_POLICY = "default-src 'none'; style-src 'unsafe-inline'; sandbox"
const CREDENTIAL_REFUSALS = new Set([401, 403, 404])
const SIGNED_UPLOAD_HOST = 'private-user-images.githubusercontent.com'
const RENDERED_IMAGE_SOURCE = /<img\b[^>]*\ssrc\s*=\s*(["'])(.*?)\1/giu
const SIGNED_URL_CACHE_TTL_MS = 4 * 60_000
const SIGNED_URL_CACHE_MAX_ENTRIES = 64

export function createGithubMediaUrl(
  ctx: IpcContext | undefined,
  source: string,
  options: { repository?: string; secret?: Buffer; now?: number; ttlMs?: number } = {},
): AssetCreateUrlResult {
  const githubMediaUrl = githubMediaFetchUrl(source)
  if (!githubMediaUrl) throw new Error('Only media that GitHub hosts can be fetched with the GitHub credential.')
  const repository = repositorySchema.safeParse(options.repository)
  if (!repository.success) throw new Error('A pull request repository must be owner/name.')
  const expiresAt = (options.now ?? Date.now()) + (options.ttlMs ?? GITHUB_MEDIA_URL_TTL_MS)
  const payload: GithubMediaTokenPayload = { githubMediaUrl, expiresAt, personKey: currentPersonKey() }
  const scope = ctx ? projectScopeOf(ctx.session) : undefined
  if (scope) payload.scope = scope
  if (repository.data) payload.repository = repository.data
  const token = signToken(payload, options.secret ?? getAssetSigningSecret())
  return { relativeUrl: `/api/assets/${token}`, expiresAt }
}

export function readGithubMediaToken(token: string, secret: Buffer, now = Date.now()): GithubMediaTokenPayload | null {
  const payload = readSignedToken(token, secret, githubMediaTokenSchema)
  if (!payload || payload.expiresAt <= now) return null
  return githubMediaFetchUrl(payload.githubMediaUrl) === payload.githubMediaUrl ? payload : null
}

export interface GithubMediaFetchDeps {
  fetch: typeof fetch
  credentials: (scope: string | undefined, repository: string | undefined) => Promise<GithubCredential[]>
  renderMarkdown: (credential: GithubCredential, text: string, repository: string) => Promise<string>
  now: () => number
  signedUrls: Map<string, { url: string; at: number }>
}

const DEFAULT_DEPS: GithubMediaFetchDeps = {
  fetch: (input, init) => fetch(input, init),
  credentials: (scope, repository) => githubCredentials().chain('github.com', scope, repository),
  renderMarkdown: async (credential, text, context) => runGithubRequest('renderMarkdown', 'github.com', [await clientFor(credential)], async (client) =>
    (await client.rest.markdown.render({ text, mode: 'gfm', context })).data),
  now: () => Date.now(),
  signedUrls: new Map(),
}

function isCredentialedUrl(url: URL): boolean {
  return url.protocol === 'https:' && url.port === '' && CREDENTIALED_HOSTS.has(url.hostname.toLowerCase())
}

async function fetchFollowingRedirects(
  deps: GithubMediaFetchDeps,
  url: string,
  method: 'GET' | 'HEAD',
  forwarded: Headers,
  token: string | null,
): Promise<Response | null> {
  let target = url
  for (let hop = 0; ; hop++) {
    const headers = new Headers(forwarded)
    headers.set('accept-encoding', 'identity')
    if (token !== null && isCredentialedUrl(new URL(target))) {
      headers.set('authorization', `Bearer ${token}`)
    }
    const response = await deps.fetch(target, { method, redirect: 'manual', headers })
    if (response.status < 300 || response.status >= 400) return response
    const location = response.headers.get('location')
    await response.body?.cancel()
    if (!location || hop >= MAX_REDIRECTS) return null
    const next = new URL(location, target)
    if (next.protocol !== 'https:' || next.username || next.password) return null
    target = next.toString()
  }
}

function contentTypeOf(response: Response): string {
  return response.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase() ?? ''
}

function signedUrlIn(html: string): string | null {
  for (const match of html.matchAll(RENDERED_IMAGE_SOURCE)) {
    const signed = URL.parse(match[2].replaceAll('&amp;', '&'))
    if (signed?.protocol === 'https:' && signed.hostname === SIGNED_UPLOAD_HOST && signed.port === ''
      && !signed.username && !signed.password && signed.searchParams.get('jwt')) return signed.toString()
  }
  return null
}

async function renderSignedUrl(deps: GithubMediaFetchDeps, githubMediaUrl: string, repository: string, credential: GithubCredential): Promise<string | null> {
  try {
    return signedUrlIn(await deps.renderMarkdown(credential, `![](${githubMediaUrl})`, repository))
  } catch (error) {
    if (githubRateLimitOf(error)) throw error
    return null
  }
}

function fetchSignedUrl(deps: GithubMediaFetchDeps, url: string, forwarded: Headers): Promise<Response | null> {
  return fetchFollowingRedirects(deps, url, 'GET', forwarded, null)
}

async function fetchUpload(
  deps: GithubMediaFetchDeps,
  githubMediaUrl: string,
  repository: string,
  method: 'GET' | 'HEAD',
  forwarded: Headers,
  credential: GithubCredential,
): Promise<Response | null> {
  const account = createHash('sha256').update(credential.token).digest('hex')
  const key = `${account}\0${repository}\0${githubMediaUrl}`
  const cached = deps.signedUrls.get(key)
  const now = deps.now()
  if (cached && now - cached.at < SIGNED_URL_CACHE_TTL_MS) {
    const response = await fetchSignedUrl(deps, cached.url, forwarded)
    if (response && response.status < 400) return response
    deps.signedUrls.delete(key)
    if (response?.status !== 403) return response
    await response.body?.cancel()
  } else {
    deps.signedUrls.delete(key)
    const response = await fetchFollowingRedirects(deps, githubMediaUrl, method, forwarded, credential.token)
    if (!response || contentTypeOf(response) !== 'text/html') return response
    await response.body?.cancel()
  }
  const signed = await renderSignedUrl(deps, githubMediaUrl, repository, credential)
  if (!signed) {
    log.warn('github_media_signed_url_unavailable', { repository })
    return new Response(null, { status: 403 })
  }
  const media = await fetchSignedUrl(deps, signed, forwarded)
  if (media && (media.status === 200 || media.status === 206) && MEDIA_CONTENT_TYPE.test(contentTypeOf(media))) {
    if (deps.signedUrls.size >= SIGNED_URL_CACHE_MAX_ENTRIES) {
      const oldest = deps.signedUrls.keys().next().value
      if (oldest !== undefined) deps.signedUrls.delete(oldest)
    }
    deps.signedUrls.set(key, { url: signed, at: now })
  }
  return media
}

async function fetchWithCredentials(
  deps: GithubMediaFetchDeps,
  payload: GithubMediaTokenPayload,
  method: 'GET' | 'HEAD',
  forwarded: Headers,
): Promise<Response | null> {
  const repository = githubUploadRepository(payload.githubMediaUrl, payload.repository)
  const credentials = await deps.credentials(payload.scope, repository ?? payload.repository)
  const candidates: (GithubCredential | null)[] = credentials.length > 0 ? credentials : [null]
  let response: Response | null = null
  for (const credential of candidates) {
    response = await (credential && repository
      ? fetchUpload(deps, payload.githubMediaUrl, repository, method, forwarded, credential)
      : fetchFollowingRedirects(deps, payload.githubMediaUrl, method, forwarded, credential?.token ?? null)
    ).catch(() => null)
    if (!response || !CREDENTIAL_REFUSALS.has(response.status)) return response
    await response.body?.cancel()
  }
  return response
}

function mediaContentType(response: Response, githubMediaUrl: string): string | null {
  const upstreamType = contentTypeOf(response)
  if (MEDIA_CONTENT_TYPE.test(upstreamType)) return upstreamType
  const named = mediaTypeFor(githubMediaFileName(githubMediaUrl))?.mime ?? ''
  return MEDIA_CONTENT_TYPE.test(named) ? named : null
}

export async function serveGithubMedia(
  payload: GithubMediaTokenPayload,
  request: { method: string; range?: string; ifRange?: string },
  deps: GithubMediaFetchDeps = DEFAULT_DEPS,
): Promise<Response> {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return new Response('Method not allowed', { status: 405, headers: { Allow: 'GET, HEAD' } })
  }
  const remainingSeconds = Math.floor((payload.expiresAt - deps.now()) / 1000)
  const headers = new Headers({
    'cache-control': remainingSeconds > 0 ? `private, max-age=${remainingSeconds}` : 'private, no-store',
    'x-content-type-options': 'nosniff',
  })
  const forwarded = new Headers()
  if (request.range) forwarded.set('range', request.range)
  if (request.ifRange) forwarded.set('if-range', request.ifRange)
  const { method } = request
  const response = await withUserScope(payload.personKey, () => fetchWithCredentials(deps, payload, method, forwarded))
  const host = new URL(payload.githubMediaUrl).hostname
  if (!response) {
    log.warn('github_media_fetch_failed', { host })
    return new Response(null, { status: 502, headers })
  }
  if (response.status >= 400) {
    await response.body?.cancel()
    log.warn('github_media_refused', { host, status: response.status })
    return new Response(null, { status: response.status >= 500 ? 502 : response.status, headers })
  }
  const contentType = mediaContentType(response, payload.githubMediaUrl)
  if (!contentType) {
    await response.body?.cancel()
    return new Response(null, { status: 415, headers })
  }
  for (const name of FORWARDED_RESPONSE_HEADERS) {
    const value = response.headers.get(name)
    if (value !== null) headers.set(name, value)
  }
  headers.set('content-type', contentType)
  if (contentType === 'image/svg+xml') headers.set('content-security-policy', SVG_CONTENT_SECURITY_POLICY)
  if (request.method === 'HEAD') await response.body?.cancel()
  return new Response(request.method === 'HEAD' ? null : response.body, { status: response.status, headers })
}
