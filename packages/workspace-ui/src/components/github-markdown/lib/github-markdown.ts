import { unified } from 'unified'
import remarkParse from 'remark-parse'
import remarkGfm from 'remark-gfm'
import remarkRehype from 'remark-rehype'
import rehypeRaw from 'rehype-raw'
import rehypeSanitize, { defaultSchema } from 'rehype-sanitize'
import { visit } from 'unist-util-visit'
import { find, html } from 'property-information'
import type { PhrasingContent, Root as MarkdownRoot } from 'mdast'
import type { Element, Root, RootContent } from 'hast'
import { isGithubAttachment, isVideoFileLink, standaloneLocalVideoHref } from '../../../lib/githubMarkdown'
import type { MediaGalleryImage } from '../../media/lib/media-gallery'
import { isInlineTaskImageUrl } from '../../tasks/task-page/lib/task-image'
import { parsePersonMentionHref, type PersonMention } from '@solus/contracts/mentions'

export type MarkdownPolicy = 'remote' | 'local'
export type AlertKind = 'note' | 'tip' | 'important' | 'warning' | 'caution'

function githubAlerts() {
  return (tree: MarkdownRoot) => {
    visit(tree, 'blockquote', (node) => {
      const paragraph = node.children[0]
      if (paragraph?.type !== 'paragraph') return
      const first = paragraph.children[0]
      if (first?.type !== 'text') return
      const marker = /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\](?:\r?\n|$)/i.exec(first.value)
      if (!marker || (!marker[0].endsWith('\n') && paragraph.children.length > 1)) return
      first.value = first.value.slice(marker[0].length)
      if (!first.value) paragraph.children.shift()
      if (!paragraph.children.length) node.children.shift()
      node.data = { ...node.data, hProperties: { dataAlert: marker[1].toLowerCase() } }
    })
  }
}

function hardLineBreaks() {
  return (tree: MarkdownRoot) => {
    visit(tree, 'text', (node, index, parent) => {
      if (!parent || index === undefined || !/[\r\n]/.test(node.value)) return
      const replacement: PhrasingContent[] = []
      node.value.split(/\r?\n|\r/).forEach((value, line) => {
        if (line > 0) replacement.push({ type: 'break' })
        if (value) replacement.push({ type: 'text', value })
      })
      const siblings = parent.children as PhrasingContent[]
      siblings.splice(index, 1, ...replacement)
      return index + replacement.length
    })
  }
}

function processor(policy: MarkdownPolicy, lineBreaks: boolean) {
  const protocols = policy === 'local'
    ? {
        ...defaultSchema.protocols,
        href: [...(defaultSchema.protocols?.href ?? []), 'plan', 'work', 'pr', 'session', 'task', 'file', 'asset', 'person'],
        src: [...(defaultSchema.protocols?.src ?? []), 'asset', 'file', 'data'],
      }
    : defaultSchema.protocols
  return unified()
    .use(remarkParse)
    .use(remarkGfm)
    .use(githubAlerts)
    .use(lineBreaks ? [hardLineBreaks] : [])
    .use(remarkRehype, { allowDangerousHtml: true })
    .use(rehypeRaw)
    .use(rehypeSanitize, {
      ...defaultSchema,
      protocols,
      tagNames: [...(defaultSchema.tagNames ?? []), 'video'],
      attributes: {
        ...defaultSchema.attributes,
        video: ['src'],
        source: [...(defaultSchema.attributes?.source ?? []), 'src'],
        blockquote: [...(defaultSchema.attributes?.blockquote ?? []), ['dataAlert', 'note', 'tip', 'important', 'warning', 'caution']],
      },
    })
}

const processors = {
  remote: { joined: processor('remote', false), broken: processor('remote', true) },
  local: { joined: processor('local', false), broken: processor('local', true) },
}

export function parseGithubMarkdown(source: string, policy: MarkdownPolicy = 'remote', lineBreaks = false, baseUrl?: string): Root {
  const parser = processors[policy][lineBreaks ? 'broken' : 'joined']
  const tree = parser.runSync(parser.parse(source))
  visit(tree, 'element', (node) => {
    if (baseUrl && node.properties.href) node.properties.href = URL.parse(String(node.properties.href), baseUrl)?.href
    const src = node.properties.src
    if (typeof src !== 'string') return
    if (/^\s*data:/i.test(src) && !isInlineTaskImageUrl(src)) delete node.properties.src
    else if (policy === 'remote') node.properties.src = URL.parse(src, baseUrl?.replace('/blob/HEAD/', '/raw/HEAD/') ?? 'https://github.com/')?.href
  })
  markVideos(tree, policy)
  if (policy === 'remote') {
    markMentions(tree)
    if (lineBreaks) groupImages(tree)
  }
  return tree
}

