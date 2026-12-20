import type { HostApi } from '@solus/client-core/host-api'
import type { Attachment, HostCapabilities, IpcContext } from '@solus/contracts/types'
import { uuid } from '@solus/contracts/uuid'
import { MAX_ATTACHMENT_UPLOAD_BYTES } from '@solus/contracts/rpc'
import { attachmentKind, attachmentSizeLimit, isDngFile } from '@solus/contracts/media-types'
import { z } from 'zod'

export class AttachmentEligibilityError extends Error {}

function assertUploadSize(size: number): void {
  if (size > MAX_ATTACHMENT_UPLOAD_BYTES) {
    throw new AttachmentEligibilityError('Attachments can be up to 10 MB each.')
  }
}

export function attachmentUploadRoute(
  file: { name: string; mimeType?: string | null; size: number },
  capabilities: Pick<HostCapabilities, 'attachStreamUpload' | 'directFileUploadBytes'>,
): 'rpc' | 'stream' {
  const kind = attachmentKind(file)
  const limit = attachmentSizeLimit(kind, capabilities.directFileUploadBytes)
  if (file.size > limit) {
    throw new AttachmentEligibilityError(kind.type === 'file' && capabilities.directFileUploadBytes
      ? `Files can be up to ${limit / 1024 / 1024 / 1024} GB.`
      : kind.isVideo ? `Videos can be up to ${limit / 1024 / 1024} MB.` : 'Files other than videos can be up to 10 MB.')
  }
  if (!kind.isVideo && file.size <= MAX_ATTACHMENT_UPLOAD_BYTES) return 'rpc'
  if (capabilities.attachStreamUpload === true) return 'stream'
  if (file.size > MAX_ATTACHMENT_UPLOAD_BYTES) {
    throw new AttachmentEligibilityError('Update the host to attach videos larger than 10 MB.')
  }
  return 'rpc'
}

export function postAttachmentBytes(request: {
  url: string
  body: Blob
  onProgress: (loadedBytes: number) => void
  signal: AbortSignal
}): Promise<void> {
  if (request.signal.aborted) return Promise.reject(new DOMException('The upload was cancelled.', 'AbortError'))
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    const abort = () => xhr.abort()
    request.signal.addEventListener('abort', abort, { once: true })
    const settle = () => request.signal.removeEventListener('abort', abort)
    xhr.upload.onprogress = (event) => request.onProgress(event.loaded)
    xhr.onload = () => {
      settle()
      if (xhr.status >= 200 && xhr.status < 300) resolve()
      else reject(new Error(xhr.responseText.trim() || `The upload failed (${xhr.status}).`))
    }
    xhr.onerror = () => {
      settle()
      reject(new Error('The upload lost its connection to the host.'))
    }
    xhr.onabort = () => {
      settle()
      reject(new DOMException('The upload was cancelled.', 'AbortError'))
    }
    xhr.open('POST', request.url)
    xhr.send(request.body)
  })
}

export function readFileDataUrl(file: Blob): Promise<string> {
  assertUploadSize(file.size)
  if (file instanceof File && !file.type.startsWith('image/')) {
    const kind = attachmentKind({ name: file.name, mimeType: file.type })
    if (kind.type === 'image') file = file.slice(0, file.size, kind.mimeType)
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      const result = z.string().safeParse(reader.result)
      if (result.success) resolve(result.data)
      else reject(new Error('Unable to read attachment.'))
    }
    reader.onerror = () => reject(reader.error ?? new Error('Unable to read attachment.'))
    reader.readAsDataURL(file)
  })
}

export const LARGE_PASTE_MIN_BYTES = 32 * 1024

const LARGE_PASTE_MIN_CHARS = Math.ceil(LARGE_PASTE_MIN_BYTES / 3)

export const LARGE_PASTE_MIN_LINE_BREAKS = 100

export function isLargePaste(text: string): boolean {
  if (hasLineBreaks(text, LARGE_PASTE_MIN_LINE_BREAKS)) return true
  if (text.length < LARGE_PASTE_MIN_CHARS) return false
  return new TextEncoder().encode(text).length >= LARGE_PASTE_MIN_BYTES
}

function hasLineBreaks(text: string, count: number): boolean {
  let found = 0
  for (let at = text.indexOf('\n'); at !== -1; at = text.indexOf('\n', at + 1)) {
    if (++found >= count) return true
  }
  return false
}

export function pastedTextFile(text: string, now = new Date()): File {
  const stamp = [
    now.getFullYear(),
    String(now.getMonth() + 1).padStart(2, '0'),
    String(now.getDate()).padStart(2, '0'),
  ].join('-')
  const time = [
    String(now.getHours()).padStart(2, '0'),
    String(now.getMinutes()).padStart(2, '0'),
    String(now.getSeconds()).padStart(2, '0'),
  ].join('')
  return new File([text], `pasted text ${stamp} ${time}.txt`, { type: 'text/plain' })
}

export interface ClipboardImageItem {
  type: string
  getAsFile(): File | null
}

export interface ComposerClipboard {
  items?: Iterable<ClipboardImageItem> | null
  files?: Iterable<File> | null
}

export function clipboardMedia(clipboard: ComposerClipboard): File[] {
  const images: File[] = []
  for (const item of clipboard.items ?? []) {
    const file = item.getAsFile()
    if (file && isClipboardMedia(file.name, item.type || file.type)) images.push(file)
  }
  for (const file of clipboard.files ?? []) {
    if (!isClipboardMedia(file.name, file.type)) continue
    const alreadyTaken = images.some(
      (seen) => seen.name === file.name && seen.size === file.size && seen.type === file.type,
    )
    if (!alreadyTaken) images.push(file)
  }
  return images
}

function isClipboardMedia(name: string, mimeType: string): boolean {
  const kind = attachmentKind({ name, mimeType })
  return mimeType.startsWith('image/') || kind.type === 'image' || kind.isVideo || isDngFile({ name, mimeType })
}

export async function uploadPastedImage(
  api: HostApi,
  ctx: IpcContext,
  serverId: string,
  dataUrl: string,
): Promise<Attachment> {
  const attachment = pastedImageAttachment(dataUrl, serverId)
  const hostPath = await api.attachUpload(ctx, {
    name: attachment.name,
    mime: attachment.mimeType || 'image/png',
    dataUrl,
  })
  return { ...attachment, path: hostPath, hostPath }
}

export function pastedImageAttachment(dataUrl: string, serverId: string): Attachment {
  const match = dataUrl.match(/^data:(image\/([a-z0-9.+-]+));base64,/i)
  if (!match) throw new Error('The pasted image is invalid.')
  const mime = match[1]
  const extension = match[2] === 'jpeg' ? 'jpg' : match[2]
  const padding = dataUrl.endsWith('==') ? 2 : dataUrl.endsWith('=') ? 1 : 0
  const size = Math.floor((dataUrl.length - dataUrl.indexOf(',') - 1) * 3 / 4) - padding
  assertUploadSize(size)
  const name = `pasted image.${extension}`
  return {
    id: uuid(),
    type: 'image',
    name,
    path: name,
    hostServerId: serverId,
    mimeType: mime,
    dataUrl,
    size,
  }
}

export function uploadProgressPercent(loadedBytes: number, totalBytes: number): number {
  if (totalBytes <= 0) return 0
  return Math.min(99, Math.floor((loadedBytes / totalBytes) * 100))
}
