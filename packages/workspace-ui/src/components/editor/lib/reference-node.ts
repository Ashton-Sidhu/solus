import { Node, mergeAttributes } from '@tiptap/core'
import { referenceCopyText, serializeReferenceToken, type ReferenceToken } from '../reference-tokens'
import { REFERENCE_ATTRIBUTE } from '../reference-clipboard'
import { tokenClassName, type IconArray, type TokenVariant } from '../tokenStyle'

export interface ReferenceNodeSpec<Attrs extends object> {
  name: string
  scheme: string
  dataAttr: string
  attrs: { [K in keyof Attrs]: { default: Attrs[K] | null } }
  fromUrl: (url: URL, label: string) => Attrs
  toToken: (attrs: Partial<Attrs>) => ReferenceToken
  idOf: (attrs: Attrs) => string | number
  label: (attrs: Attrs) => string
  variant: (attrs: Attrs) => TokenVariant
  icon: (attrs: Attrs) => IconArray
}

function linkPattern(scheme: string, anchored: boolean): RegExp {
  const label = String.raw`(?:\\.|[^\]\\\n])*`
  return anchored
    ? new RegExp(String.raw`^\[(${label})\]\((${scheme}:\/\/[^)\s]*)\)`)
    : new RegExp(String.raw`\[${label}\]\(${scheme}:\/\/`)
}

function unescapeLabel(text: string): string {
  return text.replaceAll('\\[', '[').replaceAll('\\]', ']')
}

export function createReferenceNode<Attrs extends object>(spec: ReferenceNodeSpec<Attrs>) {
  const startPattern = linkPattern(spec.scheme, false)
  const tokenPattern = linkPattern(spec.scheme, true)

  return Node.create({
    name: spec.name,
    group: 'inline',
    inline: true,
    atom: true,
    selectable: true,
    draggable: false,

    markdownTokenizer: {
      name: spec.name,
      level: 'inline',
      start: (src: string) => startPattern.exec(src)?.index ?? -1,
      tokenize(src: string) {
        const match = tokenPattern.exec(src)
        if (!match) return undefined
        return { type: spec.name, raw: match[0], text: match[1], href: match[2] }
      },
    },

    parseMarkdown(token) {
      const href = String(token.href ?? '')
      const text = String(token.text ?? '')
      return { type: spec.name, attrs: spec.fromUrl(new URL(href), unescapeLabel(text)) }
    },

    renderMarkdown(node) {
      return serializeReferenceToken(spec.toToken((node.attrs ?? {}) as Partial<Attrs>))
    },

    renderText({ node }) {
      return referenceCopyText(spec.toToken(node.attrs as Partial<Attrs>))
    },

    addAttributes() {
      return spec.attrs
    },

    parseHTML() {
      return [
        { tag: `span[${spec.dataAttr}]` },
        {
          tag: `a[href^="${spec.scheme}://"]`,
          getAttrs(dom: HTMLElement) {
            return spec.fromUrl(new URL(dom.getAttribute('href')!), dom.textContent || '')
          },
        },
      ]
    },

    renderHTML({ node, HTMLAttributes }) {
      const attrs = node.attrs as Attrs
      return [
        'span',
        mergeAttributes(HTMLAttributes, {
          [spec.dataAttr]: spec.idOf(attrs),
          [REFERENCE_ATTRIBUTE]: serializeReferenceToken(spec.toToken(attrs)),
          contenteditable: 'false',
          class: tokenClassName(spec.variant(attrs)),
        }),
        ['span', { class: 'solus-token__icon' }, spec.icon(attrs)],
        ['span', {}, spec.label(attrs)],
      ]
    },
  })
}
