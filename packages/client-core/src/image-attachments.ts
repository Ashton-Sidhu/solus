import type { ImagePixelSize } from '@solus/contracts/image-size'

export const RESIZE_IMAGE_ATTACHMENTS_KEY = 'solus.resizeImageAttachments'
export const MAX_IMAGE_SOURCE_BYTES = 50 * 1024 * 1024
export const MAX_IMAGE_SOURCE_PIXELS = 64_000_000

export function fitImageAttachmentSize(size: ImagePixelSize, resize = true): ImagePixelSize | null {
  const longest = Math.max(size.width, size.height)
  if (!resize || longest <= 2000) return null
  return {
    width: Math.max(1, Math.round(size.width * 2000 / longest)),
    height: Math.max(1, Math.round(size.height * 2000 / longest)),
  }
}
