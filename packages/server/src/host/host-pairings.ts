import { carriesTokenInClear, routeForUrl } from '@solus/contracts/host-routes'
import { z } from 'zod'
import { classifyPairSecret, pairServer, normalizeServerUrl, requestPairApproval, type PairServerResult } from '@solus/client-core/pairing'
import { normalizeCheckCode } from '@solus/contracts/add-machine'
import { listingOf } from '@solus/client-core/host-join'
import { answersAsSavedHost } from '@solus/client-core/host-link'
import { readHostHealth, refreshHostSession } from '@solus/client-core/host-http'
import { dialHostSocket } from '@solus/client-core/host-socket'
import { hostPairRequestSchema, type HostPairRequest, type HostPairingsSnapshot, type HostClientPairing } from '@solus/contracts/host-pairing'
import type { HostListing } from '@solus/contracts/host-list'
import { SESSION_TOKEN_TTL_MS, getHostId } from '../admission/auth'
import { announceHostRecordsChanged, findHostRecord, hostCredential, readHostRecords, clearHostCredential, removeHostListing, saveHostConnection } from './host-list'

const TIMEOUT_MS = 5_000
const REFRESH_AFTER_MS = 24 * 60 * 60 * 1000
const codeSchema = z.object({ token: z.string().min(1) })

function pairingUrl(input: string): string {
  const parsed = new URL(normalizeServerUrl(input))
  if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password || parsed.search || parsed.hash || !['', '/'].includes(parsed.pathname)) {
    throw new Error('Use an HTTP or HTTPS server address with no credentials, path, query, or fragment.')
  }
  const url = parsed.origin
  const route = routeForUrl(url)
  if (route.kind !== 'lan' && carriesTokenInClear(route)) throw new Error('Use HTTPS for a host outside the local network.')
  return url
}

function pairingSecret(url: string, code: string): string {
  const secret = classifyPairSecret(code)
  if (!secret) throw new Error('That is not a pairing code. A pairing code is 6 digits or a pair link. Nothing was sent.')
  if (secret.kind === 'code') return secret.code
  if (normalizeServerUrl(secret.url) !== url) throw new Error('The pairing link names a different server. Use the address from that link.')
  return secret.pairToken
}

function approvalCheckCode(value: string | undefined): string {
  const checkCode = value === undefined ? null : normalizeCheckCode(value)
  if (!checkCode) throw new Error('That is not a check code. A check code is 8 letters and digits, such as K7QM-2XFD.')
  return checkCode
}

interface PairingTarget {
  url: string
  name: string
  hostId: string
  generation: number
  before: ReturnType<typeof findHostRecord>
  replaced: string | undefined
}

export class HostPairings {
  private readonly generations = new Map<string, number>()
  private readonly renewals = new Map<string, Promise<string | null>>()
  private readonly uses = new Map<string, { reachedAt?: number; error: string | null }>()
  constructor(
    private readonly selfName: () => string,
    private readonly fetchImpl: typeof fetch = fetch,
    private readonly now = Date.now,
    private readonly approve: typeof requestPairApproval = requestPairApproval,
    private readonly introducedCredential?: (hostId: string) => Promise<string | null>,
  ) {}

  snapshot(): HostPairingsSnapshot {
    const records = readHostRecords()
    return {
      hosts: records.flatMap((record) => !record.forgotten && record.pairing ? [{
        listing: record.listing, pairedAt: record.pairing.pairedAt, url: record.pairing.url,
      }] : []),
      forgotten: records.filter((record) => record.forgotten).map((record) => record.listing.hostId),
    }
  }

  listed(): HostPairingsSnapshot {
    const now = this.now()
    const snapshot = this.snapshot()
    const introductions = this.introducedCredential ? readHostRecords().flatMap(({ listing, introduction, pairing, forgotten }) =>
      introduction && !pairing && !forgotten && listing.identityKey && hostCredential(listing.hostId, 'introduction')
        ? [{ listing, introducedAt: introduction.introducedAt }] : [],
    ) : []
    if (introductions.length > 0) snapshot.introductions = introductions
    return {
      ...snapshot,
      hosts: snapshot.hosts.map((host) => {
        const hostId = host.listing.hostId
        const refreshedAt = findHostRecord(hostId)?.pairing?.refreshedAt ?? host.pairedAt
        const use = this.uses.get(hostId)
        const expiresAt = refreshedAt + SESSION_TOKEN_TTL_MS
        const hasEnded = expiresAt <= now || !hostCredential(hostId, 'pairing')
        return { ...host, health: { lastReachedAt: Math.max(use?.reachedAt ?? 0, refreshedAt), lastError: use?.error ?? null, expiresAt: hasEnded ? null : expiresAt } }
      }),
    }
  }

