import { Extension, type Editor } from '@tiptap/core'
import { Plugin } from '@tiptap/pm/state'
import * as references from '../../editor/references'
import type { MentionEditor, MentionPicker } from './mention-picker.svelte'

export function createMentionPickerExtension(picker: MentionPicker) {
  return Extension.create({
    name: 'mentionPicker',
    priority: 1000,
    onUpdate() {
      picker.handleEditorChange(references.textBeforeCursor(this.editor))
    },
    onSelectionUpdate() {
      picker.handleEditorChange(references.textBeforeCursor(this.editor))
    },
    addProseMirrorPlugins() {
      return [new Plugin({ props: { handleKeyDown: (_view, event) => picker.handleKeyDown(event) } })]
    },
  })
}

export function tiptapMentionEditor(editor: Editor): MentionEditor {
  return {
    textBeforeCursor: () => references.textBeforeCursor(editor),
    cursorRect: () => {
      const caret = editor.view.coordsAtPos(editor.state.selection.from)
      return new DOMRect(caret.left, caret.top, 0, caret.bottom - caret.top)
    },
    insertReference: (token, pattern) => references.insertReference(editor, token, pattern),
    focus: () => {
      editor.commands.focus()
    },
  }
}
