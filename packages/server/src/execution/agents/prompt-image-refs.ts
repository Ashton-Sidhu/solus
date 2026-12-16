import { readFile, realpath } from 'fs/promises'
import { resolve } from 'path'
import { MAX_ATTACHMENT_UPLOAD_BYTES } from '@solus/contracts/rpc'
import type { PromptImageRef, PromptOptions } from '@solus/contracts/types'
import { attachmentsRoot } from '../../data/assets/attachment-store'
import { isInsideRoot } from '../../paths'

async function readRef(ref: PromptImageRef, root: string): Promise<{ mimeType: string; dataUrl: string }> {
  if (!/^image\/[a-z0-9.+-]+$/i.test(ref.mimeType)) {
    throw new Error('The attachment MIME type is invalid.')
  }
  let target: string
  let allowedRoot: string
  try {
    target = await realpath(resolve(ref.hostPath))
    allowedRoot = await realpath(root)
  } catch {
    throw new Error('The attached image is no longer available.')
  }
  if (!isInsideRoot(allowedRoot, target)) {
    throw new Error('The attached image is outside this host\'s attachment store.')
  }
  const bytes = await readFile(target).catch(() => {
    throw new Error('The attached image is no longer available.')
  })
  if (bytes.length > MAX_ATTACHMENT_UPLOAD_BYTES) {
    throw new Error('Attachments can be up to 10 MB each.')
  }
  return { mimeType: ref.mimeType, dataUrl: `data:${ref.mimeType};base64,${bytes.toString('base64')}` }
}

export async function resolvePromptImages(
  options: Pick<PromptOptions, 'imageAttachments' | 'imageAttachmentRefs'>,
  attachmentsDir?: string,
): Promise<PromptOptions['imageAttachments']> {
  const refs = options.imageAttachmentRefs
  let images = options.imageAttachments
  if (refs?.length) {
    const root = attachmentsDir ?? attachmentsRoot()
    const resolved = await Promise.all(refs.map((ref) => readRef(ref, root)))
    images = [...(images ?? []), ...resolved]
  }
  if (!images?.some((image) => image.mimeType === 'image/apng')) return images
  return images.map((image) => image.mimeType === 'image/apng'
    ? { mimeType: 'image/png', dataUrl: image.dataUrl.replace(/^data:image\/apng;/i, 'data:image/png;') }
    : image)
}
