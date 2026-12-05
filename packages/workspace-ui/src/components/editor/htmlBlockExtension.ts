import { mount, unmount } from 'svelte'
import { HtmlBlock } from '@solus/document-model/blocks'
import { HTML_SOURCE_INFO } from '@solus/document-model/fences'
import HtmlBlockNodeView from './HtmlBlockNodeView.svelte'

interface HtmlBlockExtensionOptions {
  isDark: () => boolean
}

export function createHtmlBlockExtension(options: HtmlBlockExtensionOptions) {
  return HtmlBlock.extend({
    addNodeView() {
      return ({ node, editor, getPos }) => {
        const dom = document.createElement('div')
        dom.className = 'doc-html-block'
        const current = { html: String(node.attrs.html ?? '') }
        const component = mount(HtmlBlockNodeView, {
          target: dom,
          props: {
            html: current.html,
            isDark: options.isDark,
            onCommit: (html: string) => {
              const pos = getPos()
              if (pos == null || html === current.html) return
              current.html = html
              editor
                .chain()
                .command(({ tr }) => {
                  tr.setNodeAttribute(pos, 'html', html)
                  return true
                })
                .run()
            },
            onShowAsCode: () => {
              const pos = getPos()
              if (pos == null) return
              const { schema } = editor.state
              const codeBlock = schema.nodes.codeBlock?.create(
                { language: HTML_SOURCE_INFO },
                current.html ? schema.text(current.html) : null,
              )
              if (!codeBlock) return
              editor
                .chain()
                .focus()
                .command(({ tr }) => {
                  tr.replaceWith(pos, pos + node.nodeSize, codeBlock)
                  return true
                })
                .run()
            },
          },
        })
        return {
          dom,
          update(nextNode) {
            if (nextNode.type.name !== 'htmlBlock') return false
            const html = String(nextNode.attrs.html ?? '')
            if (html !== current.html) {
              current.html = html
              component.setHtml(html)
            }
            return true
          },
          stopEvent(event) {
            return (
              event.target instanceof Element
              && !!event.target.closest('button, textarea, iframe, .artifact-frame')
            )
          },
          destroy() {
            void unmount(component)
          },
        }
      }
    },
  })
}
