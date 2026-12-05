import type { Attachment, OutboundPromptState } from '@solus/contracts/types'
import { formatFileSize } from '../../files/lib/non-text-file'
import { attachmentLabel } from '../../../lib/attachment-label'

export interface UserMessageLayout {
  images: 'none' | 'lone' | 'collage'
  files: 'none' | 'chips' | 'cards'
  bubbleMeetsMedia: boolean
}

export function userMessageLayout(input: {
  hasText: boolean
  imageCount: number
  videoCount: number
  fileCount: number
}): UserMessageLayout {
  const images = input.imageCount === 0 ? 'none' : input.imageCount === 1 ? 'lone' : 'collage'
  const files = input.fileCount === 0 ? 'none' : input.hasText ? 'chips' : 'cards'
  return { images, files, bubbleMeetsMedia: input.hasText && input.imageCount + input.videoCount > 0 }
}


export interface CollageCell {
  spansRows: boolean
  spansColumns: boolean
}

export function collageCell(count: number, index: number): CollageCell {
  return {
    spansRows: count === 3 && index === 0,
    spansColumns: count > 3 && count % 2 === 1 && index === count - 1,
  }
}

export function fileTypeLabel(name: string): string {
  return /\.([a-z0-9]{1,8})$/i.exec(name)?.[1]?.toUpperCase() ?? 'File'
}

export function fileCardDetail(
  attachment: Pick<Attachment, 'type' | 'name' | 'size'>,
  deliveryState: 'sent' | OutboundPromptState,
): string {
  if (deliveryState === 'steering' || deliveryState === 'queueing') return 'Sending…'
  const label = attachmentLabel(attachment)
  const type = label === attachment.name ? fileTypeLabel(attachment.name) : 'Text'
  return attachment.size ? `${type} · ${formatFileSize(attachment.size)}` : type
}
