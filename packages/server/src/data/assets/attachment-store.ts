import { createHash, randomBytes } from 'crypto'
import { chmod, copyFile, mkdir, open, rm, stat, unlink } from 'fs/promises'
import { basename, join } from 'path'
import { z } from 'zod'
import type { AttachmentUploadRequest } from '@solus/contracts/rpc'
import { MAX_ATTACHMENT_UPLOAD_BYTES } from '@solus/contracts/rpc'
import { VIDEO_FILE_EXTENSIONS, heicJpegName, isHeicFile, videoMimeType } from '@solus/contracts/media-types'
import { dataDir } from '../../platform/paths'
import { memberUsers } from '../../host/member-users'
import { heicToJpeg } from '../../platform/heic-to-jpeg'

/**
 * The host's attachment store: files a client or another host uploaded for a
 * conversation, one folder per conversation. A prompt's image refs name files
 * here, and a run reads an image only from here (`resolvePromptImages`).
 */

export function attachmentsRoot(): string {
  return sharedFilesRoot() ?? join(dataDir(), 'attachments')
}

/**
 * Where each member is their own Linux user, the files the server hands to an
 * agent by path (docs/plans/member-isolation.md §5): `<shared>/files`, which the
 * host object made `solus:solus-proj` 2710. A member opens a path they were given
 * but cannot list the folder. Null on every other host.
 */
function sharedFilesRoot(): string | null {
  const shared = memberUsers()?.layout()?.shared
  return shared ? join(shared, 'files') : null
}

/**
 * A folder in it: its name or a path is the member's key, so they may enter, not
 * list. Setgid, so the files in it keep the `solus-proj` group that lets members
 * read them: a mode without it would give them the server's own group.
 */
const SHARED_FOLDER_MODE = 0o2710

/** An uploaded file: the server's own, or, where it is handed to members, readable by their group. */
export function attachmentFileMode(): number {
  return sharedFilesRoot() ? 0o640 : 0o600
}

/**
 * A file the server keeps (a large screenshot), as a path an agent can open:
 * where each member is their own user, a copy in a new random folder of the
 * shared files; elsewhere the file itself.
 */
export async function agentReadablePath(path: string): Promise<string> {
  const root = sharedFilesRoot()
  if (!root) return path
  const folder = join(root, randomBytes(12).toString('hex'))
  await mkdir(folder, { mode: SHARED_FOLDER_MODE })
  await chmod(folder, SHARED_FOLDER_MODE)
  const copy = join(folder, basename(path))
  await copyFile(path, copy)
  await chmod(copy, 0o640)
  return copy
}

/** An image ref as it crosses a process or a host. */
export const promptImageRefSchema = z.object({ mimeType: z.string(), hostPath: z.string(), name: z.string().optional() })

export function uploadFolderName(bucketId: string): string {
  const label = bucketId.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 48) || 'session'
  const digest = createHash('sha256').update(bucketId).digest('hex').slice(0, 12)
  return `${label}-${digest}`
}

/** Remove the folder of one conversation's uploads, when the conversation is gone. */
export async function removeAttachmentFolder(bucketId: string, attachmentsDir = attachmentsRoot()): Promise<void> {
  await rm(join(attachmentsDir, uploadFolderName(bucketId)), { recursive: true, force: true })
}

function safeFileName(name: string): string {
  const leaf = basename(name.replaceAll('\\', '/'))
  return leaf.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 96) || 'attachment'
}

