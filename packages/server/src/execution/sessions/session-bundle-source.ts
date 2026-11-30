import { open, type FileHandle } from 'node:fs/promises'
import { SESSION_BUNDLE_CONTENT_TYPE, SESSION_BUNDLE_ROUTE_PREFIX } from '../../sync/sessions/session-bundle-transfers'
import type { RemoteHosts, ReachRequest } from '../orchestration/remote-hosts'
import { SessionSyncError, type SessionSourceRequest, type SourceBundle } from './session-sync'

/** A dropped stream continues from its last byte this many times. */
const STREAM_RESUMES = 3
/** A stream that sends no byte for this long is dropped, and continues if it can. */
const STREAM_IDLE_MS = 30_000

/** A host as a source: its copy comes as one HTTP stream. */
export async function fetchSessionBundle(
  hosts: RemoteHosts,
  reach: ReachRequest,
  { sessionId, have, sourceHostId, outFile, signal }: SessionSourceRequest,
): Promise<SourceBundle> {
  if (!sourceHostId) throw new SessionSyncError('source-offline', 'The last run host is not known.')
  const target = await hosts.find(reach, sourceHostId)
  if ('error' in target) throw new SessionSyncError('source-offline', `${sourceHostId} is offline or cannot be reached.`)
  const remote = hosts.connect(target)
  if ('error' in remote) throw new SessionSyncError('source-offline', `${target.label} is offline: ${remote.error}`)
  try {
    signal.throwIfAborted()
    const answer = await remote.call('session repository bundle', () => remote.api.sessionRepositoryBundle({ sessionId, have }))
    if (answer.state !== 'ready') return answer
    if (!Number.isSafeInteger(answer.size) || answer.size <= 0) throw new Error('Invalid bundle size.')
    const file = await open(outFile, 'wx', 0o600)
    try {
      await streamBundle(remote.httpUrl(), { transferId: answer.transferId, secret: answer.downloadSecret, size: answer.size }, file, signal)
    } finally {
      await file.close()
    }
    return { state: 'ready', repositoryPath: outFile, head: answer.head, source: 'host' }
  } catch (error) {
    signal.throwIfAborted()
    throw new SessionSyncError('source-offline', `${target.label} is offline or its session bundle could not be read: ${error instanceof Error ? error.message : String(error)}`)
  }
}

interface StreamedTransfer { transferId: string; secret: string; size: number }

/**
 * Downloads the file of a transfer from `GET /session-bundles/<transferId>`. After a
 * dropped stream, it asks for the bytes after the last one it wrote.
 */
async function streamBundle(httpUrl: string, transfer: StreamedTransfer, file: FileHandle, signal: AbortSignal): Promise<void> {
  const url = `${httpUrl.replace(/\/+$/, '')}${SESSION_BUNDLE_ROUTE_PREFIX}${encodeURIComponent(transfer.transferId)}`
  let written = 0
  for (let attempt = 0; ; attempt++) {
    signal.throwIfAborted()
    const idle = new AbortController()
    let idleTimer = setTimeout(() => idle.abort(), STREAM_IDLE_MS)
    try {
      const body = await openStream(url, transfer, written, AbortSignal.any([signal, idle.signal]))
      const reader = body.getReader()
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        clearTimeout(idleTimer)
        idleTimer = setTimeout(() => idle.abort(), STREAM_IDLE_MS)
        if (written + value.byteLength > transfer.size) throw new BundleStreamRefused('The bundle stream is larger than the bundle.')
        await file.write(value, 0, value.byteLength, written)
        written += value.byteLength
      }
      if (written === transfer.size) return
      throw new Error('The bundle stream ended before the end of the bundle.')
    } catch (error) {
      signal.throwIfAborted()
      if (error instanceof BundleStreamRefused || attempt >= STREAM_RESUMES) throw error
    } finally {
      clearTimeout(idleTimer)
    }
  }
}

/** The body of one request for the bytes from `written` to the end, after its answer is checked. */
async function openStream(url: string, transfer: StreamedTransfer, written: number, signal: AbortSignal): Promise<ReadableStream<Uint8Array>> {
  const headers = new Headers({ authorization: `Bearer ${transfer.secret}` })
  if (written > 0) headers.set('range', `bytes=${written}-`)
  const response = await fetch(url, { headers, signal })
  const isBundle = response.headers.get('content-type') === SESSION_BUNDLE_CONTENT_TYPE
  const isContinued = written === 0 || response.headers.get('content-range') === `bytes ${written}-${transfer.size - 1}/${transfer.size}`
  if (response.status !== (written > 0 ? 206 : 200) || !isBundle || !isContinued || !response.body) {
    await response.body?.cancel()
    throw new BundleStreamRefused(`The host answered the bundle stream with HTTP ${response.status}, not the bytes from ${written}.`)
  }
  return response.body
}

/** A stream that continuing cannot correct. */
class BundleStreamRefused extends Error {}
