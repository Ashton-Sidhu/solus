import { usesAccountIntegration } from '../connection-credentials/connection-credentials'
import { createHash, randomBytes } from 'crypto'
import { createServer, type Server } from 'http'
import { z } from 'zod'
import type { AtlassianOAuthCompleted } from '@solus/contracts/atlassian'
import { createLogger } from '../logger'
import { requestUrl } from '../transport/request-url'
import { currentPersonKey, requireActingScope, withActingScope, type ActingScope } from '../connection-credentials/acting-scope'
import { ATLASSIAN_CLIENT_ID } from './client-id'
import { ATLASSIAN_CLIENT_SECRET } from './client-secret'
import {
  clearCredential,
  loadCredential,
  persistCredential,
  type AtlassianOAuthCredential,
  type AtlassianStoredCredential,
} from './token-store'

const log = createLogger('main', 'atlassian-oauth')

const AUTHORIZE_URL = 'https://auth.atlassian.com/authorize'
const TOKEN_URL = 'https://auth.atlassian.com/oauth/token'
const RESOURCES_URL = 'https://api.atlassian.com/oauth/token/accessible-resources'

export const CALLBACK_PORT = 51789
export const ATLASSIAN_CALLBACK_PATH = '/oauth/atlassian/callback'
export const REGISTERED_REDIRECT_URI = `http://127.0.0.1:${CALLBACK_PORT}${ATLASSIAN_CALLBACK_PATH}`

const OAUTH_SCOPES = [
  'read:jira-work',
  'write:jira-work',
  'read:jira-user',
  'write:servicedesk-request',
  'offline_access',
]

const PENDING_FLOW_TTL_MS = 5 * 60_000
const REFRESH_MARGIN_MS = 60_000

const tokenResponseSchema = z.object({
  access_token: z.string(),
  refresh_token: z.string().optional(),
  expires_in: z.number().optional(),
  scope: z.string().optional(),
})

const accessibleResourceSchema = z.object({
  id: z.string(),
  url: z.string(),
  name: z.string().optional(),
  scopes: z.array(z.string()).optional(),
})

interface PendingFlow {
  verifier: string
  expiresAt: number
  redirectUri: string
  scope: ActingScope
  timer: ReturnType<typeof setTimeout>
}

const pendingFlows = new Map<string, PendingFlow>()

export class AtlassianOAuthUnconfiguredError extends Error {
  constructor() {
    super('This Solus build ships no Atlassian OAuth client, so it cannot connect to Atlassian.')
    this.name = 'AtlassianOAuthUnconfiguredError'
  }
}

export function isOAuthConfigured(): boolean {
  return ATLASSIAN_CLIENT_ID !== '' && ATLASSIAN_CLIENT_SECRET !== ''
}

function cleanupExpiredFlows(now = Date.now()): void {
  for (const [state, flow] of pendingFlows) {
    if (flow.expiresAt < now) dropFlow(state)
  }
}

function dropFlow(state: string): void {
  const flow = pendingFlows.get(state)
  if (!flow) return
  clearTimeout(flow.timer)
  pendingFlows.delete(state)
}

interface AtlassianOAuthStartResult {
  authUrl: string
  expiresAt: number
}

interface AtlassianOAuthFlowOptions {
  listenForCallback?: () => Promise<void>
  callbackBaseUrl?: string
}

export class AtlassianCallbackPortBusyError extends Error {
  constructor() {
    super(`Solus needs port ${CALLBACK_PORT} to finish an Atlassian sign-in, and something else is using it. Close that program and try again.`)
    this.name = 'AtlassianCallbackPortBusyError'
  }
}

function routeRedirectUri(callbackBaseUrl: string): string {
  const url = new URL(callbackBaseUrl)
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('The Atlassian callback origin must be http or https.')
  return `${url.protocol}//${url.host}${ATLASSIAN_CALLBACK_PATH}`
}