/** The first bytes of each image type a guest may upload. */
const IMAGE_SIGNATURES: ReadonlyArray<{ mime: string; matches: (head: Uint8Array) => boolean }> = [
  { mime: 'image/png', matches: (head) => [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((byte, index) => head[index] === byte) },
  { mime: 'image/jpeg', matches: (head) => head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff },
  { mime: 'image/gif', matches: (head) => head[0] === 0x47 && head[1] === 0x49 && head[2] === 0x46 && head[3] === 0x38 },
  { mime: 'image/webp', matches: (head) => String.fromCharCode(...head.slice(0, 4)) === 'RIFF' && String.fromCharCode(...head.slice(8, 12)) === 'WEBP' },
]

/**
 * What a link guest may upload (docs/plans/custom-roles.md §8): an image only
 * when its first bytes are the type it claims, and never an image type that can
 * carry script, such as SVG. Any other file is stored as bytes; nothing on the
 * host runs it, and assets are served with `nosniff` and a closed CSP.
 */
export function assertGuestAttachment(mime: string, head: Uint8Array): void {
  const signature = guestImageSignature(mime)
  if (signature && !signature.matches(head)) throw new Error('This file is not the image type it claims to be.')
}

/** The type check alone, before the bytes arrive: a guest's image must be one of the types it may send. */
export function guestImageSignature(mime: string): (typeof IMAGE_SIGNATURES)[number] | null {
  const type = mime.toLowerCase()
  if (!type.startsWith('image/')) return null
  const signature = IMAGE_SIGNATURES.find((candidate) => candidate.mime === type)
  if (!signature) throw new Error('A guest can attach PNG, JPEG, GIF, or WebP images.')
  return signature
}

export function assertAttachmentMime(mime: string): void {
  if (!/^[a-z0-9][a-z0-9!#$&^_.+/-]{0,126}$/i.test(mime)) {
    throw new Error('Invalid attachment MIME type.')
  }
}

function decodeAttachmentDataUrl(request: AttachmentUploadRequest): Buffer {
  assertAttachmentMime(request.mime)
  const match = request.dataUrl.match(/^data:([^;,]+);base64,([a-zA-Z0-9+/]*={0,2})$/)
  if (!match || match[1].toLowerCase() !== request.mime.toLowerCase()) {
    throw new Error('Invalid attachment data URL.')
  }
  const base64 = match[2]
  const maxBase64Length = Math.ceil(MAX_ATTACHMENT_UPLOAD_BYTES / 3) * 4
  if (base64.length > maxBase64Length) throw new Error('Attachment exceeds the 10 MB limit.')
  const buffer = Buffer.from(base64, 'base64')
  if (buffer.length > MAX_ATTACHMENT_UPLOAD_BYTES) throw new Error('Attachment exceeds the 10 MB limit.')
  return buffer
}

export async function attachmentUploadPath(
  bucketId: string,
  name: string,
  mime: string,
  attachmentsDir = attachmentsRoot(),
): Promise<string> {
  const bucketDir = join(attachmentsDir, uploadFolderName(bucketId))
  await mkdir(bucketDir, { recursive: true })
  // Its name follows from the conversation; each file in it has a random prefix that only its path tells.
  if (sharedFilesRoot()) await chmod(bucketDir, SHARED_FOLDER_MODE)

  let leaf = safeFileName(name)
  const video = videoMimeType({ name, mimeType: mime })
  if (video && videoMimeType({ name: leaf }) !== video) {
    const extension = VIDEO_FILE_EXTENSIONS.find((extension) => videoMimeType({ name: `file.${extension}` }) === video)
    if (extension) leaf += `.${extension}`
  }
  return join(bucketDir, `${randomBytes(12).toString('hex')}-${leaf}`)
}

/**
 * A path for one upload that keeps the person's file name: a browser page
 * shows the name of the file it was given, so the random part is a folder.
 */
export async function namedUploadPath(bucketId: string, name: string, attachmentsDir = attachmentsRoot()): Promise<string> {
  const folder = join(attachmentsDir, uploadFolderName(bucketId), randomBytes(12).toString('hex'))
  await mkdir(folder, { recursive: true })
  return join(folder, safeFileName(name))
}

/**
 * Decode and persist one attachment in a conversation's upload folder. A HEIC
 * photo is stored as a JPEG when this host can convert it, so the path answered
 * names a file every client can show; otherwise the original is kept.
 */
export async function storeAttachment(
  bucketId: string,
  request: AttachmentUploadRequest,
  attachmentsDir?: string,
): Promise<string> {
  const stored = await storeAttachmentBytes(bucketId, request.name, request.mime, decodeAttachmentDataUrl(request), attachmentsDir)
  if (!isHeicFile({ name: request.name, mimeType: request.mime })) return stored
  return (await replaceWithJpeg(stored, bucketId, request.name, attachmentsDir)) ?? stored
}

async function replaceWithJpeg(heicPath: string, bucketId: string, name: string, attachmentsDir?: string): Promise<string | null> {
  const jpegPath = await attachmentUploadPath(bucketId, heicJpegName(name), 'image/jpeg', attachmentsDir)
  if (!(await heicToJpeg(heicPath, jpegPath))) return null
  if ((await stat(jpegPath)).size > MAX_ATTACHMENT_UPLOAD_BYTES) {
    await unlink(jpegPath).catch(() => {})
    return null
  }
  await chmod(jpegPath, attachmentFileMode())
  await unlink(heicPath).catch(() => {})
  return jpegPath
}

/** Persist bytes the host already holds (an MCP resource it read) as one attachment of a conversation. */
export async function storeAttachmentBytes(
  bucketId: string,
  name: string,
  mime: string,
  buffer: Buffer,
  attachmentsDir?: string,
  limit = MAX_ATTACHMENT_UPLOAD_BYTES,
): Promise<string> {
  if (buffer.length > limit) throw new Error(`Attachment exceeds the ${limit / 1024 / 1024} MB limit.`)
  const filePath = await attachmentUploadPath(bucketId, name, mime, attachmentsDir)
  let handle: Awaited<ReturnType<typeof open>> | undefined
  try {
    handle = await open(filePath, 'wx', attachmentFileMode())
    await handle.writeFile(buffer)
    await handle.close()
    return filePath
  } catch (error) {
    await handle?.close().catch(() => {})
    await unlink(filePath).catch(() => {})
    throw error
  }
}
