import { useCallback, useEffect, useRef, useState } from 'react'
import { hasHostCapability } from '@solus/client-core/host-capabilities'
import type { IpcContext } from '@solus/contracts/types'
import type { HostConnection } from '../hosts/host-connections'


const REFRESH_WINDOW_MS = 60_000

export interface HostPathRequest {
  path: string
  ctx?: IpcContext
}

export type HostMediaRequest =
  | HostPathRequest
  | { assetId: string; ctx?: undefined }
  | { githubMediaUrl: string; repository?: string; ctx?: IpcContext }

interface SignedUrl {
  url: string
  expiresAt: number
  /** Names this version of the file on this host, for a cache that outlives the URL. */
  cacheKey?: string
}

const signedUrls = new Map<string, SignedUrl>()
const pendingMints = new Map<string, Promise<SignedUrl>>()

const cacheKey = (hostId: string, request: HostMediaRequest) =>
  'assetId' in request
    ? `${hostId}\u0000asset\u0000${request.assetId}`
    : 'githubMediaUrl' in request
      ? `${hostId}\u0000github\u0000${request.repository ?? ''}\u0000${request.githubMediaUrl}`
      : `${hostId}\u0000${request.ctx?.session.workingDirectory ?? ''}\u0000${request.path}`


async function mint(connection: HostConnection, request: HostMediaRequest): Promise<SignedUrl> {
  const capability = 'githubMediaUrl' in request ? 'githubMediaUrls' : 'assetUrls'
  if (!hasHostCapability(await connection.facts.when('capabilities'), capability)) {
    throw new Error('Update the host to show media from it.')
  }
  const signed = 'assetId' in request
    ? await connection.api.assetCreateUrl(undefined, { assetId: request.assetId })
    : 'githubMediaUrl' in request
      ? await connection.api.prMediaUrl(request.ctx, request.githubMediaUrl, request.repository)
      : await connection.api.assetCreateUrl(request.ctx, { path: request.path })
  const origin = new URL(connection.transport.serverUrl).origin
  return {
    url: new URL(signed.relativeUrl, `${origin}/`).toString(),
    expiresAt: signed.expiresAt,
    ...(signed.revision && { cacheKey: `solus-media:${JSON.stringify([cacheKey(connection.hostId, request), signed.revision])}` }),
  }
}

export async function resolveHostMediaUrl(
  connection: HostConnection,
  request: HostMediaRequest,
  refresh = false,
): Promise<string> {
  return (await resolveHostMedia(connection, request, refresh)).url
}

export async function resolveHostMedia(
  connection: HostConnection,
  request: HostMediaRequest,
  refresh = false,
): Promise<SignedUrl> {
  const key = cacheKey(connection.hostId, request)
  const cached = signedUrls.get(key)
  if (!refresh && cached && cached.expiresAt - Date.now() > REFRESH_WINDOW_MS) return cached
  let pending = pendingMints.get(key)
  if (!pending) {
    pending = mint(connection, request)
    pendingMints.set(key, pending)
    const settled = pending
    void settled.then(
      () => { if (pendingMints.get(key) === settled) pendingMints.delete(key) },
      () => { if (pendingMints.get(key) === settled) pendingMints.delete(key) },
    )
  }
  const signed = await pending
  signedUrls.set(key, signed)
  return signed
}

export type HostMediaUrlState =
  | { kind: 'loading' }
  | { kind: 'ready'; url: string }
  | { kind: 'failed'; message: string }

export interface HostMediaUrl {
  state: HostMediaUrlState
  refresh: () => Promise<string | null>
}

export function useHostMediaUrl(
  connection: HostConnection | null,
  request: HostMediaRequest | null,
): HostMediaUrl {
  const key = connection && request ? cacheKey(connection.hostId, request) : null
  const requestRef = useRef(request)
  useEffect(() => { requestRef.current = request })
  const [loaded, setLoaded] = useState<{ key: string; state: HostMediaUrlState } | null>(null)

  useEffect(() => {
    const current = requestRef.current
    if (!connection || !current || key === null) return
    let active = true
    resolveHostMediaUrl(connection, current).then(
      (url) => { if (active) setLoaded({ key, state: { kind: 'ready', url } }) },
      (cause: unknown) => {
        if (active) setLoaded({ key, state: { kind: 'failed', message: cause instanceof Error ? cause.message : String(cause) } })
      },
    )
    return () => { active = false }
  }, [connection, key])

  const refresh = useCallback(async () => {
    const current = requestRef.current
    if (!connection || !current) return null
    return resolveHostMediaUrl(connection, current, true).catch(() => null)
  }, [connection])

  return { state: loaded && loaded.key === key ? loaded.state : { kind: 'loading' }, refresh }
}
