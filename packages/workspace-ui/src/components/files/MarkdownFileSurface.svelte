<script lang="ts">
  import { untrack } from "svelte";
  import { rememberMarkdownPosition } from "./lib/reading-position";
  import type { IpcContext } from "@solus/contracts/types";
  import type { HostApi } from "@solus/client-core/host-api";
  import FilePreviewStream, {
    type FileSaveState,
  } from "../artifact/FilePreviewStream.svelte";
  import DocumentEditor from "../editor/DocumentEditor.svelte";
  import FindReplaceBar from "../editor/FindReplaceBar.svelte";
  import { createMermaidBlockExtension } from "../editor/mermaidBlockExtension";
  import { toasts } from "../../lib/toasts";
  import type { MarkdownFileViewMode } from "./lib/markdown-file";

  interface Props {
    api: HostApi;
    ctx: IpcContext;
    cwd: string;
    filePath: string;
    positionKey?: string;
    displayPath: string;
    contents: string;
    isDark: boolean;
    mode: MarkdownFileViewMode;
    isReadOnly?: boolean;
    line?: number;
    revealEpoch?: number;
    onSaveStateChange?: (state: FileSaveState) => void;
  }

  let {
    api,
    ctx,
    cwd,
    filePath,
    positionKey,
    displayPath,
    contents,
    isDark,
    mode,
    isReadOnly = false,
    line,
    revealEpoch = 0,
    onSaveStateChange,
  }: Props = $props();

  let renderedContents = $state(untrack(() => contents));
  let lastSavedContents = untrack(() => contents);
  let richEditorRef: DocumentEditor | null = $state(null);
  let sourceEditorRef: FilePreviewStream | null = $state(null);
  let saveQueue: Promise<void> = Promise.resolve();
  let isFindOpen = $state(false);
  let findBar: FindReplaceBar | undefined = $state();
  let hasMountedRendered = $state(untrack(() => mode === "rendered"));
  const diagramExtensions = [createMermaidBlockExtension()];

  $effect(() => {
    renderedContents = contents;
    lastSavedContents = contents;
  });

  $effect(() => {
    if (mode === "rendered") hasMountedRendered = true;
  });

  function setSaveState(state: FileSaveState) {
    onSaveStateChange?.(state);
  }

  function handleRenderedChange(nextContents: string) {
    if (isReadOnly) return;
    renderedContents = nextContents;
    saveQueue = saveQueue.then(async () => {
      if (nextContents === lastSavedContents) {
        setSaveState("idle");
        return;
      }
      setSaveState("saving");
      const result = await api.writeFile(ctx, {
        path: filePath,
        cwd,
        contents: nextContents,
        expectedContents: lastSavedContents,
      });
      if (result.ok) {
        lastSavedContents = nextContents;
        setSaveState("saved");
        return;
      }
      if (result.conflict) {
        setSaveState("conflict");
        toasts.error("File changed on disk", {
          description: `${displayPath || filePath} — Reload before saving.`,
        });
        return;
      }
      setSaveState("error");
      toasts.error("Save failed", {
        description: `${displayPath || filePath} — ${result.error}`,
      });
    }).catch(() => {
      setSaveState("error");
      toasts.error("Save failed", { description: displayPath || filePath });
    });
  }

  export async function flushSave() {
    if (mode === "source") return sourceEditorRef?.flushSave();
    richEditorRef?.flushPendingEmit();
    await saveQueue;
  }

  // ProseMirror prevents the native dialog's Escape even when no editor command runs.
  function handleEditorKey(event: KeyboardEvent) {
    if (event.key !== "Escape" || event.isComposing || isFindOpen || !(event.target instanceof Element)) return false;
    const dialog = event.target.closest("dialog");
    if (!dialog) return false;
    if (!richEditorRef?.getEditor()?.storage.slashCommand.onEscape?.()) dialog.requestClose();
    return true;
  }

  export function openFind() {
    if (mode !== "rendered" || !richEditorRef?.getEditor()) return false;
    isFindOpen = true;
    findBar?.focusInput();
    return true;
  }

  export function closeFind() {
    if (!isFindOpen) return false;
    isFindOpen = false;
    richEditorRef?.focus();
    return true;
  }

  export function prepareModeChange(nextMode: MarkdownFileViewMode) {
    isFindOpen = false;
    if (nextMode === "rendered") {
      renderedContents = sourceEditorRef?.getCurrentContents() ?? renderedContents;
    }
  }

  export function currentContents(): string {
    if (mode === "rendered") return richEditorRef?.getCurrentMarkdown() ?? renderedContents;
    return sourceEditorRef?.getCurrentContents() ?? renderedContents;
  }

  export function focus() {
    if (mode === "rendered") richEditorRef?.focus();
    else sourceEditorRef?.focus();
  }
