import { mediaTypeFor } from '@solus/contracts/media-types'
import { refsMatchHost, type ClipboardAttachmentRef } from '@solus/client-core/attachment-clipboard'
import type { UploadedAttachment } from './attachments'


export function refsOnHost(refs: readonly ClipboardAttachmentRef[], hostId: string): boolean {
  return refsMatchHost(refs, { installationId: hostId })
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

export function withoutPastedText(draft: string, pasted: string): string {
  const index = draft.lastIndexOf(pasted)
  return index < 0 ? draft : draft.slice(0, index) + draft.slice(index + pasted.length)
}