export async function startOAuthFlow(
  options: AtlassianOAuthFlowOptions = {},
): Promise<AtlassianOAuthStartResult> {
  if (usesAccountIntegration()) throw new Error('Connect Atlassian on your account website.')
  if (!isOAuthConfigured()) throw new AtlassianOAuthUnconfiguredError()
  cleanupExpiredFlows()
  const scope = requireActingScope('an Atlassian connection')
  const routeMode = options.callbackBaseUrl !== undefined
  if (routeMode) {
    cancelOAuthFlow()
  } else {
    stopListening()
    for (const state of pendingFlows.keys()) dropFlow(state)
  }

  const verifier = randomBytes(32).toString('base64url')
  const challenge = createHash('sha256').update(verifier).digest('base64url')
  const state = randomBytes(24).toString('base64url')
  const expiresAt = Date.now() + PENDING_FLOW_TTL_MS
  const redirectUri = routeMode ? routeRedirectUri(options.callbackBaseUrl!) : REGISTERED_REDIRECT_URI

  if (!routeMode) await (options.listenForCallback ?? listenForCallback)()
  const timer = setTimeout(() => {
    dropFlow(state)
    if (!routeMode) stopListening()
    onCompleted?.({
      connected: false,
      error: 'The Atlassian sign-in expired. Try again.',
    })
  }, PENDING_FLOW_TTL_MS)
  timer.unref?.()
  pendingFlows.set(state, { verifier, expiresAt, redirectUri, scope, timer })

  const authUrl = new URL(AUTHORIZE_URL)
  authUrl.search = new URLSearchParams({
    audience: 'api.atlassian.com',
    client_id: ATLASSIAN_CLIENT_ID,
    scope: OAUTH_SCOPES.join(' '),
    redirect_uri: redirectUri,
    state,
    response_type: 'code',
    prompt: 'consent',
    code_challenge: challenge,
    code_challenge_method: 'S256',
  }).toString()

  return { authUrl: authUrl.toString(), expiresAt }
}

type OAuthCompletedListener = (event: AtlassianOAuthCompleted) => void

let onCompleted: OAuthCompletedListener | null = null
let activeCallbackServer: Server | null = null

export function setOAuthCompletedListener(listener: OAuthCompletedListener): void {
  onCompleted = listener
}

function stopListening(): void {
  activeCallbackServer?.close()
  activeCallbackServer = null
}

function listenForCallback(): Promise<void> {
  return new Promise((resolve, reject) => {
    const server = createServer((request, response) => {
      const url = requestUrl(request, REGISTERED_REDIRECT_URI)
      if (url?.pathname !== ATLASSIAN_CALLBACK_PATH) {
        response.writeHead(404).end('Not found')
        return
      }
      void answerOAuthCallback(url.searchParams).then((page) => {
        response.writeHead(page.status, { 'content-type': 'text/html; charset=utf-8' })
        response.end(page.html)
        stopListening()
      })
    })
    server.on('error', (error: NodeJS.ErrnoException) => {
      activeCallbackServer = null
      reject(error.code === 'EADDRINUSE' ? new AtlassianCallbackPortBusyError() : error)
    })
    server.listen(CALLBACK_PORT, '127.0.0.1', () => {
      activeCallbackServer = server
      resolve()
    })
  })
}

export function cancelOAuthFlow(): void {
  stopListening()
  const personKey = currentPersonKey()
  for (const [state, flow] of pendingFlows) {
    if (flow.scope.personKey === personKey) dropFlow(state)
  }
}

export type AtlassianOAuthCallbackOutcome =
  | { kind: 'connected'; siteUrl: string; products: Array<'jira'> }
  | { kind: 'denied' }
  | { kind: 'expired' }
  | { kind: 'no-sites' }
  | { kind: 'failed'; error: string }

