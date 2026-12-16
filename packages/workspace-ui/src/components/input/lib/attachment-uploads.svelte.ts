import { prepareImage } from './prepare-image'
import { SvelteMap } from 'svelte/reactivity'
import type { HostApi } from '@solus/client-core/host-api'
import { serverConnections } from '@solus/client-core/server-connections'
import type { AttachmentUploadTokenResult } from '@solus/contracts/rpc'
import type { Attachment, HostCapabilities, IpcContext } from '@solus/contracts/types'
import { uuid } from '@solus/contracts/uuid'
import { attachmentKind, heicJpegName, landedAttachmentKind, mimeTypeFor } from '@solus/contracts/media-types'
import { attachmentLabel } from '../../../lib/attachment-label'
import {
  attachmentUploadRoute,
  postAttachmentBytes,
  readFileDataUrl,
} from './attachment-upload'

export type AttachmentUploadState =
  | { status: 'uploading'; loadedBytes: number; totalBytes: number }
  | { status: 'failed'; message: string }

export type AttachmentUploadOutcome =
  | { status: 'landed'; attachment: Attachment }
  | { status: 'failed'; message: string }

interface StreamedUpload {
  api: Pick<HostApi, 'attachUploadToken'>
  ctx: IpcContext
  origin: string
  body: Blob
  attachment: Attachment
  token: AttachmentUploadTokenResult | null
  abort: AbortController | null
}

const TOKEN_REUSE_MARGIN_MS = 60_000

class AttachmentUploads {
  private readonly preparations = new SvelteMap<string, { count: number; failed: boolean }>()
  private readonly states = new SvelteMap<string, AttachmentUploadState>()
  private readonly uploads = new Map<string, StreamedUpload>()
  private readonly reads = new Map<string, () => void>()
  private readonly waiters = new Map<string, Array<(outcome: AttachmentUploadOutcome) => void>>()

  stateFor(attachmentId: string): AttachmentUploadState | undefined {
    return this.states.get(attachmentId)
  }

  preparation(serverId: string, ctx: IpcContext) {
    return this.preparations.get(this.preparationKey(serverId, ctx))
  }

  isPreparing(serverId: string, ctx: IpcContext): boolean {
    return this.preparations.has(this.preparationKey(serverId, ctx))
  }

  beginPreparation(serverId: string, ctx: IpcContext) {
    const key = this.preparationKey(serverId, ctx)
    const batch = this.preparations.get(key) ?? { count: 0, failed: false }
    if (batch.count === 0) this.preparations.set(key, batch)
    batch.count++
    let finished = false
    return (success = true) => {
      if (finished) return
      finished = true
      if (!success) batch.failed = true
      batch.count--
      if (batch.count === 0) this.preparations.delete(key)
    }
  }

  async prepare(serverId: string, ctx: IpcContext, action: () => Promise<void | boolean>): Promise<void> {
    const finish = this.beginPreparation(serverId, ctx)
    let success = false
    try {
      success = await action() !== false
    } finally {
      finish(success)
    }
  }

  private preparationKey(serverId: string, ctx: IpcContext): string {
    return JSON.stringify([serverId, ctx.session.sessionId || ctx.session.draftId])
  }

  isUploading(attachments: Attachment[]): boolean {
    return attachments.some((attachment) => this.states.get(attachment.id)?.status === 'uploading')
  }

  sendBlocker(attachments: Attachment[]): string | null {
    if (attachments.some((attachment) => attachment.needsReattach)) {
      return 'Attach missing files again or remove them before sending.'
    }
    return attachments.some((attachment) => this.states.get(attachment.id)?.status === 'failed')
      ? 'Retry or remove the failed upload.'
      : null
  }

  landed(attachment: Attachment): Promise<AttachmentUploadOutcome> {
    const state = this.states.get(attachment.id)
    if (attachment.needsReattach) return Promise.resolve({ status: 'failed', message: 'Attach this file again or remove it.' })
    if (state?.status === 'failed') return Promise.resolve({ status: 'failed', message: state.message })
    if (state?.status !== 'uploading') return Promise.resolve({ status: 'landed', attachment })
    return new Promise((resolve) => {
      const waiting = this.waiters.get(attachment.id) ?? []
      waiting.push(resolve)
      this.waiters.set(attachment.id, waiting)
    })
  }

  private settle(attachmentId: string, outcome: AttachmentUploadOutcome): void {
    const waiting = this.waiters.get(attachmentId)
    this.waiters.delete(attachmentId)
    for (const resolve of waiting ?? []) resolve(outcome)
  }

