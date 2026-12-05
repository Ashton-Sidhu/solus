import type { Attachment } from '@solus/contracts/types'
import { videoMimeType } from '@solus/contracts/media-types'
import { isAbsoluteHostPath } from '@solus/contracts/host-path'

export function isVideoAttachment(attachment: Pick<Attachment, 'type' | 'name' | 'mimeType'>): boolean {
  return attachment.type === 'file' && videoMimeType({ name: attachment.name, mimeType: attachment.mimeType }) !== null
}

export function videoAttachmentPath(attachment: Pick<Attachment, 'hostPath'> & Partial<Pick<Attachment, 'path'>>): string | null {
  if (attachment.hostPath) return attachment.hostPath
  return attachment.path && isAbsoluteHostPath(attachment.path) ? attachment.path : null
}
