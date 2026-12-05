import type { Env, Hono } from 'hono'
import { Readable } from 'node:stream'
import { SESSION_BUNDLE_CONTENT_TYPE, SESSION_BUNDLE_ROUTE_PREFIX, type SessionBundleTransfers } from '../sync/sessions/session-bundle-transfers'
import type { SessionBundleReceipts } from '../sync/sessions/session-bundle-receipts'

function openRangeStart(range: string): number | null {
  const match = /^bytes=(\d+)-$/.exec(range.trim())
  return match ? Number(match[1]) : null
}

function bearerOf(header: string | undefined): string {
  const value = header ?? ''
  return value.toLowerCase().startsWith('bearer ') ? value.slice(7).trim() : ''
}

export function registerSessionBundleRoute<E extends Env>(
  app: Hono<E>,
  transfers: Pick<SessionBundleTransfers, 'download'> | undefined,
  receipts?: Pick<SessionBundleReceipts, 'upload'>,
): void {
  if (receipts) {
    app.put(`${SESSION_BUNDLE_ROUTE_PREFIX}:transferId`, async (c) => {
      const secret = bearerOf(c.req.header('authorization'))
      if (!secret) return c.json({ error: 'Unauthorized' }, 401)
      const upload = await receipts.upload(c.req.param('transferId'), secret, c.req.raw.body)
      if (upload.kind === 'refused') return c.json({ error: 'Unauthorized' }, 401)
      if (upload.kind === 'bad-size') return c.json({ error: 'The bundle is not the size that the push declared.' }, 400)
      return c.body(null, 204)
    })
  }
  if (!transfers) return
  app.get(`${SESSION_BUNDLE_ROUTE_PREFIX}:transferId`, (c) => {
    const secret = bearerOf(c.req.header('authorization'))
    if (!secret) return c.json({ error: 'Unauthorized' }, 401)
    const range = c.req.header('range')
    const start = range === undefined ? 0 : openRangeStart(range) ?? Number.NaN
    const download = transfers.download(c.req.param('transferId'), secret, start)
    if (download.kind === 'refused') return c.json({ error: 'Unauthorized' }, 401)
    if (download.kind === 'bad-range') {
      return new Response(null, { status: 416, headers: { 'accept-ranges': 'bytes', 'content-range': `bytes */${download.size}` } })
    }
    const headers = {
      'content-type': SESSION_BUNDLE_CONTENT_TYPE,
      'content-length': String(download.size - download.start),
      'accept-ranges': 'bytes',
      'cache-control': 'no-store',
    }
    const body = Readable.toWeb(download.stream) as ReadableStream<Uint8Array>
    if (range === undefined) return new Response(body, { status: 200, headers })
    return new Response(body, {
      status: 206,
      headers: { ...headers, 'content-range': `bytes ${download.start}-${download.size - 1}/${download.size}` },
    })
  })
}
