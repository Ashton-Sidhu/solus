import { hostReferenceContext } from '@solus/contracts/host-link'
import { MAX_ATTACHMENT_UPLOAD_BYTES } from '@solus/contracts/rpc'
import { attachmentKind, attachmentSizeLimit } from '@solus/contracts/media-types'
import type { IpcContext, PromptImageRef } from '@solus/contracts/types'
import type { HostApi } from '@solus/client-core/host-api'
import { Listeners } from '../../../lib/listeners'


export interface PickedFile {
  draftAttachmentId?: string
  uri: string
  name: string
  mimeType: string | null
  size: number | null
  width?: number
  height?: number
}

export interface UploadedAttachment {
  id: string
  kind: 'image' | 'file'
  name: string
  hostPath: string
  mimeType: string
  size: number
  dataUrl: string | null
  localUri?: string
  width?: number
  height?: number
  pending?: {
    keep(): Promise<UploadedAttachment>
    discard(): Promise<void>
  }
}

export interface AttachmentIo {
  readBase64(uri: string): Promise<string>
  uploadFile(url: string, uri: string, transfer?: AttachmentTransfer): Promise<number>
  manageUpload?(url: string, method: 'HEAD' | 'POST' | 'DELETE'): Promise<number>
}

interface AttachmentTransfer {
  signal: AbortSignal
  reportProgress: (progress: number) => void
}

const TRANSFERS_PER_HOST = 3

const transferChanges = new Listeners()
const transferProgress = new Map<string, number>()
const hostTransfers = new Map<string, { active: number; waiting: Array<() => void> }>()

function setTransferProgress(key: string, progress: number | undefined): void {
  if (transferProgress.get(key) === progress) return
  if (progress === undefined) transferProgress.delete(key)
  else transferProgress.set(key, progress)
  transferChanges.notify()
}

function cancelled(): Error {
  return new Error('Upload cancelled.')
}

function untilAborted(signal: AbortSignal): Promise<never> {
  return new Promise((_, reject) => {
    if (signal.aborted) reject(cancelled())
    else signal.addEventListener('abort', () => reject(cancelled()), { once: true })
  })
}

async function takeTransferSlot(hostId: string, signal: AbortSignal): Promise<() => void> {
  let host = hostTransfers.get(hostId)
  if (!host) {
    host = { active: 0, waiting: [] }
    hostTransfers.set(hostId, host)
  }
  const slots = host
  if (slots.active >= TRANSFERS_PER_HOST) {
    let wake = () => {}
    const turn = new Promise<void>((resolve) => { wake = resolve })
    slots.waiting.push(wake)
    try {
      await Promise.race([turn, untilAborted(signal)])
    } catch (error) {
      const index = slots.waiting.indexOf(wake)
      if (index >= 0) slots.waiting.splice(index, 1)
      else {
        const next = slots.waiting.shift()
        if (next) next()
        else slots.active -= 1
      }
      throw error
    }
  } else {
    slots.active += 1
  }
  return () => {
    const next = slots.waiting.shift()
    if (next) next()
    else slots.active -= 1
  }
}

async function runTransfer(
  hostId: string,
  id: string,
  transfer: (control: AttachmentTransfer) => Promise<string>,
  signal: AbortSignal | undefined,
): Promise<string> {
  const key = JSON.stringify([hostId, id])
  const controller = new AbortController()
  const abort = () => controller.abort()
  if (signal?.aborted) controller.abort()
  else signal?.addEventListener('abort', abort, { once: true })
  setTransferProgress(key, 0)
  try {
    const release = await takeTransferSlot(hostId, controller.signal)
    try {
      return await Promise.race([
        transfer({
          signal: controller.signal,
          reportProgress: (progress) => {
            if (controller.signal.aborted) return
            setTransferProgress(key, Math.floor(Math.max(0, Math.min(1, progress)) * 20) / 20)
          },
        }),
        untilAborted(controller.signal),
      ])
    } finally {
      controller.abort()
      release()
    }
  } catch (error) {
    throw error instanceof Error ? error : new Error('Upload failed. Tap to retry.')
  } finally {
    signal?.removeEventListener('abort', abort)
    setTransferProgress(key, undefined)
  }
}

export function subscribeAttachmentTransfers(listener: () => void): () => void {
  return transferChanges.subscribe(listener)
}

export function attachmentTransferProgress(hostId: string, attachmentId: string): number | undefined {
  const progress = transferProgress.get(JSON.stringify([hostId, attachmentId]))
  return progress !== undefined && progress > 0 ? progress : undefined
}

export interface AttachmentUploadDeps {
  api: Pick<HostApi, 'attachUpload' | 'attachUploadToken'>
  ctx: IpcContext
  serverUrl: string
  io: AttachmentIo
  uuid(): string
  streamImages?: boolean
  hostId?: string
  signal?: AbortSignal
  checkAccess?: () => void
  stage?: boolean
}

export function attachmentSizeProblem(files: readonly PickedFile[], directFileUploadBytes?: number): string | null {
  for (const file of files) {
    const limit = attachmentSizeLimit(attachmentKind(file), directFileUploadBytes)
    if (file.size === null || file.size <= limit) continue
    const size = limit >= 1024 ** 3 ? `${limit / 1024 ** 3} GB` : `${Math.round(limit / 1024 ** 2)} MB`
    return `${file.name} is larger than ${size}.`
  }
  return null
}

