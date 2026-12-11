import { mediaTypeFor } from '@solus/contracts/media-types'
import { refsMatchHost, type ClipboardAttachmentRef } from '@solus/client-core/attachment-clipboard'
import type { UploadedAttachment } from './attachments'


export function refsOnHost(refs: readonly ClipboardAttachmentRef[], hostId: string): boolean {
  return refsMatchHost(refs, { hostId: hostId })
}

export function referencedAttachments(refs: readonly ClipboardAttachmentRef[], uuid: () => string): UploadedAttachment[] {
  return refs.map((ref) => ({
    id: uuid(),
    kind: ref.type,
    name: ref.name,
    hostPath: ref.hostPath,
    mimeType: ref.mimeType ?? mediaTypeFor(ref.name)?.mime ?? 'application/octet-stream',
    size: ref.size ?? 0,
    dataUrl: null,
  }))
}