  noteUse(hostId: string, error: string | null): void {
    const known = this.uses.get(hostId)
    this.uses.set(hostId, error === null ? { reachedAt: this.now(), error: null } : { reachedAt: known?.reachedAt, error })
    if ((known?.error ?? null) !== error) announceHostRecordsChanged()
  }

  async pair(input: HostPairRequest, signal?: AbortSignal): Promise<HostListing> {
    const request = hostPairRequestSchema.parse(input)
    const url = pairingUrl(request.url)
    const way: { pairToken: string | undefined } | { checkCode: string } = request.code !== undefined ? { pairToken: pairingSecret(url, request.code) }
      : request.checkCode !== undefined ? { checkCode: approvalCheckCode(request.checkCode) }
      : { pairToken: undefined }
    const target = await this.target(url, signal)
    const result = 'pairToken' in way
      ? await this.pairWithCode(target, way.pairToken, request.label, signal)
      : await this.pairByApproval(target, way.checkCode, request.label, signal)
    return this.save(target, result, signal)
  }

  private async pairWithCode(target: PairingTarget, pairToken: string | undefined, label: string | undefined, signal?: AbortSignal): Promise<PairServerResult> {
    const fetchPair: typeof fetch = async (input, init) => {
      const timeout = AbortSignal.timeout(TIMEOUT_MS)
      const pairSignal = signal ? AbortSignal.any([timeout, signal]) : timeout
      let response: Response
      try {
        response = await this.fetchImpl(input, { ...init, redirect: 'error', signal: pairSignal })
      } catch {
        if (signal?.aborted) throw new Error('Pairing was canceled.')
        if (timeout.aborted) throw new Error('The host did not answer the pairing request in time.')
        throw new Error('Could not send the pairing request to the host.')
      }
      if (response.ok) return response
      void response.body?.cancel().catch(() => {})
      if (response.status === 401 && !pairToken) throw new Error(`${target.name || 'That host'} does not let this host join without a pairing code.`)
      if (response.status === 401) throw new Error('The host did not accept the pairing code (HTTP 401). Run solus pair on that host for a new code.')
      if (response.status === 429) throw new Error('Too many pairing attempts (HTTP 429). Wait before you try again.')
      throw new Error(`The host returned HTTP ${response.status} for the pairing request.`)
    }
    return pairServer({ url: target.url, pairToken, serverLabel: label, reportedName: target.name, deviceLabel: this.deviceLabel(), replacesSessionToken: target.replaced, fetchImpl: fetchPair })
  }

  private async pairByApproval(target: PairingTarget, checkCode: string, label: string | undefined, signal?: AbortSignal): Promise<PairServerResult> {
    const fetchApproval: typeof fetch = (input, init) => this.fetchImpl(input, { ...init, redirect: 'error' })
    const answer = await this.approve({ url: target.url, checkCode, serverLabel: label, reportedName: target.name, deviceLabel: this.deviceLabel(), replacesSessionToken: target.replaced, fetchImpl: fetchApproval, signal })
    if (answer.status === 'denied') throw new Error('The owner of that host denied the request.')
    if (answer.status === 'expired') throw new Error('Nobody approved the request before it expired. Ask again.')
    if (answer.status === 'unavailable') throw new Error('That host does not take approval requests. Use a pairing code.')
    return answer.result
  }

  private async target(url: string, signal?: AbortSignal): Promise<PairingTarget> {
    const health = await readHostHealth(this.fetchImpl, url, AbortSignal.any([AbortSignal.timeout(TIMEOUT_MS), ...(signal ? [signal] : [])]))
    if (!health) throw new Error('The Solus host did not answer its health check.')
    if (health.hostId === getHostId()) throw new Error('This is the current host. It cannot pair with itself.')
    const hostId = health.hostId
    return {
      url,
      name: health.name,
      hostId,
      generation: this.nextGeneration(hostId),
      before: findHostRecord(hostId),
      replaced: hostCredential(hostId, 'pairing') ?? undefined,
    }
  }

