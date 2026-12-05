import { Extension } from '@tiptap/core'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import { CellSelection } from '@tiptap/pm/tables'
import { Decoration, DecorationSet } from '@tiptap/pm/view'

export const CellFocus = Extension.create({
  name: 'cellFocus',

  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: new PluginKey('cellFocus'),
        props: {
          // @ts-expect-error Bun resolved duplicate ProseMirror package identities.
          decorations(state) {
            const { selection } = state
            if (selection instanceof CellSelection) return null

            const { $from } = selection
            for (let depth = $from.depth; depth > 0; depth--) {
              const node = $from.node(depth)
              const role = node.type.spec.tableRole
              if (role !== 'cell' && role !== 'header_cell') continue
              const pos = $from.before(depth)
              // @ts-expect-error Bun resolved duplicate ProseMirror package identities.
              return DecorationSet.create(state.doc, [
                Decoration.node(pos, pos + node.nodeSize, { class: 'doc-cell-focus' }),
              ])
            }
            return null
          },
        },
      }),
    ]
  },
})