export async function completeOAuthCallback(params: URLSearchParams): Promise<AtlassianOAuthCallbackOutcome> {
  cleanupExpiredFlows()

  const state = params.get('state')
  const flow = state ? pendingFlows.get(state) : undefined
  if (!state || !flow) return { kind: 'expired' }
  dropFlow(state)

  if (params.get('error')) return { kind: 'denied' }
  const code = params.get('code')
  if (!code) return { kind: 'failed', error: 'Atlassian did not return an authorization code.' }

  try {
    const token = await exchange({
      grant_type: 'authorization_code',
      client_id: ATLASSIAN_CLIENT_ID,
      client_secret: ATLASSIAN_CLIENT_SECRET,
      code,
      redirect_uri: flow.redirectUri,
      code_verifier: flow.verifier,
    })
    if (!token.refresh_token) {
      return { kind: 'failed', error: 'Atlassian did not grant offline access, so the connection could not be kept.' }
    }

    const site = await resolvePrimarySite(token.access_token)
    if (!site) return { kind: 'no-sites' }

    const granted = token.scope?.split(' ') ?? []
    const credential: AtlassianOAuthCredential = {
      siteUrl: site.url,
      cloudId: site.id,
      products: productsFromScopes(granted),
      accessToken: token.access_token,
      refreshToken: token.refresh_token,
      expiresAt: Date.now() + (token.expires_in ?? 3600) * 1000,
      scopes: granted,
    }
    if (site.name) credential.siteName = site.name
    await withActingScope(flow.scope, () => persistCredential(credential))
    return { kind: 'connected', siteUrl: site.url, products: credential.products }
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err)
    log.warn('atlassian_oauth_callback_failed', { error })
    return { kind: 'failed', error }
  }
}

export async function answerOAuthCallback(params: URLSearchParams): Promise<AtlassianOAuthResultPage> {
  const outcome = await completeOAuthCallback(params)
  const page = renderOAuthResult(outcome)
  const event: AtlassianOAuthCompleted = { connected: outcome.kind === 'connected' }
  if (outcome.kind !== 'connected') event.error = page.title
  onCompleted?.(event)
  return page
}

interface AtlassianOAuthResultPage {
  status: 200 | 400
  title: string
  html: string
}

interface OAuthResultCopy {
  status: 200 | 400
  title: string
  body: string
}

function oauthResultCopy(outcome: AtlassianOAuthCallbackOutcome): OAuthResultCopy {
  switch (outcome.kind) {
    case 'connected':
      return { status: 200, title: "You're connected", body: `Solus can now reach ${outcome.siteUrl}. Return to Solus to continue.` }
    case 'denied':
      return { status: 400, title: 'Connection cancelled', body: 'Nothing was changed. Return to Solus when you are ready to try again.' }
    case 'expired':
      return { status: 400, title: 'This sign-in expired', body: 'A sign-in is only valid for five minutes. Return to Solus and start it again.' }
    case 'no-sites':
      return { status: 400, title: 'No Atlassian site found', body: 'This account is not associated with a Jira site, so there is nothing for Solus to connect to.' }
    case 'failed':
      return { status: 400, title: 'Connection failed', body: outcome.error }
  }
}

function renderOAuthResult(outcome: AtlassianOAuthCallbackOutcome): AtlassianOAuthResultPage {
  const page = oauthResultCopy(outcome)
  return { status: page.status, title: page.title, html: resultPageHtml(page.title, page.body) }
}

function resultPageHtml(title: string, message: string): string {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(title)}</title>
  <style>
    :root { color-scheme: light dark; font-family: Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; }
    body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: Canvas; color: CanvasText; }
    main { width: min(420px, calc(100vw - 48px)); border: 1px solid color-mix(in srgb, CanvasText 14%, transparent); border-radius: 18px; padding: 32px; box-shadow: 0 24px 70px color-mix(in srgb, CanvasText 12%, transparent); }
    h1 { font-size: 1.35rem; line-height: 1.2; margin: 0 0 10px; letter-spacing: 0; }
    p { font-size: 0.95rem; line-height: 1.6; margin: 0; color: color-mix(in srgb, CanvasText 68%, transparent); }
  </style>
