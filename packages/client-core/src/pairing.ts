import { z } from 'zod'
import type { KnownHost } from './known-host'
import { mergeRoutes, routeForUrl } from '@solus/contracts/host-routes'
import { hostIdentityKeySchema } from '@solus/contracts/host-identity'
import { DEFAULT_SERVER_PORT } from '@solus/contracts/types'
import { PAIR_APPROVAL_WAIT_MS, type PairApprovalStartRequest, type PairApprovalWaitRequest } from '@solus/contracts/add-machine'


const tolerantString = z.string().optional().catch(undefined)
const tolerantOs = z.enum(['macos', 'windows', 'linux']).optional().catch(undefined)
const serverErrorSchema = z.object({ error: tolerantString }).catch({})
const pairResponseSchema = z.object({
  sessionToken: tolerantString,
  installationId: tolerantString,
  os: tolerantOs,
  identityKey: hostIdentityKeySchema.optional().catch(undefined),
}).catch({})

export interface ParsedPairLink {
  url: string
  pairToken: string
}

export interface PairServerInput {
  url: string
  pairToken?: string
  deviceLabel: string
  serverLabel?: string
  reportedName?: string
  replacesSessionToken?: string
  fetchImpl?: typeof fetch
  onTailnet?: boolean
}

export interface PairServerResult {
  server: KnownHost
  sessionToken: string
  installationId: string
}

export async function withPairingTimeout<T>(run: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 5_000)
  try { return await run(controller.signal) } finally { clearTimeout(timer) }
}

export interface PairEndpoint {
  kind: 'loopback' | 'lan' | 'tailnet'
  host: string
  port: number
}

const ENDPOINT_REACH = { tailnet: 0, lan: 1, loopback: 2 } satisfies Record<PairEndpoint['kind'], number>

export function bestPairEndpoint<E extends PairEndpoint>(endpoints: readonly E[]): E | null {
  return [...endpoints].sort((a, b) => ENDPOINT_REACH[a.kind] - ENDPOINT_REACH[b.kind])[0] ?? null
}

export function appPairLink(pairingLink: string): string {
  return `solus://pair?link=${encodeURIComponent(pairingLink)}`
}

export function pairLink(endpoint: PairEndpoint, pairToken: string): string {
  return `http://${endpoint.host}:${endpoint.port}/pair#token=${pairToken}`
}

export function hostedPairLink(serveUrl: string, pairToken: string): string {
  const host = new URL(serveUrl).host
  return `https://app.solus.sh/pair?host=${encodeURIComponent(host)}#token=${encodeURIComponent(pairToken)}`
}

export function parsePairLink(link: string): ParsedPairLink | null {
  try {
    const u = new URL(link.trim())
    const fragment = u.hash.startsWith('#') ? u.hash.slice(1) : u.hash
    const params = new URLSearchParams(fragment)
    const pairToken = params.get('token')
    if (!pairToken) return null
    if (u.origin === 'https://app.solus.sh' && u.pathname === '/pair') {
      const host = u.searchParams.get('host')
      if (!host || !/^[a-z0-9-]+(?:\.[a-z0-9-]+)*\.ts\.net(?::\d{1,5})?$/i.test(host)) return null
      const target = new URL(`https://${host}`)
      if (target.port && (Number(target.port) < 1 || Number(target.port) > 65535)) return null
      return { url: target.origin, pairToken }
    }
    return { url: `${u.protocol}//${u.host}`, pairToken }
  } catch {
    return null
  }
}

export type PairSecret = { kind: 'link'; url: string; pairToken: string } | { kind: 'code'; code: string }

export function classifyPairSecret(value: string): PairSecret | null {
  const link = parsePairLink(value)
  if (link) return { kind: 'link', ...link }
  const compact = value.trim().replace(/[\s-]/g, '')
  return /^\d{6}$/.test(compact) ? { kind: 'code', code: compact } : null
}

export function normalizeServerUrl(input: string): string {
  const trimmed = input.trim().replace(/\/+$/, '')
  if (!trimmed) return ''
  if (/^https?:\/\//i.test(trimmed)) return trimmed
  try {
    const url = new URL(`http://${trimmed}`)
    if (!url.port) url.port = String(DEFAULT_SERVER_PORT)
    return url.toString().replace(/\/+$/, '')
  } catch {
    return `http://${trimmed}`
  }
}

export function pairCodeSteps(machineName: string): string {
  return `On ${machineName}, run \`solus pair\`, or choose Show pairing code in the command palette of Solus there.`
}

export function urlHost(url: string): string {
  try {
    return new URL(url).host
  } catch {
    return url
  }
}

export async function pairServer(input: PairServerInput): Promise<PairServerResult> {
  const url = normalizeServerUrl(input.url)
  const res = await (input.fetchImpl ?? fetch)(`${url}/pair`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      pairToken: input.pairToken,
      deviceLabel: input.deviceLabel,
      replacesSessionToken: input.replacesSessionToken,
    }),
  })
  if (!res.ok) {
    const body = serverErrorSchema.parse(await res.json().catch(() => ({})))
    throw new Error(body.error ?? `Pair failed (${res.status})`)
  }
  return pairedServer(url, pairResponseSchema.parse(await res.json().catch(() => ({}))), input)
}