function imageGap(node: RootContent): boolean {
  return node.type === 'text' ? !node.value.trim() : node.type === 'element' && node.tagName === 'br'
}

function imageBlock(node: RootContent): Element[] | null {
  if (node.type !== 'element') return null
  if (node.tagName === 'img' && node.properties.src) return [node]
  if (node.tagName !== 'p') return null
  const images: Element[] = []
  for (const child of node.children) {
    if (imageGap(child)) continue
    if (child.type !== 'element' || child.tagName !== 'img' || !child.properties.src) return null
    images.push(child)
  }
  return images.length ? images : null
}

function groupImages(parent: Root | Element): void {
  const nodes = parent.children
  for (let index = 0; index < nodes.length; index++) {
    const node = nodes[index]
    const images = imageBlock(node)
    if (!images) {
      if (node.type === 'element' && ['p', 'div', 'details', 'blockquote', 'li'].includes(node.tagName)) groupImages(node)
      continue
    }
    let end = index + 1
    for (let next = end; next < nodes.length; next++) {
      if (imageGap(nodes[next])) continue
      const more = imageBlock(nodes[next])
      if (!more) break
      images.push(...more)
      end = next + 1
    }
    if (images.length === 1 && parent.type === 'element' && parent.tagName === 'p') continue
    nodes.splice(index, end - index, { type: 'element', tagName: 'image-set', properties: {}, children: images })
  }
}

const VIDEO_OPAQUE = new Set(['code', 'pre', 'a'])

function videoElement(src: string): Element {
  return { type: 'element', tagName: 'video', properties: { src }, children: [] }
}

