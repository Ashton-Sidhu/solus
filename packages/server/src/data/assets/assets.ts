import { imageSizeFromFile } from 'image-size/fromFile'
import { isInsideRoot } from '../../paths'
import { attachmentsRoot, uploadFolderName } from './attachment-store'
import { createHash, randomBytes } from 'crypto'
import { createReadStream, existsSync } from 'fs'
import { chmod, copyFile, mkdir, open, realpath, rename, stat, unlink, writeFile } from 'fs/promises'
import { basename, extname, isAbsolute, join, sep } from 'path'
import { Readable } from 'stream'
import { z } from 'zod'
import {
  MAX_ATTACHMENT_UPLOAD_BYTES,
  type AssetCreateUrlRequest,
  type AssetCreateUrlResult,
  type AssetFindUrlRequest,
  type AssetFindUrlResult,
  type AssetUploadRequest,
  type AssetUploadResult,
  type SessionAttachmentUrlRequest,
} from '@solus/contracts/rpc'
import type { IpcContext } from '@solus/contracts/types'
import { isRasterImage, mediaTypeFor } from '@solus/contracts/media-types'
import { dataDir } from '../../platform/paths'
import { ASSET_ID, storedAssetPath } from './asset-paths'
import { parseByteRange } from './byte-range'
import { resolveCheckoutLink } from '../../files/checkout-links'
import { resolveProjectPathBySuffix } from '../../files/path-suffix-match'
import { projectRootForRequest, resolvePreviewPath } from '../../files/file-preview'
import { getAssetSigningSecret, readSignedToken, signToken } from '../../admission/signed-token'

export const ASSET_URL_TTL_MS = 60 * 60 * 1000
/** Bounds the file-system work one `assetFindUrl` request can ask for. */
const MAX_ASSET_FIND_CANDIDATES = 16

const IMAGE_EXTENSION = new Map<string, string>([
  ['image/png', 'png'],
  ['image/jpeg', 'jpg'],
  ['image/gif', 'gif'],
  ['image/webp', 'webp'],
])

const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])

/** The raster image type that a file's first bytes name, or null. */
export function rasterImageMimeOf(bytes: Buffer): string | null {
  if (bytes.subarray(0, 8).equals(PNG_SIGNATURE)) return 'image/png'
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return 'image/jpeg'
  const gif = bytes.subarray(0, 6).toString('ascii')
  if (gif === 'GIF87a' || gif === 'GIF89a') return 'image/gif'
  if (bytes.subarray(0, 4).toString('ascii') === 'RIFF' && bytes.subarray(8, 12).toString('ascii') === 'WEBP') {
    return 'image/webp'
  }
  return null
}

/**
 * The audio types a stored asset may hold, by extension, with the first bytes
 * of each. A tool result's audio is stored only when its bytes are the type it
 * claims, and a stored asset with one of these extensions plays in place.
 */
const AUDIO_TYPES: ReadonlyArray<{ extension: string; mime: string; aliases: string[]; matches: (head: Buffer) => boolean }> = [
  { extension: 'mp3', mime: 'audio/mpeg', aliases: ['audio/mp3'], matches: (head) => head.subarray(0, 3).toString('ascii') === 'ID3' || (head[0] === 0xff && (head[1] & 0xe0) === 0xe0) },
  { extension: 'wav', mime: 'audio/wav', aliases: ['audio/x-wav', 'audio/wave'], matches: (head) => head.subarray(0, 4).toString('ascii') === 'RIFF' && head.subarray(8, 12).toString('ascii') === 'WAVE' },
  { extension: 'ogg', mime: 'audio/ogg', aliases: ['audio/opus'], matches: (head) => head.subarray(0, 4).toString('ascii') === 'OggS' },
  { extension: 'flac', mime: 'audio/flac', aliases: ['audio/x-flac'], matches: (head) => head.subarray(0, 4).toString('ascii') === 'fLaC' },
  { extension: 'm4a', mime: 'audio/mp4', aliases: ['audio/x-m4a', 'audio/m4a', 'audio/aac-mp4'], matches: (head) => head.subarray(4, 8).toString('ascii') === 'ftyp' },
  { extension: 'aac', mime: 'audio/aac', aliases: ['audio/x-aac'], matches: (head) => head[0] === 0xff && (head[1] & 0xf6) === 0xf0 },
  { extension: 'weba', mime: 'audio/webm', aliases: [], matches: (head) => head.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3])) },
]