  async start(request: {
    api: Pick<HostApi, 'attachUploadToken'>
    ctx: IpcContext
    serverId: string
    origin: string
    file: Blob
    name: string
  }): Promise<Attachment> {
    const kind = attachmentKind({ name: request.name, mimeType: request.file.type })
    const token = await request.api.attachUploadToken(request.ctx, {
      name: request.name,
      mime: kind.mimeType,
      size: request.file.size,
    })
    const attachment = $state<Attachment>({
      id: uuid(),
      type: kind.type,
      name: request.name,
      path: request.name,
      hostServerId: request.serverId,
      mimeType: kind.mimeType,
      size: request.file.size,
    })
    this.uploads.set(attachment.id, {
      api: request.api,
      ctx: request.ctx,
      origin: request.origin,
      body: request.file,
      attachment,
      token,
      abort: null,
    })
    void this.send(attachment.id)
    return attachment
  }

  async hold(
    attachmentId: string,
    totalBytes: number,
    upload: () => Promise<Attachment | null>,
  ): Promise<{ status: 'done'; attachment: Attachment | null } | { status: 'cancelled' }> {
    this.states.set(attachmentId, { status: 'uploading', loadedBytes: 0, totalBytes })
    let outcome: AttachmentUploadOutcome = { status: 'failed', message: 'The upload was removed.' }
    try {
      const attachment = await upload()
      if (!this.states.has(attachmentId)) return { status: 'cancelled' }
      outcome = attachment
        ? { status: 'landed', attachment: { ...attachment, id: attachmentId } }
        : { status: 'failed', message: 'The attachment could not be added.' }
      return { status: 'done', attachment }
    } catch (error) {
      outcome = { status: 'failed', message: error instanceof Error ? error.message : 'The upload failed.' }
      throw error
    } finally {
      this.states.delete(attachmentId)
      this.settle(attachmentId, outcome)
    }
  }

  read(chip: Attachment, read: () => Promise<Attachment[]>, place: (attachments: Attachment[]) => void): void {
    const run = () => void this.runRead(chip, read, place)
    this.reads.set(chip.id, run)
    run()
  }

  private async runRead(chip: Attachment, read: () => Promise<Attachment[]>, place: (attachments: Attachment[]) => void): Promise<void> {
    this.states.set(chip.id, { status: 'uploading', loadedBytes: 0, totalBytes: 0 })
    try {
      const attachments = await read()
      if (!this.reads.has(chip.id)) return
      this.reads.delete(chip.id)
      this.states.delete(chip.id)
      place(attachments)
      this.settle(chip.id, attachments[0]
        ? { status: 'landed', attachment: { ...attachments[0], id: chip.id } }
        : { status: 'failed', message: `${chip.name} has no contents.` })
    } catch (error) {
      if (!this.reads.has(chip.id)) return
      const message = `Could not attach ${attachmentLabel(chip)}: ${error instanceof Error ? error.message : 'the host did not answer'}`
      this.states.set(chip.id, { status: 'failed', message })
      this.settle(chip.id, { status: 'failed', message })
    }
  }

  retry(attachmentId: string): void {
    if (this.states.get(attachmentId)?.status !== 'failed') return
    const read = this.reads.get(attachmentId)
    if (read) read()
    else void this.send(attachmentId)
  }

  cancel(attachmentId: string): void {
    this.reads.delete(attachmentId)
    this.uploads.get(attachmentId)?.abort?.abort()
    this.uploads.delete(attachmentId)
    this.states.delete(attachmentId)
    this.settle(attachmentId, { status: 'failed', message: 'The upload was removed.' })
  }

  private async send(attachmentId: string): Promise<void> {
    const upload = this.uploads.get(attachmentId)
    if (!upload) return
    const totalBytes = upload.body.size
    const abort = new AbortController()
    upload.abort = abort
    this.states.set(attachmentId, { status: 'uploading', loadedBytes: 0, totalBytes })
    try {
      if (!upload.token || upload.token.expiresAt - Date.now() < TOKEN_REUSE_MARGIN_MS) {
        upload.token = await upload.api.attachUploadToken(upload.ctx, {
          name: upload.attachment.name,
          mime: upload.attachment.mimeType ?? 'application/octet-stream',
          size: totalBytes,
        })
      }
      const token = upload.token
      await postAttachmentBytes({
        url: new URL(token.relativeUrl, `${upload.origin.replace(/\/+$/, '')}/`).toString(),
        body: upload.body,
        signal: abort.signal,
        onProgress: (loadedBytes) => {
          if (this.uploads.get(attachmentId) !== upload) return
          this.states.set(attachmentId, { status: 'uploading', loadedBytes, totalBytes })
        },
      })
      if (this.uploads.get(attachmentId) !== upload) return
      upload.attachment.hostPath = token.hostPath
      upload.attachment.path = token.hostPath
      this.uploads.delete(attachmentId)
      this.states.delete(attachmentId)
      this.settle(attachmentId, { status: 'landed', attachment: upload.attachment })
    } catch (error) {
      if (this.uploads.get(attachmentId) !== upload || abort.signal.aborted) return
      const message = error instanceof Error ? error.message : 'The upload failed.'
      this.states.set(attachmentId, { status: 'failed', message })
      this.settle(attachmentId, { status: 'failed', message })
    }
  }
}

