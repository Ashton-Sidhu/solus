import { mount, unmount } from 'svelte'
import { MermaidBlock } from '@solus/document-model/blocks'
import { MERMAID_SOURCE_INFO } from '@solus/document-model/fences'
import MermaidBlockNodeView from './MermaidBlockNodeView.svelte'

export function createMermaidBlockExtension() {
  return MermaidBlock.extend({
    addNodeView() {
      return ({ node, editor, getPos }) => {
        const dom = document.createElement('div')
        dom.className = 'doc-mermaid-block'
        const current = { source: String(node.attrs.source ?? '') }
        const component = mount(MermaidBlockNodeView, {
          target: dom,
          props: {
            source: current.source,
            onCommit: (source: string) => {
              const pos = getPos()
              if (pos == null || source === current.source) return
              current.source = source
              editor
                .chain()
                .command(({ tr }) => {
                  tr.setNodeAttribute(pos, 'source', source)
                  return true
                })
                .run()
            },
            onShowAsCode: () => {
              const pos = getPos()
              if (pos == null) return
              const { schema } = editor.state
              const codeBlock = schema.nodes.codeBlock?.create(
                { language: MERMAID_SOURCE_INFO },
                current.source ? schema.text(current.source) : null,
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
            if (nextNode.type.name !== 'mermaidBlock') return false
            const source = String(nextNode.attrs.source ?? '')
            if (source !== current.source) {
              current.source = source
              component.setSource(source)
            }
            return true
          },
          stopEvent(event) {
            return event.target instanceof Element && !!event.target.closest('button, textarea')
          },
          destroy() {
            void unmount(component)
          },
        }
      }
    },
  })
}
