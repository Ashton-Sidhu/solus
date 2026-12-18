import { realpath, stat } from 'node:fs/promises'
import { replyImages } from '@solus/client-core/reply-images'
import { isAbsoluteHostPath, isWindowsHostPath } from '@solus/contracts/host-path'
import { mediaTypeFor } from '@solus/contracts/media-types'
import type { ReplyImageSize, WireSessionLoadMessage } from '@solus/contracts/session-history'
import { imageFrame } from '../assets/assets'
import { startsAtHome } from '../../files/host-path'
import { resolvePreviewPath } from '../../files/file-preview'

type PixelSize = Pick<ReplyImageSize, 'width' | 'height'>

const MAX_IMAGES_PER_PAGE = 64
const MAX_CACHED_SIZES = 512
const cachedSizes = new Map<string, PixelSize | null>()

function localPathOf(src: string, root: string | undefined): string | null {
  const trimmed = src.trim()
  if (/^file:/i.test(trimmed)) {
    try { return decodeURIComponent(new URL(trimmed).pathname) } catch { return null }
  }
  if (!trimmed || trimmed.startsWith('//') || (/^[a-z][a-z0-9+.-]*:/i.test(trimmed) && !isWindowsHostPath(trimmed))) return null
  let path: string
  try { path = decodeURIComponent(trimmed.split(/[?#]/, 1)[0]!) } catch { return null }
  if (!isAbsoluteHostPath(path) && !startsAtHome(path) && !root) return null
  return resolvePreviewPath(path, root)
}

function remember(key: string, size: PixelSize | null): void {
  cachedSizes.delete(key)
  cachedSizes.set(key, size)
  if (cachedSizes.size <= MAX_CACHED_SIZES) return
  const oldest = cachedSizes.keys().next().value
  if (oldest !== undefined) cachedSizes.delete(oldest)
}

async function pixelSizeOf(path: string): Promise<PixelSize | null> {
  const target = await realpath(path).catch(() => null)
  const file = target ? await stat(target).catch(() => null) : null
  const mime = target ? mediaTypeFor(target)?.mime : undefined
  if (!target || !file?.isFile() || !mime?.startsWith('image/')) return null
  const key = `${target}\0${file.mtimeMs}\0${file.size}`
  const cached = cachedSizes.get(key)
  if (cached !== undefined) return cached
  const size = (await imageFrame(target, mime)).imageDimensions ?? null
  remember(key, size)
  return size
}

export async function withReplyImageSizes(messages: WireSessionLoadMessage[], projectPath: string | undefined): Promise<WireSessionLoadMessage[]> {
  const root = projectPath && projectPath !== '~' ? resolvePreviewPath(projectPath, undefined) : undefined
  let budget = MAX_IMAGES_PER_PAGE
  const wanted = new Map<number, Array<{ src: string; path: string }>>()
  for (let index = messages.length - 1; index >= 0 && budget > 0; index--) {
    const row = messages[index]!
    if (row.role !== 'assistant' || !row.content.includes('![')) continue
    const images = replyImages(row.content).flatMap(({ href }) => {
      const path = budget > 0 ? localPathOf(href, root) : null
      if (!path) return []
      budget--
      return [{ src: href, path }]
    })
    if (images.length) wanted.set(index, images)
  }
  if (!wanted.size) return messages
  return Promise.all(messages.map(async (row, index) => {
    const images = wanted.get(index)
    if (!images) return row
    const sizes = (await Promise.all(images.map(async ({ src, path }) => {
      const size = await pixelSizeOf(path).catch(() => null)
      return size ? [{ src, width: size.width, height: size.height }] : []
    }))).flat()
    return sizes.length > 0 ? { ...row, replyImageSizes: sizes } : row
  }))
}
