import { z } from 'zod'
import type { Attachment } from '@solus/contracts/types'

const REFERENCE_ATTRIBUTE = 'data-solus-attachments'
const REFERENCE_PATTERN = new RegExp(`${REFERENCE_ATTRIBUTE}="([^"]*)"`)

export interface ClipboardAttachmentRef {
  type: 'image' | 'file'
  name: string
  mimeType?: string
  size?: number
  hostPath: string
  hostServerId: string
  hostInstallationId?: string
}

export function clipboardAttachmentRefs(
  attachments: readonly Attachment[],
  hostPathOf: (attachment: Attachment) => string | null,
  serverIdOf: (attachment: Attachment) => string,
  installationIdOf: (serverId: string) => string | null,
): ClipboardAttachmentRef[] {
  return attachments.flatMap((attachment) => {
    if (attachment.type === 'design-selection') return []
    const hostPath = hostPathOf(attachment)
    if (!hostPath) return []
    const ref: ClipboardAttachmentRef = {
      type: attachment.type,
      name: attachment.name,
      hostPath,
      hostServerId: serverIdOf(attachment),
    }
    const installationId = installationIdOf(ref.hostServerId)
    if (installationId) ref.hostInstallationId = installationId
    if (attachment.mimeType) ref.mimeType = attachment.mimeType
    if (attachment.size !== undefined) ref.size = attachment.size
    return [ref]
  })
}

export function attachmentClipboardHtml(refs: readonly ClipboardAttachmentRef[], label: string): string {
  const encoded = encodeURIComponent(JSON.stringify(refs))
  const text = label.replace(/[&<>"]/g, (character) => `&#${character.charCodeAt(0)};`)
  return `<span ${REFERENCE_ATTRIBUTE}="${encoded}">${text}</span>`
}

const clipboardRefSchema = z.object({
  type: z.enum(['image', 'file']),
  name: z.string(),
  mimeType: z.string().optional(),
  size: z.number().optional(),
  hostPath: z.string().min(1),
  hostServerId: z.string().min(1),
  hostInstallationId: z.string().min(1).optional(),
})
const clipboardRefsSchema = z.array(clipboardRefSchema).min(1)

export function parseAttachmentClipboardHtml(html: string): ClipboardAttachmentRef[] | null {
  const match = REFERENCE_PATTERN.exec(html)
  if (!match) return null
  try {
    const parsed = clipboardRefsSchema.safeParse(JSON.parse(decodeURIComponent(match[1]!)))
    return parsed.success ? parsed.data : null
  } catch {
    return null
  }
}

export interface PasteTargetHost {
  serverId?: string
  installationId: string | null
}

export function refsMatchHost(refs: readonly ClipboardAttachmentRef[], host: PasteTargetHost): boolean {
  return refs.every((ref) => ref.hostInstallationId && host.installationId
    ? ref.hostInstallationId === host.installationId
    : host.serverId !== undefined && ref.hostServerId === host.serverId)
}
