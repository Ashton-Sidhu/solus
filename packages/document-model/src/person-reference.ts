import { Node, mergeAttributes } from '@tiptap/core'
import { parsePersonMentionHref, personMentionMarkdown } from '@solus/contracts/mentions'

const LABEL = String.raw`(?:\\.|[^\]\\\n])*`
const MENTION_START = new RegExp(String.raw`\[${LABEL}\]\(person:\/\/`)
const MENTION = new RegExp(String.raw`^\[(${LABEL})\]\((person:\/\/[^)\s]*)\)`)

export const PersonReference = Node.create({
  name: 'personReference',
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,
  draggable: false,

  addAttributes() {
    return {
      userId: { default: null },
      name: { default: '' },
    }
  },

  markdownTokenizer: {
    name: 'personReference',
    level: 'inline',
    start: (src: string) => MENTION_START.exec(src)?.index ?? -1,
    tokenize(src: string) {
      const match = MENTION.exec(src)
      const mention = match ? parsePersonMentionHref(match[2], match[1]) : null
      if (!match || !mention) return undefined
      return { type: 'personReference', raw: match[0], userId: mention.userId, name: mention.name }
    },
  },

  parseMarkdown(token) {
    return { type: 'personReference', attrs: { userId: String(token.userId ?? ''), name: String(token.name ?? '') } }
  },

  renderMarkdown(node) {
    return personMentionMarkdown({ userId: String(node.attrs?.userId ?? ''), name: String(node.attrs?.name ?? '') })
  },

  renderText({ node }) {
    return personMentionMarkdown({ userId: String(node.attrs.userId ?? ''), name: String(node.attrs.name ?? '') })
  },

  parseHTML() {
    return [
      { tag: 'span[data-person-ref]' },
      {
        tag: 'a[href^="person://"]',
        getAttrs(dom: HTMLElement) {
          const mention = parsePersonMentionHref(dom.getAttribute('href') ?? '', dom.textContent ?? '')
          return mention ? { userId: mention.userId, name: mention.name } : false
        },
      },
    ]
  },

  renderHTML({ node, HTMLAttributes }) {
    return [
      'span',
      mergeAttributes(HTMLAttributes, { 'data-person-ref': node.attrs.userId, contenteditable: 'false' }),
      `@${String(node.attrs.name ?? '')}`,
    ]
  },
})
