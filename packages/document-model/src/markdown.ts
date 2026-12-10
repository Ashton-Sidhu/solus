import { Marked, Tokenizer } from 'marked'
import { MarkdownManager } from '@tiptap/markdown'
import type { JSONContent } from '@tiptap/core'
import { imageLineToken, inlineHtmlImageToken } from './image'
import { documentExtensions } from './schema'

type TiptapMarked = NonNullable<NonNullable<ConstructorParameters<typeof MarkdownManager>[0]>['marked']>

const SOFT_WRAP = /[ \t]*\n[ \t]*/g

export function boldTextInCodeSpan(text: string): string | null {
  const marker = text.startsWith('**') && text.endsWith('**') ? '**'
    : text.startsWith('__') && text.endsWith('__') ? '__'
    : null
  if (!marker) return null

  const content = text.slice(2, -2)
  if (!content || content.trim() !== content || content.startsWith(marker[0]) || content.endsWith(marker[0]) || content.includes(marker)) return null
  return content
}

export function createMarkdownParser(): TiptapMarked {
  const parser = new Marked()
  parser.use({
    extensions: [{
      name: 'boldCodeSpan',
      level: 'inline',
      start: (src) => src.indexOf('`'),
      tokenizer(src) {
        const match = /^(`+)([\s\S]*?)\1(?!`)/.exec(src)
        if (!match) return
        const boldText = boldTextInCodeSpan(match[2])
        if (boldText === null) return
        return { type: 'strong', raw: match[0], text: boldText, tokens: [{ type: 'text', raw: boldText, text: boldText }] }
      },
    }, {
      name: 'htmlLineBreak',
      level: 'inline',
      start: (src) => src.search(/<br\s*\/?>/i),
      tokenizer(src) {
        const match = /^<br\s*\/?>/i.exec(src)
        if (!match) return
        return { type: 'br', raw: match[0] }
      },
    }, {
      name: 'inlineImage',
      level: 'inline',
      start: (src) => src.search(/!\[|\[(?:!\[|<img\s)/i),
      tokenizer(src) {
        const { options: { tokenizer }, tokens } = this.lexer
        if (!tokenizer || !/^(?:!\[|\[(?:!\[|<img\s))/i.test(src)) return
        const token = Tokenizer.prototype.link.call(tokenizer, src) ?? Tokenizer.prototype.reflink.call(tokenizer, src, tokens.links)
        if (token?.type === 'image') return { ...token, type: 'inlineImage' }
        if (token?.type !== 'link' || token.tokens?.length !== 1 || token.tokens[0].type !== 'inlineImage') return
        return { ...token.tokens[0], raw: token.raw, linkHref: token.href, linkTitle: token.title ?? null }
      },
    }, {
      name: 'inlineHtmlImage',
      level: 'inline',
      start: (src) => src.search(/<(?:img|a)\s/i),
      tokenizer: inlineHtmlImageToken,
    }, {
      name: 'imageLine',
      level: 'block',
      start: (src) => src.search(/(?<=\n)(?:!\[|<img\s)/i),
      tokenizer(src, tokens) {
        const image = imageLineToken(src)
        const startsListItem = tokens.length === 0 && !this.lexer.state.top
        if (!image || !startsListItem) return image
        return { type: 'paragraph', raw: image.raw, text: image.raw, tokens: [{ ...image, type: 'inlineImage' }] }
      },
    }],
    tokenizer: {
      inlineText(src) {
        const token = Tokenizer.prototype.inlineText.call(this, src)
        if (token) token.text = token.text.replace(SOFT_WRAP, ' ')
        return token
      },
    },
  })
  // @ts-expect-error Tiptap types this option with its own nested copy of marked.
  return parser
}

let codec: MarkdownManager | null = null

function documentCodec(): MarkdownManager {
  codec ??= new MarkdownManager({ marked: createMarkdownParser(), extensions: documentExtensions() })
  return codec
}

export function parseDocumentMarkdown(markdown: string): JSONContent {
  return documentCodec().parse(markdown)
}

export function serializeDocumentMarkdown(doc: JSONContent): string {
  return documentCodec().serialize(doc)
}
