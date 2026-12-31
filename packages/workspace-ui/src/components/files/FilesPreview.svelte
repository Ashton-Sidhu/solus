<script lang="ts">
  import type { HostApi } from "@solus/client-core/host-api";
  import type { FilePreviewPage, FilePreviewResult, IpcContext } from "@solus/contracts/types";
  import FilePreviewStream, { type FileSaveState } from "../artifact/FilePreviewStream.svelte";
  import FilesPaneSkeleton from "./FilesPaneSkeleton.svelte";
  import HtmlFilePreview from "./HtmlFilePreview.svelte";
  import NotebookFilePreview from "./NotebookFilePreview.svelte";
  import TableFilePreview from "./TableFilePreview.svelte";
  import LargeMarkdownFilePreview from "./LargeMarkdownFilePreview.svelte";
  import LargeTextFilePreview from "./LargeTextFilePreview.svelte";
  import MarkdownFileSurface from "./MarkdownFileSurface.svelte";
  import NonTextFilePreview from "./NonTextFilePreview.svelte";
  import type { FileSymbols } from "./lib/file-symbols.svelte";
  import type { RenderedFileKind, RenderedFileViewMode } from "./lib/rendered-file";
  import type { MarkdownFileViewMode } from "./lib/markdown-file";
  import type { NonTextFile } from "./lib/non-text-file";

  let {
    api, ctx, cwd, serverId, isDark, showSkeleton, fileLoading, fileError,
    selectedPath, selectedNonText, selectedContents, selectedPage, selectedPositionKey, selectedLine, revealEpoch,
    isSelectedMarkdown, markdownViewMode, renderedKind, renderedViewMode, renderedSourceMounted, showsRenderedPreview,
    renderedContents, isReadOnly, symbols, readPage, reload, onSaveStateChange, onContentsChange,
    markdownSurfaceRef = $bindable(null), filePreviewRef = $bindable(null),
  }: {
    api: HostApi;
    ctx: IpcContext;
    cwd: string;
    serverId: string;
    isDark: boolean;
    showSkeleton: boolean;
    fileLoading: boolean;
    fileError: string | null;
    selectedPath: string | null;
    selectedNonText: NonTextFile | null;
    selectedContents: string | null;
    selectedPage: FilePreviewPage | null;
    selectedPositionKey: string;
    selectedLine?: number;
    revealEpoch: number;
    isSelectedMarkdown: boolean;
    markdownViewMode: MarkdownFileViewMode;
    renderedKind: RenderedFileKind | null;
    renderedViewMode: RenderedFileViewMode;
    renderedSourceMounted: boolean;
    showsRenderedPreview: boolean;
    renderedContents: string;
    isReadOnly: boolean;
    symbols: FileSymbols;
    readPage: (path: string, index: number, revision: string) => Promise<FilePreviewResult>;
    reload: (path: string) => void;
    onSaveStateChange: (state: FileSaveState) => void;
    onContentsChange: (contents: string) => void;
    markdownSurfaceRef?: MarkdownFileSurface | null;
    filePreviewRef?: FilePreviewStream | null;
  } = $props();
  let largeMarkdown: LargeMarkdownFilePreview | undefined = $state();

  export function openFind() {
    return largeMarkdown?.openFind() || markdownSurfaceRef?.openFind();
  }

  export function closeFind() {
    return largeMarkdown?.closeFind() || markdownSurfaceRef?.closeFind();
  }

  export function focusMarkdown() {
    if (largeMarkdown) largeMarkdown.focus();
    else markdownSurfaceRef?.focus();
  }

  async function markdownPage(index: number) {
    if (index === selectedPage?.index && selectedContents !== null) return selectedContents;
    const revision = selectedPage!.revision;
    const result = await readPage(selectedPath!, index, revision);
    if (!result.ok) throw new Error(result.error);
    if (result.kind !== "text" || result.page?.index !== index || result.page.revision !== revision) {
      throw new Error("The file changed. Reload the preview.");
    }
    return result.contents;
  }
</script>

<section data-file-editor-pane class="bg-background flex h-full min-h-0 min-w-0 flex-col">
  {#if showSkeleton}
    <FilesPaneSkeleton variant="editor" />
  {:else if fileLoading}
    <div class="flex flex-1 flex-col animate-[backdrop-fade_150ms_ease-out_200ms_both]">
      <FilesPaneSkeleton variant="editor" />
    </div>
  {:else if fileError}
    <div class="flex flex-1 items-center justify-center p-6 text-center text-xs text-(--solus-status-error)">
      {fileError}
    </div>
  {:else if selectedPath && selectedNonText}
    {#key selectedNonText.path}
      <NonTextFilePreview {serverId} {ctx} file={selectedNonText} title={selectedPath} />
    {/key}
  {:else if selectedPath && selectedContents !== null}
    {#if selectedPage && isSelectedMarkdown && markdownViewMode === "rendered"}
      {#key revealEpoch}
        <LargeMarkdownFilePreview bind:this={largeMarkdown} count={selectedPage.count} read={markdownPage} reload={() => reload(selectedPath!)} />
      {/key}
    {:else if selectedPage}
      {#key revealEpoch}
        <LargeTextFilePreview
          positionKey={selectedPositionKey}
          hasLine={selectedLine !== undefined}
          initial={selectedPage}
          contents={selectedContents}
          read={(index, revision) => readPage(selectedPath!, index, revision)}
          reload={() => reload(selectedPath!)}
        />
      {/key}
    {:else if isSelectedMarkdown}
      <MarkdownFileSurface
        bind:this={markdownSurfaceRef}
        {api}
        {ctx}
        {cwd}
        filePath={selectedPath}
        displayPath={selectedPath}
        line={selectedLine}
        positionKey={selectedPositionKey}
        contents={selectedContents}
        {isReadOnly}
        {isDark}
        mode={markdownViewMode}
        {onSaveStateChange}
      />
    {:else}
      {#if showsRenderedPreview && renderedKind === "notebook"}
        <NotebookFilePreview contents={renderedContents} title={selectedPath} />
      {:else if showsRenderedPreview && renderedKind === "table"}
        <TableFilePreview contents={renderedContents} title={selectedPath} positionKey={selectedPositionKey} />
      {:else if showsRenderedPreview}
        <HtmlFilePreview contents={renderedContents} title={selectedPath} />
      {/if}
      {#if !renderedKind || renderedViewMode === "source" || renderedSourceMounted}
        <div class="flex min-h-0 flex-1 flex-col" style:display={showsRenderedPreview ? "none" : undefined}>
          <FilePreviewStream
            bind:this={filePreviewRef}
            {api}
            {ctx}
            {cwd}
            filePath={selectedPath}
            displayPath={selectedPath}
            line={selectedLine}
            positionKey={selectedPositionKey}
            contents={selectedContents}
            {isReadOnly}
            {isDark}
            {onSaveStateChange}
            onSymbolHit={symbols.hit}
            symbolAvailability={symbols.availability}
            {onContentsChange}
          />
        </div>
      {/if}
    {/if}
  {:else}
    <div class="flex flex-1 items-center justify-center text-xs text-(--solus-text-tertiary)">
      Select a file to preview.
    </div>
  {/if}
</section>
