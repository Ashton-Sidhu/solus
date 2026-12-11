import { splitPromptFiles } from '@solus/contracts/injected-context'
import { hostPathBaseName, UPLOAD_NAME_PREFIX } from '@solus/contracts/host-path'
import { storedAttachmentImageMime, videoMimeType } from '@solus/contracts/media-types'
import type { PromptImageRef } from '@solus/contracts/types'
import type { QueueAttachment } from '@solus/contracts/session-queue'
import type { UploadedAttachment } from './attachments'

export type MessageAttachment =
  | { readonly kind: 'local-image'; readonly key: string; readonly name: string; readonly uri: string; readonly mimeType: string; readonly hostPath?: string; readonly width?: number; readonly height?: number }
  | { readonly kind: 'image'; readonly mimeType?: string; readonly key: string; readonly name: string; readonly dataUrl: string }
  | { readonly kind: 'host-image'; readonly mimeType?: string; readonly key: string; readonly name: string; readonly hostPath: string }
  | { readonly kind: 'local-video'; readonly key: string; readonly name: string; readonly uri: string; readonly mimeType: string }
  | { readonly kind: 'file'; readonly mimeType?: string; readonly key: string; readonly name: string; readonly hostPath: string; readonly video: boolean; readonly localUri?: string }

function fileAttachment(hostPath: string, index: number, name?: string, mimeType?: string): MessageAttachment {
  const storedName = (hostPathBaseName(hostPath) || hostPath).replace(UPLOAD_NAME_PREFIX, '')
  const fileName = name || storedName
  const imageMime = storedAttachmentImageMime(hostPath, { name: fileName, mimeType })
  if (imageMime) return { kind: 'host-image', key: `ref:${index}:${hostPath}`, name: storedName, hostPath, mimeType: imageMime }
  return { kind: 'file', key: `file:${index}:${hostPath}`, name: fileName, hostPath, ...(mimeType ? { mimeType } : {}), video: videoMimeType({ name: fileName, mimeType }) !== null }
}

export interface SentPromptParts {
  readonly text: string
  readonly files: MessageAttachment[]
}

export function splitAttachedFiles(content: string, projectedPaths?: readonly string[]): SentPromptParts {
  const { text, paths } = projectedPaths ? { text: content, paths: projectedPaths } : splitPromptFiles(content)
  return { text, files: paths.map((path, index) => fileAttachment(path, index)) }
}

export function promptImageAttachments(
  inline: ReadonlyArray<{ mimeType: string; dataUrl: string }> | undefined,
  refs: readonly PromptImageRef[] | undefined,
): MessageAttachment[] {
  return [
    ...(inline ?? []).map((image, index): MessageAttachment => ({ kind: 'image', key: `image:${index}`, name: `Image ${index + 1}`, mimeType: image.mimeType, dataUrl: image.dataUrl })),
    ...(refs ?? []).map((ref, index): MessageAttachment => ({ kind: 'host-image', key: `ref:${index}:${ref.hostPath}`, name: ref.name || `Image ${index + 1}`, hostPath: ref.hostPath, mimeType: ref.mimeType })),
  ]
}

export function uploadedMessageAttachments(uploads: readonly UploadedAttachment[]): MessageAttachment[] {
  return uploads.map((upload, index): MessageAttachment => {
    if (upload.kind === 'image') {
      if (upload.localUri) {
        return {
          kind: 'local-image',
          key: upload.id,
          name: upload.name,
          uri: upload.localUri,
          mimeType: upload.mimeType,
          hostPath: upload.hostPath,
          ...(upload.width !== undefined && upload.height !== undefined && { width: upload.width, height: upload.height }),
        }
      }
      return upload.dataUrl
        ? { kind: 'image', key: `upload:${upload.id}`, name: upload.name, dataUrl: upload.dataUrl, mimeType: upload.mimeType }
        : { kind: 'host-image', key: `upload:${upload.id}`, name: upload.name, hostPath: upload.hostPath, mimeType: upload.mimeType }
    }
    const attachment = fileAttachment(upload.hostPath, index, upload.name, upload.mimeType)
    if (attachment.kind === 'file' && attachment.video && upload.localUri) {
      return { ...attachment, key: upload.id, localUri: upload.localUri }
    }
    return attachment
  })
}

export function queuedMessageAttachments(payload: {
  readonly imageAttachments?: ReadonlyArray<{ mimeType: string; dataUrl: string }>
  readonly imageAttachmentRefs?: readonly PromptImageRef[]
  readonly queueAttachments?: readonly QueueAttachment[]
} | undefined): MessageAttachment[] {
  if (!payload) return []
  const files = (payload.queueAttachments ?? []).flatMap((attachment, index) =>
    attachment.type === 'file' && attachment.hostPath ? [fileAttachment(attachment.hostPath, index, attachment.name, attachment.mimeType ?? undefined)] : [])
  return [...promptImageAttachments(payload.imageAttachments, payload.imageAttachmentRefs), ...files]
}









