<script lang="ts">
  import {
    HighlightStyle,
    syntaxHighlighting,
  } from "@codemirror/language";
  import { EditorView } from "@codemirror/view";
  import { tags } from "@lezer/highlight";
  import CodeEditor from "../code-editor/CodeEditor.svelte";
  import {
    sqlEditorExtensions,
    type SqlEditorSources,
  } from "./lib/sql-editor-extensions";

  interface Props {
    value: string;
    onValueChange: (value: string) => void;
    onRun: () => void;
    sources: SqlEditorSources;
    schemaRevision?: number;
    placeholder?: string;
    surface?: "inline" | "popout";
  }

  let {
    value,
    onValueChange,
    onRun,
    sources,
    schemaRevision = 0,
    placeholder = "select tool, count(*) from events where kind = 'tool_call' group by 1",
    surface = "inline",
  }: Props = $props();

  let editor = $state<ReturnType<typeof CodeEditor> | null>(null);

  const highlight = HighlightStyle.define([
    { tag: tags.keyword, color: "var(--solus-accent)" },
    { tag: [tags.string, tags.special(tags.string)], color: "var(--solus-art-3)" },
    { tag: tags.number, color: "var(--solus-art-5)" },
    { tag: tags.comment, color: "var(--muted-foreground)", fontStyle: "italic" },
    { tag: [tags.function(tags.variableName), tags.standard(tags.name)], color: "var(--solus-art-4)" },
    { tag: tags.operator, color: "var(--muted-foreground)" },
  ]);

  const theme = EditorView.theme({
    ".cm-tooltip-autocomplete:has(.cm-insights-completion-tile)": { marginLeft: "-2.75rem" },
    ".cm-insights-completion-tile": {
      alignItems: "center",
      borderRadius: "0.3125rem",
      color: "var(--solus-text-tertiary)",
      display: "inline-flex",
      flexShrink: "0",
      gridColumn: "lead",
      height: "1.125rem",
      marginRight: "0.625rem",
      justifyContent: "center",
      transition: "background var(--duration-quick) var(--ease-premium), color var(--duration-quick) var(--ease-premium)",
      width: "1.125rem",
    },
    ".cm-insights-completion-tile[data-filled]": { background: "var(--solus-surface-hover)" },
    "li[aria-selected] .cm-insights-completion-tile[data-filled]": {
      background: "var(--solus-accent-soft)",
      color: "var(--solus-accent)",
    },
    ".cm-insights-completion-source": {
      color: "var(--solus-text-tertiary)",
      fontFamily: "var(--solus-font-mono, ui-monospace, monospace)",
      fontSize: "0.71875rem",
      gridColumn: "qualifier",
      overflow: "hidden",
      paddingLeft: "0.625rem",
      textOverflow: "ellipsis",
    },
    ".cm-insights-completion-icon": { fill: "currentColor", height: "0.75rem", width: "0.75rem" },
    ".cm-insights-hover": {
      fontFamily: "var(--solus-font-sans, ui-sans-serif, sans-serif)",
      fontSize: "var(--text-menu)",
      lineHeight: "1.5",
      maxWidth: "20rem",
      padding: "0.5rem 0.75rem",
    },
    ".cm-insights-hover-name": {
      fontFamily: "var(--solus-font-mono, ui-monospace, monospace)",
      fontWeight: "500",
    },
    ".cm-insights-hover-detail": { color: "var(--solus-text-tertiary)" },
  });

  const extensions = $derived.by(() => {
    void schemaRevision;
    return [syntaxHighlighting(highlight), theme, ...sqlEditorExtensions(sources)];
  });

  export function focus(): void {
    editor?.focus();
  }

  export function insertAtCursor(text: string): void {
    const selection = editor?.selection();
    if (!selection) return;
    const insert = selection.before && !/[\s(,.]/.test(selection.before) ? ` ${text}` : text;
    editor?.replace({ from: selection.from, to: selection.to, insert });
  }
</script>

<div
  class="w-full text-insights-chrome {surface === 'popout'
    ? 'min-h-13 overflow-visible'
    : 'h-[10.5rem] overflow-auto'}"
  data-sb
>
  <CodeEditor
    bind:this={editor}
    {value}
    onChange={onValueChange}
    {onRun}
    language="text"
    size="console"
    ariaLabel="SQL query"
    {placeholder}
    lineWrapping
    {extensions}
    extensionsKey={extensions}
  />
</div>