export async function uploadAttachment(file: PickedFile, deps: AttachmentUploadDeps): Promise<UploadedAttachment> {
  const kind = attachmentKind({ name: file.name, mimeType: file.mimeType })
  const video = kind.isVideo
  const mime = kind.mimeType
  const isImage = kind.type === 'image'
  const isLarge = file.size !== null && file.size > MAX_ATTACHMENT_UPLOAD_BYTES
  const id = deps.uuid()
  let dataUrl: string | null = null
  let pendingUrl: string | undefined
  const transfer = (control: AttachmentTransfer) => {
    checkTransfer(deps, control)
    const inlineUpload = async () => {
      dataUrl = `data:${mime};base64,${(await deps.io.readBase64(file.uri)).replace(/\s+/g, '')}`
      checkTransfer(deps, control)
      return deps.api.attachUpload(deps.ctx, { name: file.name, mime, dataUrl })
    }
    return video || isLarge || (isImage && deps.streamImages && file.size !== null && file.size > 0)
      ? streamUpload(file, mime, deps, inlineUpload, control, (url) => { pendingUrl = url })
      : inlineUpload()
  }
  const hostPath = await runTransfer(deps.hostId ?? deps.serverUrl, id, transfer, deps.signal)
  const uploaded: UploadedAttachment = {
    id,
    kind: isImage ? 'image' : 'file',
    name: file.name,
    hostPath,
    mimeType: mime,
    size: file.size ?? 0,
    dataUrl: isImage ? dataUrl : null,
    localUri: file.uri,
    ...(file.width !== undefined && file.height !== undefined && { width: file.width, height: file.height }),
  }
  const manage = deps.io.manageUpload
  if (pendingUrl && manage) {
    const url = pendingUrl
    uploaded.pending = {
      async keep() {
        deps.checkAccess?.()
        const status = await manage(url, 'POST')
        if (status === 403 || status === 404)
          return uploadAttachment(file, { ...deps, stage: false, uuid: () => id })
        if (status !== 204) throw new Error(`The host could not keep ${file.name} (${status}).`)
        const { pending: _pending, ...kept } = uploaded
        return kept
      },
      async discard() { await manage(url, 'DELETE') },
    }
  }
  return uploaded
}

function checkTransfer(deps: AttachmentUploadDeps, control: AttachmentTransfer): void {
  if (control.signal.aborted) throw new Error('Upload cancelled.')
  deps.checkAccess?.()
}

async function streamUpload(
  file: PickedFile,
  mime: string,
  deps: AttachmentUploadDeps,
  inlineUpload: () => Promise<string>,
  control: AttachmentTransfer,
  onPending: (url: string) => void,
): Promise<string> {
  if (file.size === null) throw new Error(`The size of ${file.name} is unknown.`)
  let token: Awaited<ReturnType<HostApi['attachUploadToken']>>
  try {
    token = await deps.api.attachUploadToken(deps.ctx, {
      name: file.name, mime, size: file.size,
      ...(deps.stage && deps.io.manageUpload && file.size <= attachmentSizeLimit(attachmentKind(file)) && { pending: true }),
    })
  } catch (error) {
    checkTransfer(deps, control)
    if (file.size > MAX_ATTACHMENT_UPLOAD_BYTES) throw error
    return inlineUpload()
  }
  const base = `${deps.serverUrl.replace(/\/+$/, '')}/`
  const pendingUrl = token.pendingUrl && new URL(token.pendingUrl, base).toString()
  const manage = deps.io.manageUpload
  try {
    checkTransfer(deps, control)
    try {
      const status = await deps.io.uploadFile(new URL(token.relativeUrl, base).toString(), file.uri, control)
      if (status < 200 || status >= 300) throw new Error(`The host refused ${file.name} (${status}).`)
    } catch (error) {
      checkTransfer(deps, control)
      if (!pendingUrl || !manage || await manage(pendingUrl, 'HEAD') !== 204) throw error
    }
    checkTransfer(deps, control)
    if (pendingUrl) onPending(pendingUrl)
    return token.hostPath
  } catch (error) {
    if (pendingUrl && manage) void manage(pendingUrl, 'DELETE').catch(() => {})
    throw error
  }
}

export interface ComposedPrompt {
  prompt: string
  imageAttachments?: Array<{ mimeType: string; dataUrl: string }>
  imageAttachmentRefs?: PromptImageRef[]
}

export function composePrompt(text: string, attachments: readonly UploadedAttachment[], hostReadsImageRefs: boolean): ComposedPrompt {
  const files = attachments.filter((attachment) => attachment.kind === 'file')
  const hostContext = hostReferenceContext(text)
  const typed = hostContext ? `${text}\n\n${hostContext}` : text
  const prompt = files.length
    ? `${files.map((attachment) => `[Attached file: ${attachment.hostPath}]`).join('\n')}\n\n${typed}`
    : typed
  const composed: ComposedPrompt = { prompt }
  const refs: PromptImageRef[] = []
  const inline: Array<{ mimeType: string; dataUrl: string }> = []
  for (const image of attachments) {
    if (image.kind !== 'image') continue
    if (hostReadsImageRefs) refs.push({ mimeType: image.mimeType, hostPath: image.hostPath, name: image.name })
    else if (image.dataUrl) inline.push({ mimeType: image.mimeType, dataUrl: image.dataUrl })
  }
  if (refs.length) composed.imageAttachmentRefs = refs
  if (inline.length) composed.imageAttachments = inline
  return composed
}
