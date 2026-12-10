import { Node, mergeAttributes } from '@tiptap/core'
import { parseWorkEmbed, serializeWorkEmbed } from '@solus/contracts/work-embed'
import { htmlBlockFence, mermaidBlockFence, serializeHtmlBlock, serializeMermaidBlock } from './fences'


const fenceStart = (src: string) => src.search(/(?:^|\n)[ \t]{0,3}(?:`{3,}|~{3,})/)
const embedStart = (src: string) => /^\s*\n\s*\[/.exec(src)?.index ?? -1

function firstLine(src: string): { line: string; raw: string } {
  const newline = src.indexOf('\n')
  return newline === -1 ? { line: src, raw: src } : { line: src.slice(0, newline), raw: src.slice(0, newline + 1) }
}

export const MermaidBlock = Node.create({
  name: 'mermaidBlock',
  group: 'block',
  atom: true,
  selectable: true,
  draggable: true,

  addAttributes() {
    return {
      source: { default: '' },
    }
  },

  markdownTokenizer: {
    name: 'mermaidBlock',
    level: 'block',
    start: fenceStart,
    tokenize(src: string) {
      const block = mermaidBlockFence(src)
      if (!block) return undefined
      return { type: 'mermaidBlock', raw: block.raw, source: block.source }
    },
  },

  parseMarkdown(token) {
    return { type: 'mermaidBlock', attrs: { source: String(token.source ?? '') } }
  },

  renderMarkdown(node) {
    return serializeMermaidBlock(String(node.attrs?.source ?? ''))
  },

  renderText({ node }) {
    return serializeMermaidBlock(String(node.attrs?.source ?? ''))
  },

  parseHTML() {
    return [{ tag: 'div[data-mermaid-block]' }]
  },

  renderHTML({ node, HTMLAttributes }) {
    return ['div', mergeAttributes(HTMLAttributes, { 'data-mermaid-block': '' }), node.attrs.source]
  },
})

export const HtmlBlock = Node.create({
  name: 'htmlBlock',
  group: 'block',
  atom: true,
  selectable: true,
  draggable: true,

  addAttributes() {
    return {
      html: { default: '' },
      explicit: { default: false },
    }
  },

  markdownTokenizer: {
    name: 'htmlBlock',
    level: 'block',
    start: fenceStart,
    tokenize(src: string) {
      const block = htmlBlockFence(src)
      if (!block) return undefined
      return { type: 'htmlBlock', raw: block.raw, html: block.html, explicit: block.explicit }
    },
  },

  parseMarkdown(token) {
    return { type: 'htmlBlock', attrs: { html: String(token.html ?? ''), explicit: token.explicit === true } }
  },

  renderMarkdown(node) {
    return serializeHtmlBlock(String(node.attrs?.html ?? ''), node.attrs?.explicit === true)
  },

  renderText({ node }) {
    return serializeHtmlBlock(String(node.attrs?.html ?? ''), node.attrs?.explicit === true)
  },

  parseHTML() {
    return [{ tag: 'div[data-html-block]' }]
  },

  renderHTML({ node, HTMLAttributes }) {
    return ['div', mergeAttributes(HTMLAttributes, { 'data-html-block': '' }), node.attrs.html]
  },
})

export const ArtifactEmbed = Node.create({
  name: 'artifactEmbed',
  group: 'block',
  atom: true,
  selectable: true,
  draggable: true,

  addAttributes() {
    return {
      workId: { default: null },
      title: { default: '' },
    }
  },

  markdownTokenizer: {
    name: 'artifactEmbed',
    level: 'block',
    start: embedStart,
    tokenize(src: string) {
      const { line, raw } = firstLine(src)
      const reference = parseWorkEmbed(line)
      if (!reference) return undefined
      return { type: 'artifactEmbed', raw, reference }
    },
  },

  parseMarkdown(token) {
    return {
      type: 'artifactEmbed',
      attrs: {
        workId: String(token.reference?.workId ?? ''),
        title: String(token.reference?.title ?? ''),
      },
    }
  },

  renderMarkdown(node) {
    return serializeWorkEmbed({
      workId: String(node.attrs?.workId ?? ''),
      title: String(node.attrs?.title ?? ''),
      type: 'artifact',
    })
  },

  renderText({ node }) {
    return serializeWorkEmbed({
      workId: String(node.attrs?.workId ?? ''),
      title: String(node.attrs?.title ?? ''),
      type: 'artifact',
    })
  },

  parseHTML() {
    return [{ tag: 'div[data-artifact-embed]' }]
  },

  renderHTML({ node, HTMLAttributes }) {
    return ['div', mergeAttributes(HTMLAttributes, {
      'data-artifact-embed': node.attrs.workId,
      'data-artifact-title': node.attrs.title,
    })]
  },
})
