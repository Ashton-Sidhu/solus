import { listEdit } from "@solus/client-core/composer-list-edit";
import { EditorView, type Command, type KeyBinding } from "@codemirror/view";
import {
  defaultKeymap,
  deleteCharBackward,
  deleteCharForward,
  historyKeymap,
  isolateHistory,
  insertNewlineAndIndent,
} from "@codemirror/commands";
import {
  deleteMarkupBackward,
  insertNewlineContinueMarkup,
} from "@codemirror/lang-markdown";
import {
  deleteReferenceBackward,
  deleteReferenceForward,
} from "./reference-decorations";
import type { ReferenceParseOptions } from "../../../editor/reference-tokens";

const markdownNewline: Command = (view) =>
  insertNewlineContinueMarkup(view) || insertNewlineAndIndent(view);

function editList(outdent: boolean): Command {
  return (view) => {
    if (!view.state.facet(EditorView.editable) || view.state.readOnly || view.composing || view.state.selection.ranges.length !== 1) return false;
    const { from, to, anchor } = view.state.selection.main;
    const edit = listEdit(view.state.doc.toString(), from, to, outdent);
    if (!edit) return false;
    view.dispatch({
      changes: edit.changes.map(({ from, remove, insert }) => ({ from, to: from + remove, insert })),
      selection: anchor === from ? { anchor: edit.start, head: edit.end } : { anchor: edit.end, head: edit.start },
      annotations: isolateHistory.of("full"),
      scrollIntoView: true,
    });
    return true;
  };
}

export const composerBaseKeymap: readonly KeyBinding[] = [
  ...historyKeymap,
  ...defaultKeymap.filter((binding) => binding.key !== "Mod-/"),
];

export function markdownComposerKeymap(
  enterInsertsNewline: boolean,
  getReferenceOptions: () => ReferenceParseOptions,
): readonly KeyBinding[] {
  return [
    {
      key: "Enter",
      run: enterInsertsNewline ? markdownNewline : () => true,
    },
    { key: "Tab", run: editList(false), shift: editList(true) },
    { key: "Shift-Enter", run: markdownNewline },
    {
      key: "Backspace",
      run: (view) =>
        deleteReferenceBackward(view, getReferenceOptions()) ||
        deleteMarkupBackward(view) ||
        deleteCharBackward(view),
    },
    {
      key: "Delete",
      run: (view) =>
        deleteReferenceForward(view, getReferenceOptions()) ||
        deleteCharForward(view),
    },
  ];
}
