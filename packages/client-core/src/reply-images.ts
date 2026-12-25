import type { Root, RootContent } from 'mdast'
import { unified } from 'unified'
import remarkParse from 'remark-parse'
import { hostPathBaseName } from '@solus/contracts/host-path'
import { mediaTypeFor } from '@solus/contracts/media-types'
import type { ToolResultImage } from '@solus/contracts/types'

export interface ReplyImage {
  href: string
  label: string
  format: string
}

const parser = unified().use(remarkParse)

export function replyImage(href: string, alt = ''): ReplyImage {
  const dataFormat = /^data:image\/([^;,]+)/i.exec(href)?.[1]
  if (dataFormat) return { href, label: alt || 'Image', format: dataFormat.toUpperCase() }
  const path = href.split(/[?#]/, 1)[0]
  let name = hostPathBaseName(path)
  try { name = decodeURIComponent(name) } catch {}
  return { href, label: name || alt || 'Image', format: mediaTypeFor(path)?.mime.split('/')[1]?.toUpperCase() ?? 'IMAGE' }
}

export function toolResultImages(images: readonly ToolResultImage[] | undefined): ReplyImage[] {
  const distinct = new Map(images?.map((image) => [image.assetId, image]))
  return [...distinct.values()].map((image, index) => ({
    href: `asset://${image.assetId}`,
    label: `Tool image ${index + 1}`,
    format: image.mimeType.split('/')[1]?.toUpperCase() ?? 'IMAGE',
  }))
}

interface ImageReference {
  image: ReplyImage
  alt: string
  isEmbed: boolean
}

function imageReferences(markdown: string): ImageReference[] {
  if (!markdown.includes('![') && !/\.(?:png|jpe?g|jfif|gif|webp|avif|bmp|ico|svg)\b/i.test(markdown)) return []
  const single = /^!\[([\p{L}\p{N} .,-]*)\]\(([a-zA-Z0-9_./:%+,=;-]+)\)$/u.exec(markdown)
  if (single) {
    const [, alt, href] = single
    if (mediaTypeFor(href)?.kind === 'video') return []
    return [{ image: replyImage(href, alt), alt, isEmbed: true }]
  }
  const root = parser.parse(markdown)
  const definitions = new Map<string, string>()
  const visit = (node: Root | RootContent, fn: (node: Root | RootContent) => void) => {
    fn(node)
    if ('children' in node) for (const child of node.children) visit(child, fn)
  }
  visit(root, (node) => {
    if (node.type === 'definition') definitions.set(node.identifier, node.url)
  })
  const images: ImageReference[] = []
  visit(root, (node) => {
    collectSpacedImages(node, markdown, images)
    const reference = imageReference(node, definitions)
    if (!reference) return
    images.push({ image: replyImage(reference.href, reference.alt), alt: reference.alt, isEmbed: node.type === 'image' || node.type === 'imageReference' })
  })
  return images
}

export function replyImages(markdown: string): ReplyImage[] {
  const seen = new Set<string>()
  return imageReferences(markdown).flatMap(({ image }) => {
    if (seen.has(image.href)) return []
    seen.add(image.href)
    return [image]
  })
}

export function embeddedReplyImages(markdown: string): { href: string; name: string }[] {
  const names = new Map<string, string>()
  for (const { image, alt, isEmbed } of imageReferences(markdown)) {
    if (isEmbed && !names.has(image.href)) names.set(image.href, alt || image.label)
  }
  return [...names].map(([href, name]) => ({ href, name }))
}

function imageReference(node: Root | RootContent, definitions: ReadonlyMap<string, string>): { href: string; alt: string } | null {
  let href: string | undefined
  if (node.type === 'image' || node.type === 'link') href = node.url
  else if (node.type === 'imageReference' || node.type === 'linkReference') href = definitions.get(node.identifier)
  if (!href) return null
  const kind = mediaTypeFor(href.split(/[?#]/, 1)[0])?.kind
  const embed = node.type === 'image' || node.type === 'imageReference'
  if (kind === 'video' || (!embed && kind !== 'image')) return null
  return { href, alt: 'alt' in node ? node.alt ?? '' : '' }
}

function collectSpacedImages(node: Root | RootContent, markdown: string, images: ImageReference[]): void {
  if (node.type !== 'text') return
  const offset = node.position?.start.offset
  if (offset === undefined) return
  const raw = markdown.slice(offset, node.position?.end.offset)
  for (const match of raw.matchAll(/!\[([^\]\n]*)\]\(((?:\/|file:)[^\n()]*?)(?:\s+"([^"\n]*)")?\)/g)) {
    const href = match[2].trim()
    if (mediaTypeFor(href)?.kind === 'video') continue
    images.push({ image: replyImage(href, match[1]), alt: match[1], isEmbed: true })
  }
}

type ReplyImageMessage = { content: string } | { text: string }
const cache = new WeakMap<ReplyImageMessage, { source: string; result: ReplyImage[] }>()

export function messageReplyImages(message: ReplyImageMessage): ReplyImage[] {
  const source = 'content' in message ? message.content : message.text
  const prior = cache.get(message)
  if (prior?.source === source) return prior.result
  const result = replyImages(source)
  cache.set(message, { source, result })
  return result
}
