import { existsSync } from 'fs'
import { link, open, readdir, stat, unlink } from 'fs/promises'
import { basename, dirname, isAbsolute, join } from 'path'
import { z } from 'zod'
import type { AttachmentUploadRequest, AttachmentUploadTokenRequest, AttachmentUploadTokenResult } from '@solus/contracts/rpc'
import type { IpcContext } from '@solus/contracts/types'
import { MAX_DIRECT_FILE_UPLOAD_BYTES, attachmentKind, attachmentSizeLimit } from '@solus/contracts/media-types'
import { assertAttachmentMime, assertGuestAttachment, attachmentFileMode, attachmentsRoot, guestImageSignature, attachmentUploadPath, namedUploadPath, storeAttachment } from '../../data/assets/attachment-store'
import { uploadDiskSpace, type UploadDiskSpace, type UploadSpaceClaim } from '../../data/assets/upload-disk-space'
import type { HandlerCtx, SolusServer } from '../server'
import { getAssetSigningSecret, readSignedToken, signToken } from '../../admission/signed-token'

export interface AttachmentHandlerDeps {
  attachmentsDir?: string
  diskSpace?: UploadDiskSpace
}

const NO_DISK_SPACE = 'The host does not have enough free disk space for this file.'

export function acceptsDirectFileUploads(ctx: Pick<HandlerCtx, 'principal' | 'isDirectConnection'>): boolean {
  return ctx.isDirectConnection === true && ctx.principal.kind !== 'guest'
}

export function uploadBucketId(ctx: IpcContext | undefined): string | undefined {
  return ctx?.session?.sessionId || ctx?.session?.draftId || undefined
}

function requireBucket(ctx: IpcContext): string {
  const bucketId = uploadBucketId(ctx)
  if (!bucketId) throw new Error('A conversation is required to upload an attachment.')
  return bucketId
}

export async function writeAttachmentUpload(
  ctx: IpcContext,
  request: AttachmentUploadRequest,
  deps: AttachmentHandlerDeps = {},
): Promise<string> {
  return storeAttachment(requireBucket(ctx), request, deps.attachmentsDir)
}

export const ATTACHMENT_UPLOAD_TOKEN_TTL_MS = 10 * 60 * 1000

interface AttachmentUploadTokenPayload {
  kind: 'upload'
  path: string
  size: number
  mime: string
  expiresAt: number
  fromGuest?: true
  pending?: true
  requiresDirect?: true
}

const attachmentUploadTokenPayloadSchema = z
  .object({
    kind: z.literal('upload'),
    path: z.string(),
    size: z.number().int().positive(),
    mime: z.string(),
    expiresAt: z.number().int(),
    fromGuest: z.literal(true).optional(),
    pending: z.literal(true).optional(),
    requiresDirect: z.literal(true).optional(),
  })
  .strict()

export async function createAttachmentUploadToken(
  ctx: IpcContext,
  request: AttachmentUploadTokenRequest,
  deps: AttachmentHandlerDeps & { secret?: Buffer; now?: number; fromGuest?: boolean; acceptsDirectFiles?: boolean } = {},
): Promise<AttachmentUploadTokenResult> {
  return createUploadToken(requireBucket(ctx), request, deps)
}

function uploadRequiresDirect(request: AttachmentUploadTokenRequest, acceptsDirectFiles: boolean): boolean {
  const kind = attachmentKind({ name: request.name, mimeType: request.mime })
  const usualLimit = attachmentSizeLimit(kind)
  if (request.size <= usualLimit) return false
  if (!acceptsDirectFiles || request.pending === true || kind.type !== 'file') {
    throw new Error(`${kind.isVideo ? 'Videos' : 'Attachments'} can be up to ${usualLimit / 1024 / 1024} MB.`)
  }
  if (request.size > MAX_DIRECT_FILE_UPLOAD_BYTES) throw new Error('Files can be up to 2 GB.')
  return true
}

