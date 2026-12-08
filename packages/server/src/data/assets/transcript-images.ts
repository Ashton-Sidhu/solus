import { createHash, randomBytes } from 'crypto'
import { existsSync, mkdirSync, renameSync, unlinkSync, writeFileSync } from 'fs'
import { dirname, join } from 'path'
import { z } from 'zod'
import type { PromptImageRef, ToolResultImage } from '@solus/contracts/types'
import type { SessionLoadMessage } from '@solus/contracts/session-history'
import { imagePixelSize } from '@solus/contracts/image-size'
import { rasterImageMimeOf } from './assets'
import { storedAssetPath } from './asset-paths'


export const MAX_TOOL_RESULT_IMAGES = 8
export const MAX_TRANSCRIPT_IMAGE_BYTES = 10 * 1024 * 1024

const EXTENSION_BY_MIME = new Map<string, string>([
  ['image/png', 'png'],
  ['image/jpeg', 'jpg'],
  ['image/gif', 'gif'],
  ['image/webp', 'webp'],
])

interface InlineImage {
  mimeType: string
  base64: string
}

const DATA_URL = /^data:(image\/[a-z0-9.+-]+);base64,([a-z0-9+/=]*)$/i

const imagePartSchema = z.union([
  z.object({
    type: z.literal('image'),
    source: z.object({ type: z.literal('base64'), media_type: z.string(), data: z.string() }),
  }),
  z.object({ type: z.literal('image'), data: z.string(), mimeType: z.string() }),
  z.object({ type: z.literal('inputImage'), imageUrl: z.string() }),
])

function inlineImageOf<Part>(part: Part): InlineImage | null {
  const parsed = imagePartSchema.safeParse(part)
  if (!parsed.success) return null
  const image = parsed.data
  if ('source' in image) return { mimeType: image.source.media_type, base64: image.source.data }
  if ('data' in image) return { mimeType: image.mimeType, base64: image.data }
  return inlineImageOfDataUrl(image.imageUrl)
}

function inlineImageOfDataUrl(dataUrl: string): InlineImage | null {
  const match = DATA_URL.exec(dataUrl)
  return match ? { mimeType: match[1], base64: match[2] } : null
}

function storeInlineImage(image: InlineImage, assetsDir?: string): ToolResultImage | null {
  if (image.base64.length > Math.ceil(MAX_TRANSCRIPT_IMAGE_BYTES / 3) * 4) return null
  const bytes = Buffer.from(image.base64, 'base64')
  if (bytes.length === 0 || bytes.length > MAX_TRANSCRIPT_IMAGE_BYTES) return null
  const mimeType = rasterImageMimeOf(bytes)
  const extension = mimeType ? EXTENSION_BY_MIME.get(mimeType) : undefined
  if (!mimeType || !extension) return null
  const assetId = `${createHash('sha256').update(bytes).digest('hex')}.${extension}`
  const target = storedAssetPath(assetId, assetsDir)
  if (!existsSync(target)) {
    mkdirSync(dirname(target), { recursive: true })
    const temporary = join(dirname(target), `.${assetId}.${randomBytes(6).toString('hex')}.tmp`)
    try {
      writeFileSync(temporary, bytes, { flag: 'wx', mode: 0o600 })
      try {
        renameSync(temporary, target)
      } catch (error) {
        if (!existsSync(target)) throw error
      }
    } finally {
      try { unlinkSync(temporary) } catch {}
    }
  }
  const ref: ToolResultImage = { assetId, mimeType }
  const size = imagePixelSize(bytes)
  if (size) {
    ref.width = size.width
    ref.height = size.height
  }
  return ref
}

export function storeToolResultImages<Parts>(parts: Parts, assetsDir?: string): ToolResultImage[] | undefined {
  if (!Array.isArray(parts)) return undefined
  const images: ToolResultImage[] = []
  for (const part of parts) {
    if (images.length >= MAX_TOOL_RESULT_IMAGES) break
    const inline = inlineImageOf(part)
    if (!inline) continue
    try {
      const stored = storeInlineImage(inline, assetsDir)
      if (stored) images.push(stored)
    } catch {}
  }
  return images.length ? images : undefined
}

export function withoutImageBytes<Parts>(parts: Parts): Parts | Array<{ type: 'image'; mimeType: string }> {
  if (!Array.isArray(parts)) return parts
  return parts.map((part) => {
    const inline = inlineImageOf(part)
    return inline ? { type: 'image' as const, mimeType: inline.mimeType } : part
  })
}

export function storePromptImages<Message extends Pick<SessionLoadMessage, 'role' | 'imageAttachments' | 'imageAttachmentRefs'>>(
  messages: Message[],
  assetsDir?: string,
): Message[] {
  for (const message of messages) {
    if (message.role !== 'user' || !message.imageAttachments?.length) continue
    const inline: NonNullable<SessionLoadMessage['imageAttachments']> = []
    const refs: PromptImageRef[] = [...message.imageAttachmentRefs ?? []]
    for (const attachment of message.imageAttachments) {
      const image = inlineImageOfDataUrl(attachment.dataUrl)
      let stored: ToolResultImage | null = null
      try {
        stored = image ? storeInlineImage(image, assetsDir) : null
      } catch {}
      if (stored) refs.push({ mimeType: stored.mimeType, hostPath: storedAssetPath(stored.assetId, assetsDir), width: stored.width, height: stored.height })
      else inline.push(attachment)
    }
    message.imageAttachments = inline.length ? inline : undefined
    message.imageAttachmentRefs = refs.length ? refs : undefined
  }
  return messages
}
