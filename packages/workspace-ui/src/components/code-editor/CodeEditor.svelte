<script lang="ts">
  import { onDestroy, untrack } from "svelte";
  import { autocompletion, type CompletionSource } from "@codemirror/autocomplete";
  import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
  import { Compartment, EditorState, Prec, type Extension } from "@codemirror/state";
  import { EditorView, keymap, lineNumbers, placeholder as placeholderExtension, tooltips, type KeyBinding } from "@codemirror/view";
  import { codeEditorTheme, type CodeEditorSize } from "./lib/code-editor-theme";
  import { codeLanguage, type CodeLanguage } from "./lib/code-languages";
  import { completionSwatch } from "./lib/completion-swatch";
  import { codeMarksField, fixAtCursor, setCodeMarks, type CodeFix, type CodeLineMark, type CodeProblem } from "./lib/code-marks";

  interface Props {
    value: string;
    onChange?: (value: string) => void;
    readOnly?: boolean;
    autofocus?: boolean;
    language?: CodeLanguage;
    size?: CodeEditorSize;
    ariaLabel: string;
    placeholder?: string;
    lineWrapping?: boolean;
    complete?: CompletionSource;
    extensions?: Extension[];
    extensionsKey?: unknown;
    problems?: readonly CodeProblem[];
    lineMarks?: readonly CodeLineMark[];
    focusLine?: number | null;
    onCursor?: (line: number, column: number) => void;
    onSave?: () => void;
    onRun?: () => void;
    class?: string;
    testId?: string;
  }
  let {
    value,
    onChange,
    readOnly = false,
    autofocus = false,
    language = "json",
    size = "document",
    ariaLabel,
    placeholder,
    lineWrapping = false,
    complete,
    extensions = [],
    extensionsKey,
    problems = [],
    lineMarks = [],
    focusLine = null,
    onCursor,
    onSave,
    onRun,
    class: className = "",
    testId,
  }: Props = $props();

  let host = $state<HTMLDivElement | null>(null);
  let view = $state.raw<EditorView | null>(null);
  const languageParts = new Compartment();

  function languageExtensions(): Extension[] {
    return [codeLanguage(language), ...(complete ? [autocompletion({ override: [complete], icons: false, addToOptions: [completionSwatch] })] : []), ...extensions];
  }

  export function replace(change: { from: number; to: number; insert: string }): void {
    const current = view;
    if (!current) return;
    current.dispatch({ changes: change, selection: { anchor: change.from + change.insert.length }, scrollIntoView: true, userEvent: "input" });
    current.focus();
  }

  export function focus(): void {
    view?.focus();
  }

  export function selection(): { from: number; to: number; before: string } | null {
    const current = view;
    if (!current) return null;
    const { from, to } = current.state.selection.main;
    return { from, to, before: from > 0 ? current.state.doc.sliceString(from - 1, from) : "" };
  }

  function applyFix(problem: CodeProblem, fix: CodeFix) {
    replace({ from: problem.from, to: problem.to, insert: fix.insert });
  }

  $effect(() => {
    if (!host || view) return;
    const keys: KeyBinding[] = [{ key: "Mod-.", run: fixAtCursor }];
    if (onSave) keys.push({ key: "Mod-s", preventDefault: true, run: () => (onSave?.(), true) });
    if (onRun) keys.push({ key: "Mod-Enter", preventDefault: true, run: () => (onRun?.(), true) });
    const state = EditorState.create({
      doc: untrack(() => value),
      extensions: [
        lineNumbers(),
        history(),
        Prec.high(keymap.of(keys)),
        keymap.of([...defaultKeymap, ...historyKeymap]),
        codeEditorTheme(untrack(() => size)),
        codeMarksField,
        tooltips({ parent: host.closest<HTMLElement>('[role="dialog"]') ?? host.ownerDocument.body }),
        untrack(() => languageParts.of(languageExtensions())),
        ...(untrack(() => readOnly) ? [EditorState.readOnly.of(true)] : []),
        ...(untrack(() => lineWrapping) ? [EditorView.lineWrapping] : []),
        ...(untrack(() => placeholder) ? [placeholderExtension(untrack(() => placeholder) ?? "")] : []),
        EditorView.contentAttributes.of({ "aria-label": untrack(() => ariaLabel), spellcheck: "false", "aria-readonly": untrack(() => readOnly) ? "true" : "false" }),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) onChange?.(update.state.doc.toString());
          if (onCursor && (update.selectionSet || update.docChanged)) {
            const position = update.state.selection.main.head;
            const line = update.state.doc.lineAt(position);
            onCursor(line.number, position - line.from + 1);
          }
        }),
      ],
    });
    view = new EditorView({ state, parent: host });
    if (untrack(() => autofocus)) view.focus();
  });

  $effect(() => {
    void extensionsKey;
    void language;
    const current = view;
    if (!current) return;
    current.dispatch({ effects: languageParts.reconfigure(untrack(languageExtensions)) });
  });

  $effect(() => {
    const next = value;
    const current = view;
    if (!current) return;
    const doc = current.state.doc.toString();
    if (doc === next) return;
    current.dispatch({ changes: { from: 0, to: doc.length, insert: next }, selection: { anchor: Math.min(next.length, current.state.selection.main.anchor) } });
  });

  $effect(() => {
    const marks = { problems, lines: lineMarks, focusLine, applyFix };
    const current = view;
    if (!current) return;
    if (current.state.doc.toString() !== untrack(() => value)) return;
    current.dispatch({ effects: setCodeMarks.of(marks) });
  });

  $effect(() => {
    const line = focusLine;
    const current = view;
    if (!current || line === null || line < 1 || line > current.state.doc.lines) return;
    const from = current.state.doc.line(line).from;
    current.dispatch({ selection: { anchor: from }, effects: EditorView.scrollIntoView(from, { y: "center" }) });
  });

  onDestroy(() => {
    view?.destroy();
    view = null;
  });
</script>

<div bind:this={host} class="min-w-0 {className}" data-testid={testId}></div>
