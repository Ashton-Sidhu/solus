import { readFile, stat } from 'fs/promises'
import { basename, resolve } from 'path'
import { MAX_ATTACHMENT_UPLOAD_BYTES, type AttachmentUploadRequest } from '@solus/contracts/rpc'
import { mediaTypeFor, mimeTypeFor } from '@solus/contracts/media-types'
import type { IpcContext, PromptImageRef, PromptOptions } from '@solus/contracts/types'
import { resolveHomePath } from '../../platform/paths'
import type { RemoteHost } from './remote-hosts'

const PROMPT_IMAGE_MIME_TYPES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp'])

export type PromptAttachment = { path: string } | AttachmentUploadRequest
export type AttachmentUpload = (bucketId: string, request: AttachmentUploadRequest) => Promise<string>

export type AttachedPrompt = Pick<PromptOptions, 'prompt' | 'imageAttachmentRefs'>

export function uploadTo(host: RemoteHost): AttachmentUpload {
  return (bucketId, request) => host.call('the attachment upload', () =>
    // SAFETY: attachUpload only reads the session or draft identifier for the upload bucket.
    host.api.attachUpload({ session: { sessionId: '', draftId: bucketId } } as IpcContext, request))
}

export async function checkAttachments(paths: readonly string[], cwd: string): Promise<string[] | { error: string }> {
  const checked: string[] = []
  for (const requested of paths) {
    const path = resolve(cwd, resolveHomePath(requested.trim()))
    const info = await stat(path).catch(() => null)
    if (!info?.isFile()) return { error: `Attachment ${requested} is not a file on this host.` }
    if (info.size > MAX_ATTACHMENT_UPLOAD_BYTES) return { error: `Attachment ${requested} is larger than ${MAX_ATTACHMENT_UPLOAD_BYTES / 1024 / 1024} MB.` }
    checked.push(path)
  }
  return checked
}

export async function attachToPrompt(
  prompt: string,
  paths: readonly PromptAttachment[] | undefined,
  upload: AttachmentUpload,
  bucketId: string,
): Promise<AttachedPrompt> {
  if (!paths?.length) return { prompt }
  const files: string[] = []
  const images: PromptImageRef[] = []
  for (const attachment of paths) {
    if (!('path' in attachment)) {
      const hostPath = await upload(bucketId, attachment)
      images.push({ mimeType: attachment.mime, hostPath, name: attachment.name })
      continue
    }
    const { path } = attachment
    const imageMime = mediaTypeFor(path)?.mime
    const isImage = imageMime !== undefined && PROMPT_IMAGE_MIME_TYPES.has(imageMime)
    const mime = isImage ? imageMime : mimeTypeFor(path) ?? 'application/octet-stream'
    const bytes = await readFile(path)
    const stored = await upload(bucketId, { name: basename(path), mime, dataUrl: `data:${mime};base64,${bytes.toString('base64')}` })
    if (isImage) images.push({ mimeType: mime, hostPath: stored, name: basename(path) })
    else files.push(stored)
  }
  const attached: AttachedPrompt = {
    prompt: files.length ? `${files.map((file) => `[Attached file: ${file}]`).join('\n')}\n\n${prompt}` : prompt,
  }
  if (images.length) attached.imageAttachmentRefs = images
  return attached
}