</script>

<div class="markdown-file-surface relative flex h-full min-h-0 min-w-0 flex-1 flex-col">
  {#if hasMountedRendered}
    <div
      class="relative h-full min-h-0 min-w-0 flex-1"
      style:display={mode === "rendered" ? undefined : "none"}
      aria-hidden={mode !== "rendered"}
      use:rememberMarkdownPosition={positionKey}
    >
      {#if isFindOpen}
        {@const findEditor = richEditorRef?.getEditor()}
        {#if findEditor}
          <div class="absolute top-3 right-3 z-30 max-w-[calc(100%-1.5rem)]">
            <FindReplaceBar
              bind:this={findBar}
              editor={findEditor}
              readOnly={isReadOnly}
              onClose={() => (isFindOpen = false)}
            />
          </div>
        {/if}
      {/if}
      <DocumentEditor
        bind:this={richEditorRef}
        value={renderedContents}
        onKeyDown={handleEditorKey}
        onInput={() => setSaveState("dirty")}
        onValueChange={handleRenderedChange}
        readOnly={isReadOnly}
        extraExtensions={diagramExtensions}
        placeholder="Start writing…"
        class="markdown-file-document-editor h-full min-h-0 overflow-y-auto"
      />
    </div>
  {/if}

  {#if mode === "source"}
    <div class="h-full min-h-0 min-w-0 flex-1">
      <FilePreviewStream
        bind:this={sourceEditorRef}
        {api}
        {ctx}
        {cwd}
        {filePath}
        {positionKey}
        {displayPath}
        contents={renderedContents}
        {line}
        {revealEpoch}
        {isDark}
        {isReadOnly}
        {onSaveStateChange}
        onContentsSaved={(savedContents) => {
          lastSavedContents = savedContents;
        }}
      />
    </div>
  {/if}
</div>

<style>
  .markdown-file-surface :global(.ProseMirror) {
    caret-color: AccentColor;
  }
  .markdown-file-surface :global(.solus-doc-editor.is-dragging .ProseMirror),
  .markdown-file-surface :global(.solus-doc-editor.is-dragging .ProseMirror *) {
    caret-color: transparent;
  }
  .markdown-file-surface :global(.ProseMirror .selectedCell::after) {
    background: color-mix(in srgb, Highlight 45%, transparent);
  }
  .markdown-file-surface :global(.ProseMirror .ProseMirror-selectednode),
  .markdown-file-surface :global(.ProseMirror img.ProseMirror-selectednode) {
    outline-color: AccentColor;
  }
  .markdown-file-surface :global(.ProseMirror li.ProseMirror-selectednode::after) {
    border-color: AccentColor;
  }
  .markdown-file-surface :global(.ProseMirror .column-resize-handle) {
    background: AccentColor;
  }
  .markdown-file-surface :global(.solus-dropcursor) {
    background-color: AccentColor !important;
  }
  .markdown-file-surface :global(.find-bar__input) {
    caret-color: AccentColor;
  }
  .markdown-file-surface :global(.find-bar__input::selection) {
    background-color: Highlight;
    color: HighlightText;
  }
</style>
