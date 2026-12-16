import { createHash, randomBytes } from 'crypto'
import { chmod, copyFile, mkdir, open, rm, stat, unlink } from 'fs/promises'
import { basename, join } from 'path'
import { z } from 'zod'
import type { AttachmentUploadRequest } from '@solus/contracts/rpc'
import { MAX_ATTACHMENT_UPLOAD_BYTES } from '@solus/contracts/rpc'
import { VIDEO_FILE_EXTENSIONS, heicJpegName, isHeicFile, videoMimeType } from '@solus/contracts/media-types'
import { dataDir } from '../../platform/paths'
import { memberUsers } from '../../host/member-users'
import { AUDIO_SUFFIX } from './audio'
import { heicToJpeg } from '../../platform/heic-to-jpeg'


export function attachmentsRoot(): string {
  return sharedFilesRoot() ?? join(dataDir(), 'attachments')
}

function sharedFilesRoot(): string | null {
  const shared = memberUsers()?.layout()?.shared
  return shared ? join(shared, 'files') : null
}

const SHARED_FOLDER_MODE = 0o2710

export function attachmentFileMode(): number {
  return sharedFilesRoot() ? 0o640 : 0o600
}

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

export const promptImageRefSchema = z.object({ mimeType: z.string(), hostPath: z.string(), name: z.string().optional(), width: z.number().int().positive().optional(), height: z.number().int().positive().optional() })
export const promptFileRefSchema = z.object({ mimeType: z.string(), hostPath: z.string(), name: z.string() })

export function uploadFolderName(bucketId: string): string {
  const label = bucketId.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 48) || 'session'
  const digest = createHash('sha256').update(bucketId).digest('hex').slice(0, 12)
  return `${label}-${digest}`
}

export function sessionIdOfUploadFolder(folder: string): string {
  return folder.replace(/-[0-9a-f]{12}$/, '')
}

export async function removeAttachmentFolder(bucketId: string, attachmentsDir = attachmentsRoot()): Promise<void> {
  await rm(join(attachmentsDir, uploadFolderName(bucketId)), { recursive: true, force: true })
}

function safeFileName(name: string): string {
  const leaf = basename(name.replaceAll('\\', '/'))
  const safe = leaf.replace(/[^a-zA-Z0-9._-]/g, '_') || 'attachment'
  const suffix = safe.match(AUDIO_SUFFIX)?.[0] ?? ''
  return safe.length > 96 ? safe.slice(0, 96 - suffix.length) + suffix : safe
}

const IMAGE_SIGNATURES: ReadonlyArray<{ mime: string; matches: (head: Uint8Array) => boolean }> = [
  { mime: 'image/png', matches: (head) => [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((byte, index) => head[index] === byte) },
  { mime: 'image/jpeg', matches: (head) => head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff },
  { mime: 'image/gif', matches: (head) => head[0] === 0x47 && head[1] === 0x49 && head[2] === 0x46 && head[3] === 0x38 },
  { mime: 'image/webp', matches: (head) => String.fromCharCode(...head.slice(0, 4)) === 'RIFF' && String.fromCharCode(...head.slice(8, 12)) === 'WEBP' },
]

export function assertGuestAttachment(mime: string, head: Uint8Array): void {
  const signature = guestImageSignature(mime)
  if (signature && !signature.matches(head)) throw new Error('This file is not the image type it claims to be.')
}

export function guestImageSignature(mime: string): (typeof IMAGE_SIGNATURES)[number] | null {
  const type = mime.toLowerCase()
  if (!type.startsWith('image/')) return null
  const signatureMime = type === 'image/apng' ? 'image/png' : type
  const signature = IMAGE_SIGNATURES.find((candidate) => candidate.mime === signatureMime)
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
  if (sharedFilesRoot()) await chmod(bucketDir, SHARED_FOLDER_MODE)

  let leaf = safeFileName(name)
  const video = videoMimeType({ name, mimeType: mime })
  if (video && videoMimeType({ name: leaf }) !== video) {
    const extension = VIDEO_FILE_EXTENSIONS.find((extension) => videoMimeType({ name: `file.${extension}` }) === video)
    if (extension) leaf += `.${extension}`
  }
  if (!video && /\.apng$/i.test(name) && !/\.apng$/i.test(leaf)) leaf = leaf.slice(0, 91) + '.apng'
  return join(bucketDir, `${randomBytes(12).toString('hex')}-${leaf}`)
}

export async function namedUploadPath(bucketId: string, name: string, attachmentsDir = attachmentsRoot()): Promise<string> {
  const folder = join(attachmentsDir, uploadFolderName(bucketId), randomBytes(12).toString('hex'))
  await mkdir(folder, { recursive: true })
  return join(folder, safeFileName(name))
}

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
