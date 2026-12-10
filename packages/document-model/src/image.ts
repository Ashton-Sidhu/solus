import { decodeHtmlEntities, encodeHtmlEntities, mergeAttributes, type JSONContent, type MarkdownToken } from '@tiptap/core'
import Image from '@tiptap/extension-image'

const MARKDOWN_IMAGE_LINE = /^!\[([^\]]*)\]\(([^\s)]+)(?:\s+"([^"]*)")?\)[ \t]*(?:\n|$)/
const HTML_IMAGE = /^<img((?:\s+[^\s"'<>/=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+))?)+)\s*\/?>/i
const HTML_LINK = /^<a((?:\s+[^\s"'<>/=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+))?)+)\s*>\s*/i
const HTML_LINK_END = /^\s*<\/a\s*>/i
const HTML_ATTRIBUTE = /([^\s"'<>/=]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g
const REST_OF_LINE = /^[ \t]*(?:\n|$)/

interface ImageToken {
  type: 'image' | 'inlineImage'
  raw: string
  text: string
  href: string
  title: string | null
  width?: string | null
  height?: string | null
  linkHref?: string
  linkTitle?: string | null
}

function htmlAttributes(source: string): Map<string, string> {
  return new Map([...source.matchAll(HTML_ATTRIBUTE)].map(([, name, double, single, bare]) => {
    const value = (double ?? single ?? bare).replace(/&(?:#39|apos);/g, "'")
    return [name.toLowerCase(), decodeHtmlEntities(value)]
  }))
}

function htmlImageToken(src: string): ImageToken | undefined {
  const match = HTML_IMAGE.exec(src)
  if (!match) return undefined
  const attributes = htmlAttributes(match[1])
  const href = attributes.get('src')
  if (!href) return undefined
  return {
    type: 'inlineImage',
    raw: match[0],
    text: attributes.get('alt') ?? '',
    href,
    title: attributes.get('title') ?? null,
    width: attributes.get('width') ?? null,
    height: attributes.get('height') ?? null,
  }
}

export function inlineHtmlImageToken(src: string): ImageToken | undefined {
  const opening = HTML_LINK.exec(src)
  if (!opening) return htmlImageToken(src)
  const attributes = htmlAttributes(opening[1])
  const href = attributes.get('href')
  const image = htmlImageToken(src.slice(opening[0].length))
  if (!href || !image) return undefined
  const closing = HTML_LINK_END.exec(src.slice(opening[0].length + image.raw.length))
  if (!closing) return undefined
  return { ...image, raw: opening[0] + image.raw + closing[0], linkHref: href, linkTitle: attributes.get('title') ?? null }
}

export function imageLineToken(src: string): ImageToken | undefined {
  const html = htmlImageToken(src)
  if (html) {
    const rest = REST_OF_LINE.exec(src.slice(html.raw.length))
    return rest ? { ...html, type: 'image', raw: html.raw + rest[0] } : undefined
  }
  const match = MARKDOWN_IMAGE_LINE.exec(src)
  if (!match) return undefined
  return { type: 'image', raw: match[0], text: match[1], href: match[2], title: match[3] ?? null }
}

function imageAttributes(token: MarkdownToken) {
  return {
    src: token.href,
    title: token.title ?? null,
    alt: token.text,
    width: token.width ?? null,
    height: token.height ?? null,
  }
}

function linkAround(element: HTMLElement): Element | null {
  return element.closest('a[href]')
}

function renderImage({ attrs }: JSONContent): string {
  const { src, alt, title, width, height } = attrs ?? {}
  const isUploadedAsset = /^asset:/i.test(src ?? '')
  if ((!width && !height) || isUploadedAsset) {
    return title ? `![${alt ?? ''}](${src ?? ''} "${title}")` : `![${alt ?? ''}](${src ?? ''})`
  }
  const attributes = Object.entries({ width, height, alt, title, src })
    .filter(([, value]) => value)
    .map(([name, value]) => `${name}="${encodeHtmlEntities(String(value)).replace(/"/g, '&quot;').replace(/\s*\n\s*/g, ' ')}"`)
  return `<img ${attributes.join(' ')} />`
}

export const DocumentImage = Image.extend({
  parseHTML: () => [{ tag: 'img[data-block-image][src]', priority: 60 }],
  renderHTML: ({ HTMLAttributes }) => ['img', mergeAttributes({ 'data-block-image': '' }, HTMLAttributes)],
  parseMarkdown: (token, helpers) => helpers.createNode('image', imageAttributes(token)),
  renderMarkdown: renderImage,
})

export const InlineImage = Image.extend({
  name: 'inlineImage',
  inline: true,
  group: 'inline',
  addAttributes() {
    return {
      ...this.parent?.(),
      linkHref: {
        default: null,
        parseHTML: (element) => linkAround(element)?.getAttribute('href') ?? null,
        renderHTML: () => ({}),
      },
      linkTitle: {
        default: null,
        parseHTML: (element) => linkAround(element)?.getAttribute('title') ?? null,
        renderHTML: () => ({}),
      },
    }
  },
  parseHTML: () => [{ tag: 'img[src]' }],
  renderHTML({ node, HTMLAttributes }) {
    const { linkHref, linkTitle } = node.attrs
    return linkHref ? ['a', { href: linkHref, title: linkTitle }, ['img', HTMLAttributes]] : ['img', HTMLAttributes]
  },
  addCommands: () => ({}),
  addInputRules: () => [],
  parseMarkdown: (token, helpers) => helpers.createNode('inlineImage', {
    ...imageAttributes(token),
    linkHref: token.linkHref ?? null,
    linkTitle: token.linkTitle ?? null,
  }),
  renderMarkdown(node) {
    const image = renderImage(node)
    const { linkHref, linkTitle } = node.attrs ?? {}
    if (!linkHref) return image
    return linkTitle ? `[${image}](${linkHref} "${linkTitle}")` : `[${image}](${linkHref})`
  },
})