</head>
<body>
  <main>
    <h1>${escapeHtml(title)}</h1>
    <p>${escapeHtml(message)}</p>
  </main>
</body>
</html>`
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function productsFromScopes(scopes: string[]): Array<'jira'> {
  return scopes.some((scope) => scope.includes('jira')) ? ['jira'] : []
}

interface AuthorizationCodeExchange {
  grant_type: 'authorization_code'
  client_id: string
  client_secret: string
  code: string
  redirect_uri: string
  code_verifier: string
}

interface RefreshTokenExchange {
  grant_type: 'refresh_token'
  client_id: string
  client_secret: string
  refresh_token: string
}

const tokenErrorSchema = z.object({
  error: z.string().optional(),
  error_description: z.string().optional(),
})

class AtlassianTokenRejectedError extends Error {
  constructor(readonly status: number, reason: string) {
    super(reason)
    this.name = 'AtlassianTokenRejectedError'
  }
}

async function exchange(
  body: AuthorizationCodeExchange | RefreshTokenExchange,
): Promise<z.infer<typeof tokenResponseSchema>> {
  const response = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (!response.ok) {
    const parsed = await response.json()
      .then((payload) => tokenErrorSchema.safeParse(payload))
      .catch(() => null)
    const reason = parsed?.success
      ? [parsed.data.error, parsed.data.error_description].filter(Boolean).join(': ')
      : ''
    throw new AtlassianTokenRejectedError(
      response.status,
      reason
        ? `Atlassian rejected the token request (HTTP ${response.status}): ${reason}`
        : `Atlassian rejected the token request (HTTP ${response.status}).`,
    )
  }
  return tokenResponseSchema.parse(await response.json())
}

interface AtlassianSite {
  id: string
  url: string
  name?: string
}

async function resolvePrimarySite(accessToken: string): Promise<AtlassianSite | null> {
  const response = await fetch(RESOURCES_URL, {
    headers: { authorization: `Bearer ${accessToken}`, accept: 'application/json' },
  })
  if (!response.ok) throw new Error(`Could not list Atlassian sites (HTTP ${response.status}).`)
  const sites = z.array(accessibleResourceSchema).parse(await response.json())
  return sites[0] ?? null
}

const refreshInFlight = new Map<string, Promise<AtlassianStoredCredential | null>>()

export async function currentCredential(): Promise<AtlassianStoredCredential | null> {
  if (usesAccountIntegration()) return loadCredential()
  const credential = await loadCredential()
  if (!credential) return null
  if (credential.kind === 'apiToken') return credential
  if (credential.expiresAt - REFRESH_MARGIN_MS > Date.now()) return credential

  const key = currentPersonKey() ?? 'host'
  const current = refreshInFlight.get(key)
  if (current) return current
  const pending = refreshCredential(credential).finally(() => {
    if (refreshInFlight.get(key) === pending) refreshInFlight.delete(key)
  })
  refreshInFlight.set(key, pending)
  return pending
}

async function refreshCredential(
  credential: AtlassianOAuthCredential,
): Promise<AtlassianStoredCredential | null> {
  try {
    const token = await exchange({
      grant_type: 'refresh_token',
      client_id: ATLASSIAN_CLIENT_ID,
      client_secret: ATLASSIAN_CLIENT_SECRET,
      refresh_token: credential.refreshToken,
    })
    const refreshed: AtlassianOAuthCredential = {
      ...credential,
      accessToken: token.access_token,
      refreshToken: token.refresh_token ?? credential.refreshToken,
      expiresAt: Date.now() + (token.expires_in ?? 3600) * 1000,
    }
    await persistCredential(refreshed)
    return refreshed
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err)
    const rejected = err instanceof AtlassianTokenRejectedError && err.status >= 400 && err.status < 500
    if (rejected) await clearCredential()
    log.warn('atlassian_token_refresh_failed', { error, discardedGrant: rejected })
    return null
  }
}