export async function createUploadToken(
  bucketId: string,
  request: AttachmentUploadTokenRequest,
  deps: AttachmentHandlerDeps & { secret?: Buffer; now?: number; fromGuest?: boolean; acceptsDirectFiles?: boolean; keepName?: boolean } = {},
): Promise<AttachmentUploadTokenResult> {
  assertAttachmentMime(request.mime)
  if (deps.fromGuest) guestImageSignature(request.mime)
  if (!Number.isSafeInteger(request.size) || request.size <= 0) throw new Error('The attachment is empty.')
  const requiresDirect = uploadRequiresDirect(request, deps.acceptsDirectFiles === true)
  const filePath = deps.keepName
    ? await namedUploadPath(bucketId, request.name, deps.attachmentsDir)
    : await attachmentUploadPath(bucketId, request.name, request.mime, deps.attachmentsDir)
  if (requiresDirect && !(await (deps.diskSpace ?? uploadDiskSpace).hasRoom(dirname(filePath), request.size))) throw new Error(NO_DISK_SPACE)
  const expiresAt = (deps.now ?? Date.now()) + ATTACHMENT_UPLOAD_TOKEN_TTL_MS
  const payload: AttachmentUploadTokenPayload = { kind: 'upload', path: filePath, size: request.size, mime: request.mime, expiresAt }
  if (deps.fromGuest) payload.fromGuest = true
  if (request.pending === true && !deps.keepName) payload.pending = true
  if (requiresDirect) payload.requiresDirect = true
  const token = signToken(payload, deps.secret ?? getAssetSigningSecret())
  return {
    relativeUrl: `/api/uploads/${token}`, hostPath: filePath, expiresAt,
    ...(payload.pending && { pendingUrl: `/api/uploads/${token}/pending` }),
  }
}

export function verifyAttachmentUploadToken(
  token: string,
  secret: Buffer,
  now = Date.now(),
): AttachmentUploadTokenPayload | null {
  const payload = readSignedToken(token, secret, attachmentUploadTokenPayloadSchema)
  if (!payload || !isAbsolute(payload.path) || payload.expiresAt <= now) return null
  return payload
}

export async function receiveAttachmentUpload(
  token: string,
  request: { contentLength: string | undefined; body: AsyncIterable<Uint8Array>; isDirectConnection?: boolean },
  options: { secret?: Buffer; now?: number; diskSpace?: UploadDiskSpace } = {},
): Promise<Response> {
  const payload = verifyAttachmentUploadToken(token, options.secret ?? getAssetSigningSecret(), options.now)
  if (!payload) return new Response('Invalid or expired upload URL', { status: 403 })
  if (request.contentLength === undefined || !/^\d+$/.test(request.contentLength) || Number(request.contentLength) !== payload.size) {
    return new Response(`Content-Length must be ${payload.size}`, { status: 400 })
  }
  if (payload.requiresDirect && !request.isDirectConnection) {
    return new Response('This file is too large for this connection. Connect on this machine, on the local network, or directly over Tailscale.', { status: 413 })
  }
  if (!payload.pending) return writeStreamedAttachment(payload, request.body, options.diskSpace)
  if (existsSync(payload.path)) return new Response(null, { status: 204 })
  const path = pendingPath(payload)
  if (pendingWrites.has(path)) return new Response(null, { status: 409 })
  const pending = writeStreamedAttachment({ ...payload, path }, request.body)
  pendingWrites.set(path, pending)
  try {
    const response = await pending
    if (response.ok) schedulePendingExpiry(path, payload.expiresAt, options.now ?? Date.now())
    return response
  } finally {
    if (pendingWrites.get(path) === pending) pendingWrites.delete(path)
  }
}

const pendingPrefix = '.pending-upload-'
const pendingWrites = new Map<string, Promise<Response>>()
const partialWrites = new Set<string>()
const pendingExpiry = new Map<string, ReturnType<typeof setTimeout>>()
const pendingPath = (payload: AttachmentUploadTokenPayload) =>
  join(dirname(payload.path), `${pendingPrefix}${payload.expiresAt}-${basename(payload.path)}`)

function schedulePendingExpiry(path: string, expiry: number, now: number): void {
  if (pendingExpiry.has(path)) return
  const timer = setTimeout(() => {
    pendingExpiry.delete(path)
    void removePendingFile(path).catch(() => {})
  }, Math.max(0, expiry - now))
  timer.unref()
  pendingExpiry.set(path, timer)
}

async function removePendingFile(path: string): Promise<void> {
  clearTimeout(pendingExpiry.get(path))
  pendingExpiry.delete(path)
  try {
    await unlink(path)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
  }
}

async function recoverPendingUploads(directory: string, now: number): Promise<void> {
  const files = await readdir(directory)
  await Promise.all(files.map(async (leaf) => {
    if (/^\.[\da-f]{24}-.*\.partial$/.test(leaf)) {
      const path = join(directory, leaf)
      if (!partialWrites.has(path)) await unlink(path).catch(() => {})
      return
    }
    const expiry = leaf.match(/^\.{1,2}pending-upload-(\d+)-[\da-f]{24}-/)?.[1]
    if (!expiry) return
    const path = join(directory, leaf)
    if (pendingWrites.has(path)) return
    if (Number(expiry) <= now) await removePendingFile(path).catch(() => {})
    else schedulePendingExpiry(path, Number(expiry), now)
  }))
}