/** The extension to store audio of a declared type under, or null when its type is not one Solus plays or its bytes are not that type. */
export function audioAssetExtension(mime: string, bytes: Buffer): string | null {
  const type = mime.toLowerCase().split(';', 1)[0].trim()
  const audio = AUDIO_TYPES.find((candidate) => candidate.mime === type || candidate.aliases.includes(type))
  return audio?.matches(bytes) ? audio.extension : null
}

/** The audio type of a stored asset, by its extension, or null. */
export function audioAssetMime(assetId: string): string | null {
  const extension = extname(assetId).slice(1)
  return AUDIO_TYPES.find((candidate) => candidate.extension === extension)?.mime ?? null
}

/** The raster image type of a host file whose name has no media extension.
 *  An agent often saves a download without one (`/tmp/shots/pr_4`). */
async function sniffRasterImageMime(path: string): Promise<string | null> {
  const handle = await open(path, 'r')
  try {
    const head = Buffer.alloc(12)
    const { bytesRead } = await handle.read(head, 0, head.length, 0)
    return rasterImageMimeOf(head.subarray(0, bytesRead))
  } finally {
    await handle.close()
  }
}

interface AssetTokenPayload {
  path: string
  expiresAt: number
  downloadName?: string
  /** An upload URL names exactly the file that was signed. */
  uploadFile?: { dev: number; ino: number }
  /** The type determined when the URL was signed. */
  mime?: string
}

