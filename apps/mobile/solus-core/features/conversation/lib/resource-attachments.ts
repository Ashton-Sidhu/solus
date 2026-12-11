import type { Attachment } from '@solus/contracts/types'
import type { UploadedAttachment } from './attachments'






export function resourceAttachments(read: readonly Attachment[]): UploadedAttachment[] {
  return read.flatMap((attachment) => attachment.hostPath
    ? [{
        id: attachment.id,
        kind: attachment.type === 'image' ? 'image' as const : 'file' as const,
        name: attachment.name,
        hostPath: attachment.hostPath,
        mimeType: attachment.mimeType ?? 'application/octet-stream',
        size: attachment.size ?? 0,
        dataUrl: null,
      }]
    : [])
}