function videoTagSource(video: Element, policy: MarkdownPolicy): string {
  const sources = [video, ...video.children.filter((child) => child.type === 'element' && child.tagName === 'source')]
  for (const source of sources) {
    const src = source.type === 'element' ? String(source.properties.src ?? '') : ''
    if (policy === 'local' ? src : /^https?:\/\//i.test(src)) return src
  }
  return ''
}

function startsLine(previous: RootContent[]): boolean {
  for (const node of previous.toReversed()) {
    if (node.type !== 'text') return node.type === 'element' && (node.tagName === 'br' || node.tagName === 'video')
    if (/[\r\n]\s*$/.test(node.value)) return true
    if (node.value.trim()) return false
  }
  return true
}

function endsLine(next: RootContent[]): boolean {
  for (const node of next) {
    if (node.type !== 'text') return node.type === 'element' && (node.tagName === 'br' || node.tagName === 'video')
    if (/^\s*[\r\n]/.test(node.value)) return true
    if (node.value.trim()) return false
  }
  return true
}

function videoSourceOf(node: Element, siblings: RootContent[], index: number, policy: MarkdownPolicy): string {
  if (node.tagName === 'video') return videoTagSource(node, policy)
  if (node.tagName === 'img') {
    const src = String(node.properties.src ?? '')
    return isVideoFileLink(src) ? src : ''
  }
  if (node.tagName !== 'a') return ''
  const href = String(node.properties.href ?? '')
  const isBareLink = nodeText(node) === href && (isVideoFileLink(href) || isGithubAttachment(href))
  return isBareLink && startsLine(siblings.slice(0, index)) && endsLine(siblings.slice(index + 1)) ? href : ''
}

function splitAroundVideos(paragraph: Element): Element[] {
  const blocks: Element[] = []
  let line: Element['children'] = []
  const isGap = (node: RootContent) =>
    node.type === 'text' ? !node.value.trim() : node.type === 'element' && node.tagName === 'br'
  const endLine = () => {
    const first = line.findIndex((node) => !isGap(node))
    const last = line.findLastIndex((node) => !isGap(node))
    if (first !== -1) blocks.push({ ...paragraph, children: line.slice(first, last + 1) })
    line = []
  }
  for (const child of paragraph.children) {
    if (child.type === 'element' && child.tagName === 'video') {
      endLine()
      blocks.push(child)
    } else line.push(child)
  }
  endLine()
  return blocks
}

function linkedVideoText(value: string): Element['children'] | null {
  const match = /^[ \t]*(https?:\/\/\S+)[ \t]*$/m.exec(value)
  if (!match || !(isVideoFileLink(match[1]) || isGithubAttachment(match[1]))) return null
  const start = match.index + match[0].indexOf(match[1])
  return [
    { type: 'text', value: value.slice(0, start) },
    { type: 'element', tagName: 'a', properties: { href: match[1] }, children: [{ type: 'text', value: match[1] }] },
    { type: 'text', value: value.slice(start + match[1].length) },
  ]
}

function markVideos(parent: Root | Element, policy: MarkdownPolicy): void {
  for (let index = 0; index < parent.children.length; index++) {
    const child = parent.children[index]
    if (child.type === 'text') {
      const linked = linkedVideoText(child.value)
      if (linked) parent.children.splice(index, 1, ...linked)
      continue
    }
    if (child.type !== 'element') continue
    const src = videoSourceOf(child, parent.children, index, policy)
    if (src) {
      parent.children[index] = videoElement(src)
      continue
    }
    if (child.tagName === 'video') {
      parent.children.splice(index, 1, ...child.children)
      index--
      continue
    }
    if (VIDEO_OPAQUE.has(child.tagName)) continue
    markVideos(child, policy)
    if (child.tagName !== 'p' || !child.children.some((node) => node.type === 'element' && node.tagName === 'video')) continue
    const blocks = splitAroundVideos(child)
    parent.children.splice(index, 1, ...blocks)
    index += blocks.length - 1
  }
}

const MENTION = /(^|[^\w@/`])@([A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?(?:\/[\w.-]+)?)(?![\w@])/g

const MENTION_OPAQUE = new Set(['a', 'code', 'pre', 'kbd', 'script', 'style'])

function markMentions(parent: Root | Element): void {
  for (let index = 0; index < parent.children.length; index++) {
    const child = parent.children[index]
    if (child.type === 'element') {
      if (!MENTION_OPAQUE.has(child.tagName)) markMentions(child)
      continue
    }
    if (child.type !== 'text' || !child.value.includes('@')) continue
    const parts: RootContent[] = []
    let last = 0
    for (const match of child.value.matchAll(MENTION)) {
      const start = match.index + match[1].length
      if (start > last) parts.push({ type: 'text', value: child.value.slice(last, start) })
      parts.push({
        type: 'element',
        tagName: 'span',
        properties: { className: ['markdown-mention'] },
        children: [{ type: 'text', value: `@${match[2]}` }],
      })
      last = start + 1 + match[2].length
    }
    if (parts.length === 0) continue
    if (last < child.value.length) parts.push({ type: 'text', value: child.value.slice(last) })
    parent.children.splice(index, 1, ...(parts as typeof parent.children))
    index += parts.length - 1
  }
}

export function elementAttributes(node: Element): Record<string, string | number | boolean> {
  const attributes: Record<string, string | number | boolean> = {}
  for (const [name, value] of Object.entries(node.properties)) {
    if (value === null || value === undefined) continue
    const info = find(html, name)
    attributes[info.attribute] = Array.isArray(value) ? value.join(info.commaSeparated ? ', ' : ' ') : value
  }
  return attributes
}

export function alertKind(node: Element): AlertKind | null {
  const value = node.properties.dataAlert
  return node.tagName === 'blockquote' && (value === 'note' || value === 'tip' || value === 'important' || value === 'warning' || value === 'caution') ? value : null
}

export function nodeText(node: RootContent): string {
  if (node.type === 'text') return node.value
  return node.type === 'element' ? node.children.map(nodeText).join('') : ''
}

export function personMentionOf(node: Element): PersonMention | null {
  const href = String(node.properties.href ?? '')
  return node.tagName === 'a' && href.startsWith('person:')
    ? parsePersonMentionHref(href, nodeText(node))
    : null
}

export function paragraphLocalVideoSource(node: Element): string {
  if (node.tagName !== 'p' || node.children.length !== 1) return ''
  const child = node.children[0]
  return child.type === 'text' ? standaloneLocalVideoHref(child.value) ?? '' : ''
}

export function fencedCode(node: Element): { text: string; lang: string } | null {
  if (node.tagName !== 'pre' || node.children.length !== 1) return null
  const code = node.children[0]
  if (code.type !== 'element' || code.tagName !== 'code') return null
  const classes = code.properties.className
  const language = Array.isArray(classes) ? classes.find((name) => String(name).startsWith('language-')) : undefined
  return { text: nodeText(code), lang: language ? String(language).slice('language-'.length) : '' }
}

export function mermaidFenceSource(node: Element): string | null {
  const fence = fencedCode(node)
  return fence?.lang === 'mermaid' ? fence.text : null
}

export function taskCheckbox(node: Element): Element | undefined {
  if (node.tagName !== 'li') return
  const first = node.children[0]
  const candidate = first?.type === 'element' && first.tagName === 'p' ? first.children[0] : first
  return candidate?.type === 'element' && candidate.tagName === 'input' && candidate.properties.type === 'checkbox' ? candidate : undefined
}

export const voidElements = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr'])

export function galleryImages(parent: Root | Element): MediaGalleryImage[] {
  return parent.children.flatMap((node) => {
    if (node.type !== 'element' || node.tagName === 'a') return []
    if (node.tagName !== 'img') return galleryImages(node)
    const href = String(node.properties.src ?? '')
    return href ? [{ href, name: String(node.properties.alt ?? '') }] : []
  })
}