export async function managePendingAttachment(
  token: string,
  method: 'HEAD' | 'POST' | 'DELETE',
  options: { secret?: Buffer; now?: number } = {},
): Promise<Response> {
  const payload = verifyAttachmentUploadToken(token, options.secret ?? getAssetSigningSecret(), options.now)
  if (!payload?.pending) return new Response(null, { status: 403 })
  const pending = pendingPath(payload)
  await pendingWrites.get(pending)?.catch(() => {})
  if (method === 'DELETE') {
    await removePendingFile(pending)
    return new Response(null, { status: 204 })
  }
  if (method === 'POST') {
    try {
      await link(pending, payload.path)
    } catch (error) {
      if (!existsSync(payload.path)) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return new Response(null, { status: 404 })
        throw error
      }
    }
    await removePendingFile(pending)
    return new Response(null, { status: 204 })
  }
  const size = await stat(pending).catch(() => stat(payload.path)).then((file) => file.size, () => null)
  return new Response(null, { status: size === payload.size ? 204 : 404 })
}

async function writeStreamedAttachment(
  payload: AttachmentUploadTokenPayload,
  body: AsyncIterable<Uint8Array>,
  diskSpace = uploadDiskSpace,
): Promise<Response> {
  if (existsSync(payload.path)) return new Response(null, { status: 204 })

  const partialPath = join(dirname(payload.path), `.${basename(payload.path)}.partial`)
  if (partialWrites.has(partialPath)) return new Response('This upload is already in progress', { status: 409 })
  partialWrites.add(partialPath)
  let claim: UploadSpaceClaim | null = null
  try {
    if (payload.requiresDirect) {
      claim = await diskSpace.claim(dirname(payload.path), payload.size)
      if (!claim) return new Response(NO_DISK_SPACE, { status: 507 })
    }
    return await writePartialFile(payload, partialPath, body, claim)
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOSPC') return new Response(NO_DISK_SPACE, { status: 507 })
    throw error
  } finally {
    claim?.release()
    partialWrites.delete(partialPath)
  }
}

async function writePartialFile(
  payload: AttachmentUploadTokenPayload,
  partialPath: string,
  body: AsyncIterable<Uint8Array>,
  claim: UploadSpaceClaim | null,
): Promise<Response> {
  let handle: Awaited<ReturnType<typeof open>>
  try {
    handle = await open(partialPath, 'wx', attachmentFileMode())
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'EEXIST') {
      return new Response('This upload is already in progress', { status: 409 })
    }
    throw error
  }

  let received = 0
  const head = new Uint8Array(12)
  try {
    for await (const chunk of body) {
      if (received < head.length) head.set(chunk.subarray(0, head.length - received), received)
      received += chunk.byteLength
      if (received > payload.size) return new Response('The upload is larger than declared', { status: 413 })
      await handle.writeFile(chunk)
      claim?.wrote(chunk.byteLength)
    }
    if (received !== payload.size) return new Response('The upload ended early', { status: 400 })
    const refused = guestRefusal(payload, head)
    if (refused) return refused
    await handle.close()
    try {
      await link(partialPath, payload.path)
    } catch (error) {
      if (error instanceof Error && 'code' in error && error.code === 'EEXIST') {
        return new Response(null, { status: 204 })
      }
      throw error
    }
    return new Response(null, { status: 204 })
  } finally {
    await handle.close().catch(() => {})
    await unlink(partialPath).catch(() => {})
  }
}

export function registerAttachmentHandlers(server: SolusServer, deps: AttachmentHandlerDeps = {}): void {
  const root = deps.attachmentsDir ?? attachmentsRoot()
  void readdir(root, { withFileTypes: true }).then(async (entries) => {
    const now = Date.now()
    for (const entry of entries) {
      if (entry.isDirectory()) await recoverPendingUploads(join(root, entry.name), now).catch(() => {})
    }
  }).catch(() => {})
  server.register('attachUpload', async (args, handlerCtx) => {
    const [ctx, request] = args
    if (handlerCtx.principal.kind === 'guest') assertGuestAttachment(request.mime, dataUrlHead(request.dataUrl))
    return writeAttachmentUpload(ctx, request, deps)
  })
  server.register('attachUploadToken', async (args, handlerCtx) => {
    const [ctx, request] = args
    return createAttachmentUploadToken(ctx, request, { ...deps, fromGuest: handlerCtx.principal.kind === 'guest', acceptsDirectFiles: acceptsDirectFileUploads(handlerCtx) })
  })
}

function guestRefusal(payload: AttachmentUploadTokenPayload, head: Uint8Array): Response | null {
  if (!payload.fromGuest) return null
  try {
    assertGuestAttachment(payload.mime, head)
    return null
  } catch (error) {
    return new Response(error instanceof Error ? error.message : 'This file is refused', { status: 415 })
  }
}

function dataUrlHead(dataUrl: string): Uint8Array {
  const comma = dataUrl.indexOf(',')
  return new Uint8Array(Buffer.from(dataUrl.slice(comma + 1, comma + 1 + 24), 'base64'))
}

