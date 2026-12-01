import { createHash } from 'node:crypto'
import { constants } from 'node:fs'
import { open } from 'node:fs/promises'
import { z } from 'zod'
import type { BrowserCaptureAttachment, BrowserCaptureChatRef } from '@solus/contracts/browser-types'
import { MAX_VIDEO_UPLOAD_BYTES } from '@solus/contracts/media-types'
import { MAX_ATTACHMENT_UPLOAD_BYTES } from '@solus/contracts/rpc'
import { getAssetSigningSecret, readSignedToken, signToken } from '../admission/signed-token'
import { ASSET_ID, storedAssetPath } from '../data/assets/asset-paths'
import { storeAttachmentBytes } from '../data/assets/attachment-store'

const captureToken = z.object({
  kind: z.literal('browser-capture'),
  sessionId: z.string().min(1),
  assetId: z.string().regex(ASSET_ID),
}).strict()

export function browserCaptureChatRef(
  sessionId: string | undefined,
  assetId: string,
  secret?: Buffer,
): BrowserCaptureChatRef | undefined {
  if (!sessionId) return undefined
  return {
    sessionId,
    token: signToken({ kind: 'browser-capture', sessionId, assetId }, secret ?? getAssetSigningSecret()),
  }
}

/** The RPC gate has already checked drive.attach for the requested session. */
export async function stageBrowserCapture(
  sessionId: string,
  assetId: string,
  token: string,
  options: { secret?: Buffer; assetsDir?: string; attachmentsDir?: string } = {},
): Promise<BrowserCaptureAttachment> {
  const capture = token.length <= 2048
    ? readSignedToken(token, options.secret ?? getAssetSigningSecret(), captureToken)
    : null
  if (!capture || capture.sessionId !== sessionId || capture.assetId !== assetId) {
    throw new Error('This capture does not belong to this chat on this host.')
  }
  const video = assetId.endsWith('.mp4')
  if (!video && !assetId.endsWith('.png')) throw new Error('This asset is not a browser capture.')
  const mimeType = video ? 'video/mp4' : 'image/png'
  const limit = video ? MAX_VIDEO_UPLOAD_BYTES : MAX_ATTACHMENT_UPLOAD_BYTES
  const name = `${video ? 'recording' : 'screenshot'}-${assetId.slice(0, 12)}.${video ? 'mp4' : 'png'}`
  const file = await open(
    storedAssetPath(assetId, options.assetsDir),
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  ).catch(() => { throw new Error('The saved capture is no longer available.') })
  let bytes: Buffer
  try {
    const stat = await file.stat()
    if (!stat.isFile() || stat.size <= 0) throw new Error('The saved capture is no longer available.')
    if (stat.size > limit) throw new Error(`This capture exceeds the ${limit / 1024 / 1024} MiB attachment limit.`)
    // Read a bounded amount through the same open file. The digest proves that
    // these are the captured bytes even if the file was replaced or edited.
    bytes = Buffer.allocUnsafe(stat.size)
    let offset = 0
    while (offset < bytes.length) {
      const { bytesRead } = await file.read(bytes, offset, bytes.length - offset, offset)
      if (bytesRead === 0) break
      offset += bytesRead
    }
    const extra = await file.read(Buffer.alloc(1), 0, 1, stat.size)
    if (offset !== bytes.length || extra.bytesRead !== 0
      || createHash('sha256').update(bytes).digest('hex') !== assetId.slice(0, 64)) {
      throw new Error('The saved capture has changed.')
    }
  } finally {
    await file.close()
  }
  const hostPath = await storeAttachmentBytes(sessionId, name, mimeType, bytes, options.attachmentsDir, limit)
  return { hostPath, name, mimeType, size: bytes.length }
}