export const attachmentUploads = new AttachmentUploads()

export async function uploadFileObjects(
  api: HostApi,
  ctx: IpcContext,
  serverId: string,
  files: File[],
): Promise<Attachment[]> {
  const capabilities = await serverConnections.capabilitiesFor(serverId)
  const attachments: Attachment[] = []
  for (const file of files) {
    attachments.push(await uploadBlob(api, ctx, serverId, capabilities, file, file.name))
  }
  return attachments
}

async function uploadBlob(
  api: HostApi,
  ctx: IpcContext,
  serverId: string,
  capabilities: HostCapabilities,
  file: Blob,
  name: string,
): Promise<Attachment> {
  const kind = attachmentKind({ name, mimeType: file.type || mimeTypeFor(name) })
  const typed = await prepareImage(file.type === kind.mimeType ? file : new Blob([file], { type: kind.mimeType }))
  if (attachmentUploadRoute({ name, mimeType: kind.mimeType, size: typed.size }, capabilities) === 'stream') {
    return attachmentUploads.start({
      api,
      ctx,
      serverId,
      origin: serverConnections.httpOriginFor(serverId),
      file: typed,
      name,
    })
  }
  const dataUrl = await readFileDataUrl(typed)
  const hostPath = await api.attachUpload(ctx, { name, mime: kind.mimeType, dataUrl })
  const landed = landedAttachmentKind(kind, name, hostPath)
  const attachment: Attachment = {
    id: uuid(),
    type: landed.type,
    name: landed === kind ? name : heicJpegName(name),
    path: hostPath,
    hostPath,
    hostServerId: serverId,
    mimeType: landed.mimeType,
    size: typed.size,
  }
  if (kind.type === 'image') attachment.dataUrl = dataUrl
  return attachment
}

export async function uploadLocalAttachments(
  api: HostApi,
  ctx: IpcContext,
  serverId: string,
  attachments: Attachment[],
  readBytes: (path: string, mime: string) => Promise<{ dataUrl: string; size: number }>,
  readBlob: (path: string) => Promise<Blob>,
): Promise<Attachment[]> {
  const capabilities = await serverConnections.capabilitiesFor(serverId)
  const uploaded: Attachment[] = []
  for (const attachment of attachments) {
    const kind = attachmentKind({ name: attachment.name, mimeType: attachment.mimeType })
    if (kind.type === 'image' && (kind.mimeType === 'image/png' || kind.mimeType === 'image/jpeg')) {
      const dataUrl = attachment.dataUrl ?? (await readBytes(attachment.path, kind.mimeType)).dataUrl
      if (!/^data:image\/(png|jpeg);base64,/i.test(dataUrl)) throw new Error('The image is invalid.')
      const blob = await (await fetch(dataUrl)).blob()
      uploaded.push(await uploadBlob(api, ctx, serverId, capabilities, blob, attachment.name))
      continue
    }
    const route = attachmentUploadRoute(
      { name: attachment.name, mimeType: kind.mimeType, size: attachment.size ?? 0 },
      capabilities,
    )
    if (route === 'stream') {
      if (!kind.isVideo) throw new Error('Attachments can be up to 10 MB each.')
      const blob = await readBlob(attachment.path)
      uploaded.push(await uploadBlob(api, ctx, serverId, capabilities, blob, attachment.name))
      continue
    }
    const bytes = attachment.dataUrl
      ? { dataUrl: attachment.dataUrl, size: attachment.size ?? 0 }
      : await readBytes(attachment.path, kind.mimeType)
    const hostPath = await api.attachUpload(ctx, {
      name: attachment.name,
      mime: kind.mimeType,
      dataUrl: bytes.dataUrl,
    })
    const landed = landedAttachmentKind(kind, attachment.name, hostPath)
    const uploadedAttachment: Attachment = {
      ...attachment,
      type: landed === kind ? attachment.type : landed.type,
      name: landed === kind ? attachment.name : heicJpegName(attachment.name),
      mimeType: landed.mimeType,
      hostPath,
      hostServerId: serverId,
      size: bytes.size,
    }
    if (landed === kind && attachment.type === 'image') uploadedAttachment.dataUrl = bytes.dataUrl
    uploaded.push(uploadedAttachment)
  }
  return uploaded
}