function pairedServer(url: string, body: z.infer<typeof pairResponseSchema>, input: Pick<PairServerInput, 'serverLabel' | 'reportedName' | 'onTailnet'>): PairServerResult {
  if (!body.sessionToken) throw new Error('Pair response did not include a session token')
  if (!body.installationId) throw new Error('Pair response did not include an installation id')

  const userLabel = input.serverLabel?.trim() ?? ''
  const server: KnownHost = {
    id: body.installationId,
    label: userLabel || input.reportedName || urlHost(url),
    hasUserLabel: !!userLabel,
    routes: mergeRoutes([], [routeForUrl(url, input.onTailnet)], 'pairing', Date.now()),
    sessionToken: body.sessionToken,
    installationId: body.installationId,
    os: body.os,
    identityKey: body.identityKey,
    lastConnected: Date.now(),
  }
  if (url.startsWith('https:')) server.tokenPairedOverHttps = true

  return { server, sessionToken: body.sessionToken, installationId: body.installationId }
}

export type RequestPairApprovalResult =
  | { status: 'approved'; result: PairServerResult }
  | { status: 'denied' } | { status: 'expired' } | { status: 'unavailable' }

const approvalStartSchema = z.object({ requestId: z.string().min(1), expiresAt: z.number(), waitToken: z.string().min(1) })
const approvalStatusSchema = z.object({ status: tolerantString }).catch({})
const APPROVAL_CALL_TIMEOUT_MS = PAIR_APPROVAL_WAIT_MS + 15_000

export async function requestPairApproval(input: Omit<PairServerInput, 'pairToken'> & { checkCode: string; signal?: AbortSignal; onWaiting?: (start: { expiresAt: number }) => void }): Promise<RequestPairApprovalResult> {
  const url = normalizeServerUrl(input.url)
  const host = urlHost(url)
  const post = async (path: '/pair/request' | '/pair/request/wait', body: PairApprovalStartRequest | PairApprovalWaitRequest): Promise<Response> => {
    const call = new AbortController()
    const stop = () => call.abort()
    const timer = setTimeout(stop, APPROVAL_CALL_TIMEOUT_MS)
    input.signal?.addEventListener('abort', stop, { once: true })
    let res: Response
    try {
      if (input.signal?.aborted) throw stoppedError()
      res = await (input.fetchImpl ?? fetch)(`${url}${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
        signal: call.signal,
      })
    } catch (error) {
      if (input.signal?.aborted) throw stoppedError()
      if (call.signal.aborted) throw new Error(`${host} did not answer the approval request in time.`)
      throw new Error(`Could not reach ${host}: ${error instanceof Error ? error.message : String(error)}`)
    } finally {
      clearTimeout(timer)
      input.signal?.removeEventListener('abort', stop)
    }
    if (res.status === 429) throw new Error(`${host} refused the approval request: too many requests. Try again in a few minutes.`)
    return res
  }
  const failure = async (res: Response): Promise<Error> => {
    const body = serverErrorSchema.parse(await res.json().catch(() => ({})))
    return new Error(body.error ?? `Approval request failed (${res.status})`)
  }

  const startRes = await post('/pair/request', { deviceLabel: input.deviceLabel.trim().slice(0, 64) || 'Unknown device', checkCode: input.checkCode, replacesSessionToken: input.replacesSessionToken })
  if (startRes.status === 404) return { status: 'unavailable' }
  if (!startRes.ok) throw await failure(startRes)
  const started = approvalStartSchema.safeParse(await startRes.json().catch(() => null))
  if (!started.success) throw new Error(`${host} sent an approval request reply that Solus cannot read.`)
  const { requestId, waitToken, expiresAt } = started.data
  input.onWaiting?.({ expiresAt })

  for (;;) {
    const res = await post('/pair/request/wait', { requestId, waitToken })
    if (res.status === 404) return { status: 'unavailable' }
    if (!res.ok) throw await failure(res)
    const body: unknown = await res.json().catch(() => null)
    const { status } = approvalStatusSchema.parse(body)
    if (status === 'pending') continue
    if (status === 'denied' || status === 'expired') return { status }
    if (status === 'approved') return { status: 'approved', result: pairedServer(url, pairResponseSchema.parse(body), input) }
    throw new Error(`${host} sent an approval status that Solus cannot read.`)
  }
}

function stoppedError(): Error {
  const error = new Error('The approval request was stopped.')
  error.name = 'AbortError'
  return error
}