  private async save(target: PairingTarget, result: PairServerResult, signal?: AbortSignal): Promise<HostListing> {
    const { url, hostId } = target
    if (result.hostId !== hostId) throw new Error('A different host answered the pairing request. Nothing was saved.')
    if (!result.server.identityKey && url.startsWith('http:')) throw new Error('This host is too old to prove its identity over HTTP. Update it or use HTTPS.')
    if (signal?.aborted || this.generations.get(hostId) !== target.generation || findHostRecord(hostId)?.forgotten && !target.before?.forgotten) {
      throw new Error('Pairing ended before it could be saved. Pair again if you still want access.')
    }
    const { sessionToken } = result.server
    const listing = listingOf(result.server)
    if (!listing) throw new Error('The pairing reply did not name a remote host.')
    const now = this.now()
    saveHostConnection(listing, { kind: 'pairing', token: sessionToken, settings: { url, pairedAt: now, refreshedAt: now } })
    this.uses.delete(hostId)
    return findHostRecord(hostId)!.listing
  }

  private deviceLabel(): string {
    return `${this.selfName()} (Solus host)`
  }

  forget(hostId: string): boolean {
    this.nextGeneration(hostId)
    this.uses.delete(hostId)
    return removeHostListing(hostId)
  }

  async credential(hostId: string): Promise<string | null> {
    const record = findHostRecord(hostId)
    const connection = record?.pairing
    const token = hostCredential(hostId, 'pairing')
    if (!record || !connection || !token) return null
    if (!await answersAsSavedHost(this.fetchImpl, { url: connection.url }, record.listing, AbortSignal.timeout(TIMEOUT_MS))) {
      this.noteUse(hostId, `It did not answer as ${record.listing.label} at ${connection.url}.`)
      return null
    }
    if (hostCredential(hostId, 'pairing') !== token) return null
    if (this.now() - connection.refreshedAt < REFRESH_AFTER_MS) return token
    const refreshed = await refreshHostSession(this.fetchImpl, connection.url, token, TIMEOUT_MS)
    if (hostCredential(hostId, 'pairing') !== token) return null
    if (refreshed.result === 'unauthorized') {
      clearHostCredential(hostId, 'pairing')
      this.noteUse(hostId, 'It refused the credential of this pairing. Pair it again.')
      return null
    }
    if (refreshed.result !== 'refreshed') return token
    saveHostConnection(record.listing, { kind: 'pairing', token: refreshed.sessionToken, settings: { ...connection, refreshedAt: this.now() } })
    this.noteUse(hostId, null)
    return refreshed.sessionToken
  }

  async renewOnUse(hostId: string): Promise<boolean> {
    const record = findHostRecord(hostId)
    if (!record?.pairing || record.forgotten) return false
    if (this.now() - record.pairing.refreshedAt < REFRESH_AFTER_MS) return true
    let renewal = this.renewals.get(hostId)
    if (!renewal) {
      renewal = this.credential(hostId).finally(() => this.renewals.delete(hostId))
      this.renewals.set(hostId, renewal)
    }
    return (await renewal) !== null
  }

  async forClient(hostId: string): Promise<HostClientPairing> {
    const record = findHostRecord(hostId)
    const kind = record?.pairing ? 'pairing' : 'introduction'
    const url = record?.[kind]?.url
    if (!record || !url || record.forgotten) throw new Error('This host no longer has access to that machine. Pair it again.')
    const token = await (kind === 'pairing' ? this.credential(hostId) : this.introducedCredential?.(hostId))
    const isCurrent = () => findHostRecord(hostId)?.[kind]?.url === url && hostCredential(hostId, kind) === token
    if (!token || !isCurrent()) throw new Error('This host no longer has access to that machine. Pair it again.')
    const dialed = await dialHostSocket(url, { credential: { kind: 'session-token', token } }, { timeoutMs: TIMEOUT_MS })
    if (!dialed.ok) {
      if (kind === 'pairing') this.noteUse(hostId, dialed.code === 'UNAUTHORIZED' ? 'It refused the credential of this pairing. Pair it again.' : `It did not accept a connection at ${url}.`)
      throw new Error('The remote host refused this connection. Pair it again.')
    }
    if (kind === 'pairing') this.noteUse(hostId, null)
    try {
      const result = await dialed.socket.call('connectionsGeneratePairToken', [], TIMEOUT_MS)
      if (result.error) throw new Error('The remote host could not create a client pairing code.')
      const code = codeSchema.parse(result.result).token
      if (!isCurrent()) throw new Error('This host changed while the code was made.')
      return { listing: record.listing, url, code }
    } finally { dialed.socket.close() }
  }

  private nextGeneration(hostId: string): number {
    const generation = (this.generations.get(hostId) ?? 0) + 1
    this.generations.set(hostId, generation)
    return generation
  }
}
