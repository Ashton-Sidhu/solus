import { EditorState, type EditorSelection, type Extension } from "@codemirror/state";
import { historyField, isolateHistory, redoDepth, undoDepth } from "@codemirror/commands";

const drafts = new Map<string, { text: string; selection: EditorSelection; history: Extension }>();

export function saveDraftHistory(key: string | undefined, state: EditorState) {
  if (!key) return;
  drafts.delete(key);
  if (!undoDepth(state) && !redoDepth(state)) return;
  const field = state.field(historyField);
  drafts.set(key, { text: state.doc.toString(), selection: state.selection, history: historyField.init(() => field) });
  if (drafts.size > 20) drafts.delete(drafts.keys().next().value!);
}

export function draftState(key: string | undefined, doc: string, extensions: Extension[]) {
  const saved = key ? drafts.get(key) : undefined;
  if (key) drafts.delete(key);
  if (!saved || saved.text !== doc) {
    return EditorState.create({ doc, selection: { anchor: doc.length }, extensions });
  }
  return EditorState.create({ doc, selection: saved.selection, extensions: [...extensions, saved.history] })
    .update({ annotations: isolateHistory.of("full") }).state;
}
