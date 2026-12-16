import { fitImageAttachmentSize, MAX_IMAGE_SOURCE_BYTES, MAX_IMAGE_SOURCE_PIXELS, RESIZE_IMAGE_ATTACHMENTS_KEY } from '@solus/client-core/image-attachments'
import { imagePixelSize } from '@solus/contracts/image-size'
import { MAX_ATTACHMENT_UPLOAD_BYTES } from '@solus/contracts/rpc'

export function resizeImagesEnabled(): boolean {
  try {
    return localStorage.getItem(RESIZE_IMAGE_ATTACHMENTS_KEY) !== 'false'
  } catch {
    return true
  }
}

export async function prepareImage(file: Blob): Promise<Blob> {
  if (!['image/jpeg', 'image/png', 'image/jpg'].includes(file.type)) return file
  const resize = resizeImagesEnabled()
  if ((!resize && file.size <= MAX_ATTACHMENT_UPLOAD_BYTES) || file.size > MAX_IMAGE_SOURCE_BYTES) return file
  const header = new Uint8Array(await file.slice(0, 256 * 1024).arrayBuffer())
  const dimensions = imagePixelSize(header)
  if (!dimensions || dimensions.width * dimensions.height > MAX_IMAGE_SOURCE_PIXELS) return file
  if (!fitImageAttachmentSize(dimensions, resize) && file.size <= MAX_ATTACHMENT_UPLOAD_BYTES) return file
  const bitmap = await createImageBitmap(file)
  try {
    const canvas = document.createElement('canvas')
    const context = canvas.getContext('2d')
    if (!context) throw new Error('Could not prepare the image.')
    const target = fitImageAttachmentSize(bitmap, resize) ?? bitmap
    let { width, height } = target
    for (let attempt = 0; attempt < 4; attempt++) {
      canvas.width = width
      canvas.height = height
      context.drawImage(bitmap, 0, 0, width, height)
      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, file.type === 'image/png' ? 'image/png' : 'image/jpeg', 0.9))
      if (blob && blob.size > 0 && blob.size <= MAX_ATTACHMENT_UPLOAD_BYTES) return blob
      const scale = blob?.size ? Math.sqrt(MAX_ATTACHMENT_UPLOAD_BYTES / blob.size) * 0.9 : 0.5
      width = Math.max(1, Math.floor(width * scale))
      height = Math.max(1, Math.floor(height * scale))
    }
    throw new Error('Could not fit the image within the 10 MB upload limit.')
  } finally {
    bitmap.close()
  }
}