const assetTokenPayloadSchema = z
  .object({
    path: z.string(),
    expiresAt: z.number().int(),
    downloadName: z.string().optional(),
    uploadFile: z.object({ dev: z.number(), ino: z.number() }).optional(),
    mime: z.enum(['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'application/octet-stream', 'text/html']).optional(),
  })
  .strict()

export function verifyAssetToken(token: string, secret: Buffer, now = Date.now()): AssetTokenPayload | null {
  const payload = readSignedToken(token, secret, assetTokenPayloadSchema)
  if (!payload) return null
  if (!isAbsolute(payload.path) || payload.expiresAt <= now) return null
  if (!ASSET_ID.test(basename(payload.path)) && !mediaTypeFor(payload.path) && !payload.mime) return null
  return payload
}

interface SignOptions { secret?: Buffer; now?: number; ttlMs?: number }

/** Sign one file the caller resolved and checked: the one signer of an asset URL for a host file. */
function signAssetUrl(payload: Omit<AssetTokenPayload, 'expiresAt'>, options: SignOptions): AssetCreateUrlResult {
  const expiresAt = (options.now ?? Date.now()) + (options.ttlMs ?? ASSET_URL_TTL_MS)
  const token = signToken({ ...payload, expiresAt } satisfies AssetTokenPayload, options.secret ?? getAssetSigningSecret())
  return { relativeUrl: `/api/assets/${token}`, expiresAt }
}

function decodeUploadedAsset(request: AssetUploadRequest): Buffer {
  if (!/^[a-z0-9][a-z0-9!#$&^_.+/-]{0,126}$/i.test(request.mime)) {
    throw new Error('The attachment MIME type is invalid.')
  }
  const match = request.dataUrl.match(/^data:([^;,]+);base64,([a-zA-Z0-9+/]*={0,2})$/)
  if (!match || match[1].toLowerCase() !== request.mime.toLowerCase()) {
    throw new Error('The attachment data is invalid.')
  }
  const encoded = match[2]
  if (encoded.length > Math.ceil(MAX_ATTACHMENT_UPLOAD_BYTES / 3) * 4) {
    throw new Error('Attachments can be up to 10 MB.')
  }
  const bytes = Buffer.from(encoded, 'base64')
  if (bytes.length > MAX_ATTACHMENT_UPLOAD_BYTES) throw new Error('Attachments can be up to 10 MB.')

  if (IMAGE_EXTENSION.has(request.mime)) {
    const valid =
      rasterImageMimeOf(bytes) === request.mime &&
      (request.mime !== 'image/jpeg' || (bytes[bytes.length - 2] === 0xff && bytes[bytes.length - 1] === 0xd9))
    if (!valid) throw new Error('The image does not match its file type.')
  }
  return bytes
}

function assetExtension(request: AssetUploadRequest): string {
  const imageExtension = IMAGE_EXTENSION.get(request.mime)
  if (imageExtension) return imageExtension
  const candidate = extname(basename(request.name)).slice(1).toLowerCase()
  if (!/^[a-z0-9][a-z0-9+_-]{0,15}$/.test(candidate)) return 'bin'
  if (isRasterImage(`asset.${candidate}`)) return 'bin'
  return candidate
}

/** Store one immutable attachment by its bytes. Repeated uploads share one file. */
export async function writeAssetUpload(
  request: AssetUploadRequest,
  options: { assetsDir?: string } = {},
): Promise<AssetUploadResult> {
  const stored = await writeAssetBytes(decodeUploadedAsset(request), assetExtension(request), options)
  return { ...stored, mime: request.mime }
}

/**
 * Store bytes the host produced itself (a browser recording) under their
 * content address. The caller vouches for the bytes, so the extension decides
 * how the asset is served: `mp4` plays inline, an unknown one downloads.
 */
export async function writeAssetBytes(
  bytes: Buffer,
  extension: string,
  options: { assetsDir?: string } = {},
): Promise<AssetUploadResult> {
  const id = `${createHash('sha256').update(bytes).digest('hex')}.${extension}`
  if (!ASSET_ID.test(id)) throw new Error('The asset extension is invalid.')
  const root = options.assetsDir ?? join(dataDir(), 'assets')
  const target = join(root, id)
  await mkdir(root, { recursive: true })
  if (!existsSync(target)) {
    const temporary = join(root, `.${id}.${randomBytes(6).toString('hex')}.tmp`)
    try {
      await writeFile(temporary, bytes, { flag: 'wx', mode: 0o600 })
      try {
        await rename(temporary, target)
      } catch (error) {
        // Another upload of the same bytes may win between existsSync and
        // rename. Its content is identical by construction.
        if (!existsSync(target)) throw error
      }
    } finally {
      await unlink(temporary).catch(() => {})
    }
  }
  const mime = mediaTypeFor(id)?.mime ?? 'application/octet-stream'
  return { id, uri: `asset://${id}`, mime, size: bytes.length }
}

/**
 * Store a host file (an app build) under its content address without reading
 * it into memory. The copy is hashed, not the source, so a file that changes
 * during the copy cannot be stored under the wrong digest.
 */
export async function writeAssetFile(
  sourcePath: string,
  extension: string,
  options: { assetsDir?: string } = {},
): Promise<AssetUploadResult> {
  const root = options.assetsDir ?? join(dataDir(), 'assets')
  await mkdir(root, { recursive: true })
  const temporary = join(root, `.import.${randomBytes(6).toString('hex')}.tmp`)
  try {
    await copyFile(sourcePath, temporary)
    await chmod(temporary, 0o600)
    const hash = createHash('sha256')
    for await (const chunk of createReadStream(temporary)) hash.update(chunk as Buffer)
    const id = `${hash.digest('hex')}.${extension}`
    if (!ASSET_ID.test(id)) throw new Error('The asset extension is invalid.')
    const target = join(root, id)
    if (!existsSync(target)) await rename(temporary, target)
    const size = (await stat(target)).size
    return { id, uri: `asset://${id}`, mime: mediaTypeFor(id)?.mime ?? 'application/octet-stream', size }
  } finally {
    await unlink(temporary).catch(() => {})
  }
}

async function imageFrame(target: string, mime: string | undefined) {
  if (!mime?.startsWith('image/')) return {}
  const dimensions = await imageSizeFromFile(target).catch(() => undefined)
  if (!dimensions?.width || !dimensions.height) return {}
  const { width, height, orientation } = dimensions
  return { imageDimensions: (orientation ?? 0) >= 5 ? { width: height, height: width } : { width, height } }
}

/**
 * Sign a short-lived URL for host media, a stored asset, or a file uploaded to this conversation.
 * A path may name any media file the host can read: every caller already reads
 * host files over `readProjectFile`, and a guest cannot call this at all. Only a
 * relative media path needs a project directory. A document upload must belong to the request's session.
 */
export async function createAssetUrl(
  ctx: IpcContext | undefined,
  request: AssetCreateUrlRequest,
  options: { secret?: Buffer; now?: number; ttlMs?: number; assetsDir?: string } = {},
): Promise<AssetCreateUrlResult> {
  const requestedPath = request.path
  const assetId = request.assetId
  if (!!requestedPath === !!assetId) throw new Error('Choose one asset source.')

  let target: string
  if (assetId) {
    target = await realpath(storedAssetPath(assetId, options.assetsDir))
  } else {
    const root = ctx ? projectRootForRequest(ctx) : null
    if (!isAbsolute(requestedPath!) && !requestedPath!.startsWith('~') && !root) {
      throw new Error('The session has no project directory.')
    }
    target = await realpath(resolvePreviewPath(requestedPath!, root ?? undefined))
  }
  const targetStat = await stat(target)
  if (!targetStat.isFile()) throw new Error('Only files can be served as assets.')
  const mediaType = mediaTypeFor(target)
  let hostMime: string | undefined
  if (!assetId && !mediaType) {
    hostMime = (await sniffRasterImageMime(target)) ?? undefined
    if (!hostMime) {
      const sessionId = ctx?.session.sessionId || ctx?.session.draftId
      const root = sessionId ? await realpath(attachmentsRoot()).catch(() => null) : null
      if (!sessionId || !root || !target.startsWith(join(root, uploadFolderName(sessionId)) + sep)) {
        throw new Error('This asset type is not allowed.')
      }
      hostMime = 'application/octet-stream'
    }
  }

  return {
    ...signAssetUrl({
      path: target,
      downloadName: assetId || mediaType?.kind === 'video' ? request.name : undefined,
      mime: hostMime,
      ...(hostMime === 'application/octet-stream' && { uploadFile: { dev: targetStat.dev, ino: targetStat.ino } }),
    }, options),
    ...await imageFrame(target, hostMime ?? mediaType?.mime),
  }
}

/** A path that names no file uploaded to the session: an access refusal, not a failure. */
export class NotAttachedError extends Error {
  constructor() {
    super('This file is not attached to this session.')
    this.name = 'NotAttachedError'
  }
}

/** The real file a path names, when it is a file in the session's upload folder. */
async function sessionUploadOf(sessionId: string, path: string, attachmentsDir: string) {
  const notAttached = new NotAttachedError()
  if (!sessionId || !isAbsolute(path)) throw notAttached
  const folder = await realpath(join(attachmentsDir, uploadFolderName(sessionId))).catch(() => null)
  const target = folder ? await realpath(path).catch(() => null) : null
  if (!folder || !target || target === folder || !isInsideRoot(folder, target)) throw notAttached
  const file = await stat(target)
  if (!file.isFile()) throw notAttached
  return { target, file }
}

/**
 * Sign a URL for one file uploaded to a session: an image, a video, or a file a
 * message attached. Its transcript names the file, so anyone who may read the
 * transcript, a guest of a link included, may open it. Only a file whose real
 * path is inside that session's upload folder is signed, so neither `..` nor a
 * symbolic link reaches another file. The URL is bound to the file signed.
 */
export async function createSessionAttachmentUrl(
  sessionId: string,
  request: SessionAttachmentUrlRequest,
  options: SignOptions & { attachmentsDir?: string } = {},
): Promise<AssetCreateUrlResult> {
  const { target, file } = await sessionUploadOf(sessionId, request.path, options.attachmentsDir ?? attachmentsRoot())
  const mediaType = request.download ? null : mediaTypeFor(target)
  const sniffed = request.download || mediaType ? null : await sniffRasterImageMime(target)
  const mime = mediaType ? undefined : sniffed ?? 'application/octet-stream'
  return {
    ...signAssetUrl({
      path: target,
      mime,
      downloadName: mime === 'application/octet-stream' || mediaType?.kind === 'video' ? request.name ?? basename(target) : undefined,
      uploadFile: { dev: file.dev, ino: file.ino },
    }, options),
    ...await imageFrame(target, sniffed ?? mediaType?.mime),
  }
}

/** Mint a URL that shows a stored page the host wrote itself (an artifact
 *  version, `data/works/artifact-page.ts`). Only this signer marks a token as a page. */
export function createPageAssetUrl(
  assetId: string,
  options: { secret?: Buffer; now?: number; assetsDir?: string } = {},
): AssetCreateUrlResult {
  const expiresAt = (options.now ?? Date.now()) + ASSET_URL_TTL_MS
  const payload: AssetTokenPayload = { path: storedAssetPath(assetId, options.assetsDir), expiresAt, mime: 'text/html' }
  return { relativeUrl: `/api/assets/${signToken(payload, options.secret ?? getAssetSigningSecret())}`, expiresAt }
}

/** A page runs its own script. The `sandbox` policy gives it an opaque origin,
 *  so it cannot read this host's storage or send its cookies; the policy in the
 *  page's own document limits what it loads. */
const PAGE_SECURITY_POLICY = 'sandbox allow-scripts allow-popups allow-popups-to-escape-sandbox'

/** A guest reaches only the shared checkout, as `readFilePreview` bounds it.
 *  Every other caller already reads any host file over `readProjectFile`, so
 *  a download is no wider than a preview: a file an agent saved to Downloads
 *  saves as readily as one in the checkout. */
async function mayDownloadFile(
  target: string, path: string, root: string | null, checkout: string | null, scope: string | null,
): Promise<boolean> {
  if (scope === null) return true
  if (!root || !scope || !isInsideRoot(root, target) || !isInsideRoot(scope, target)) return false
  const linkRoot = checkout && isInsideRoot(checkout, path) ? checkout : root
  if (!isInsideRoot(linkRoot, path)) return true
  const link = await resolveCheckoutLink(linkRoot, path, scope).catch(() => null)
  return link?.target === target
}

/** Mint an attachment URL for a host file the caller may read. Use the
 * canonical path and bind the token to its inode, as with uploaded attachments. */
export async function createFileDownloadUrl(
  ctx: IpcContext | undefined,
  request: Pick<AssetCreateUrlRequest, 'path' | 'name' | 'cwd'>,
  options: { scope: string | null; secret?: Buffer; now?: number },
): Promise<AssetCreateUrlResult> {
  const requestedPath = request.path
  if (!requestedPath || !ctx) throw new Error('The download needs a session file path.')
  const checkout = projectRootForRequest(ctx, request.cwd)
  if (!checkout && !isAbsolute(requestedPath) && !requestedPath.startsWith('~')) {
    throw new Error('The session has no project directory.')
  }
  const root = checkout ? await realpath(checkout).catch(() => null) : null
  const path = resolvePreviewPath(requestedPath, checkout ?? undefined)
  const target = await realpath(path).catch(async (error) => {
    const match = root && checkout && isInsideRoot(checkout, path)
      ? await resolveProjectPathBySuffix(root, requestedPath) : null
    if (!match) throw error
    return realpath(match)
  })
  const scope = options.scope ? await realpath(options.scope).catch(() => '') : options.scope
  if (!await mayDownloadFile(target, path, root, checkout, scope)) {
    throw new Error('This file is outside the shared checkout.')
  }
  const file = await stat(target)
  if (!file.isFile()) throw new Error('Only files can be downloaded.')
  return signAssetUrl({
    path: target, mime: 'application/octet-stream',
    downloadName: request.name ?? basename(path), uploadFile: { dev: file.dev, ino: file.ino },
  }, options)
}

/** Serve the first candidate that `createAssetUrl` accepts, in one round trip.
 *  A client probing conventional locations (a project favicon) would otherwise
 *  pay one host request per miss. */
export async function findAssetUrl(
  ctx: IpcContext | undefined,
  request: AssetFindUrlRequest,
  options: Parameters<typeof createAssetUrl>[2] = {},
): Promise<AssetFindUrlResult | null> {
  for (const path of request.paths.slice(0, MAX_ASSET_FIND_CANDIDATES)) {
    try {
      return { ...(await createAssetUrl(ctx, { path }, options)), path }
    } catch {}
  }
  return null
}

/** Verify an asset capability and stream its file without session cookies. */
export async function serveAssetToken(
  token: string,
  request: { method: string; range?: string },
  options: { secret?: Buffer; now?: number } = {},
): Promise<Response> {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return new Response('Method not allowed', { status: 405, headers: { Allow: 'GET, HEAD' } })
  }
  const payload = verifyAssetToken(token, options.secret ?? getAssetSigningSecret(), options.now)
  if (!payload) return new Response('Invalid or expired asset URL', { status: 403 })

  let fileStat
  try {
    fileStat = await stat(payload.path)
  } catch {
    return new Response('Not found', { status: 404 })
  }
  if (!fileStat.isFile()) return new Response('Not found', { status: 404 })
  const isStoredAsset = ASSET_ID.test(basename(payload.path))
  const isPage = payload.mime === 'text/html'
  if (isPage && !isStoredAsset) return new Response('Unsupported type', { status: 415 })
  const mediaType = mediaTypeFor(payload.path)
  const audioMime = isStoredAsset ? audioAssetMime(basename(payload.path)) : null
  const knownMime = payload.mime ?? mediaType?.mime ?? audioMime ?? undefined
  const mime = knownMime ?? 'application/octet-stream'
  if (!isStoredAsset && !knownMime) return new Response('Unsupported type', { status: 415 })
  // A stored video or audio plays in place like a stored image shows. Every
  // other stored asset downloads, because its bytes were never checked against its type.
  const isInline = isStoredAsset && (isPage || isRasterImage(payload.path) || mediaType?.kind === 'video' || audioMime !== null)

  const range = parseByteRange(request.range, fileStat.size)
  if (request.range && !range) {
    return new Response(null, {
      status: 416,
      headers: { 'Accept-Ranges': 'bytes', 'Content-Range': `bytes */${fileStat.size}` },
    })
  }
  const start = range?.start ?? 0
  const end = range?.end ?? fileStat.size - 1
  const headers = {
    'Content-Type': mime,
    'Content-Length': String(range ? end - start + 1 : fileStat.size),
    'Accept-Ranges': 'bytes',
    // `media-src 'self'`: a video opened on its own is a media document that
    // loads this same URL.
    'Content-Security-Policy': isPage ? PAGE_SECURITY_POLICY : "default-src 'none'; img-src data: *; media-src 'self' *; style-src 'unsafe-inline'",
    'X-Content-Type-Options': 'nosniff',
  }
  const disposition = (isStoredAsset && !isInline) || mime === 'application/octet-stream'
    ? 'attachment'
    : mediaType?.kind === 'video' ? 'inline' : null
  if (disposition) {
    // The native video menu downloads this same URL. Without a filename in
    // the header, Chromium uses the signed URL token as the filename.
    const defaultName = isStoredAsset && disposition === 'inline' ? `video${extname(payload.path)}` : basename(payload.path)
    const name = payload.downloadName || defaultName
    const filename = disposition === 'inline' && mediaTypeFor(name)?.kind !== 'video'
      ? name + extname(payload.path) : name
    const safeName = filename.replace(/["/\\\r\n]/g, '_')
    const asciiName = safeName.replace(/[^ -~]/g, '_')
    Object.assign(headers, {
      'Content-Disposition': `${disposition}; filename="${asciiName}"; filename*=UTF-8''${encodeURIComponent(safeName.toWellFormed())}`,
    })
  }
  if (range) Object.assign(headers, { 'Content-Range': `bytes ${start}-${end}/${fileStat.size}` })
  if (request.method === 'HEAD') return new Response(null, { status: range ? 206 : 200, headers })
  const streamRange = range ? { start, end } : undefined
  let stream
  if (payload.uploadFile) {
    const file = await open(payload.path, 'r').catch(() => null)
    if (!file) return new Response('Not found', { status: 404 })
    const current = await file.stat().catch(() => null)
    if (current?.dev !== payload.uploadFile.dev || current.ino !== payload.uploadFile.ino) {
      await file.close()
      return new Response('Attachment no longer available', { status: 404 })
    }
    stream = file.createReadStream(streamRange)
  } else {
    stream = createReadStream(payload.path, streamRange)
  }
  return new Response(Readable.toWeb(stream), {
    status: range ? 206 : 200,
    headers,
  })
}
