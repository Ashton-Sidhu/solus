import { mount, unmount } from 'svelte'
import type { NodeViewRenderer } from '@tiptap/core'
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import { Plugin } from '@tiptap/pm/state'
import { DocumentImage, InlineImage } from '@solus/document-model/image'
import type { FilePreviewRequest } from '../../../lib/filePreview'
import type { MediaKind } from '../../media/lib/media-source.svelte'
import DocumentImageNodeView from '../DocumentImageNodeView.svelte'

export interface DocumentImageAttributes {
  src: string
  alt?: string | null
  title?: string | null
  width?: string | number | null
  height?: string | number | null
  linkHref?: string | null
}

export interface DocumentImageViewOptions {
  location: () => FilePreviewRequest['source']
  view: (image: DocumentImageAttributes, kind: MediaKind) => void
}

function imageNodeView({ location, view }: DocumentImageViewOptions): NodeViewRenderer {
  return ({ node, editor }) => {
    const dom = document.createElement('div')
    dom.className = 'doc-image group/doc-image'
    const showWidth = (attributes: DocumentImageAttributes) => {
      dom.style.width = isColumnShare(attributes.width) ? String(attributes.width) : ''
    }
    const attributes = imageAttributes(node)
    showWidth(attributes)
    const component = mount(DocumentImageNodeView, {
      target: dom,
      props: { attributes, location, isEditable: () => editor.isEditable, onView: view },
    })
    return {
      dom,
      update(next) {
        if (next.type.name !== node.type.name) return false
        const nextAttributes = imageAttributes(next)
        showWidth(nextAttributes)
        component.setAttributes(nextAttributes)
        return true
      },
      stopEvent: ({ target }) => target instanceof Element && target.tagName !== 'IMG' && !!target.closest('button, a'),
      destroy() {
        void unmount(component)
      },
    }
  }
}

const imageMarksPlugin = new Plugin({
  appendTransaction(transactions, _previous, state) {
    if (!transactions.some((transaction) => transaction.docChanged)) return null
    const transaction = state.tr
    state.doc.descendants((node, position) => {
      if (node.type.name !== 'inlineImage' || node.marks.length === 0) return
      const link = node.marks.find((mark) => mark.type.name === 'link')?.attrs
      const attributes = link ? { ...node.attrs, linkHref: link.href, linkTitle: link.title } : node.attrs
      transaction.setNodeMarkup(position, undefined, attributes, [])
    })
    return transaction.docChanged ? transaction : null
  },
})

export function createDocumentImageViews(options: DocumentImageViewOptions) {
  const addNodeView = () => imageNodeView(options)
  return {
    image: DocumentImage.extend({ addNodeView }),
    inlineImage: InlineImage.extend({ addNodeView, addProseMirrorPlugins: () => [imageMarksPlugin] }),
  }
}

export function isImageNode(node: ProseMirrorNode): boolean {
  return node.type.name === 'image' || node.type.name === 'inlineImage'
}

function imageAttributes({ attrs }: ProseMirrorNode): DocumentImageAttributes {
  return { src: String(attrs.src ?? ''), alt: attrs.alt, title: attrs.title, width: attrs.width, height: attrs.height, linkHref: attrs.linkHref }
}

export function isColumnShare(width: DocumentImageAttributes['width']): boolean {
  return String(width ?? '').endsWith('%')
}
