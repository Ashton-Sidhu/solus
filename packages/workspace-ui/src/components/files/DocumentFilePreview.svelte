<script lang="ts">
  import { ChevronLeft as PrevIcon, ChevronRight as NextIcon } from "@lucide/svelte";
  import { Button } from "../ui/button";
  import ContentSkeleton from "../ui/ContentSkeleton.svelte";
  import FilePasswordPrompt from "./FilePasswordPrompt.svelte";
  import {
    openProtectedDocument,
    type DecodedDocumentPreview,
  } from "./lib/document-preview";
  import { drawMath } from "./lib/math-element";
  import {
    isProtectedPreviewError,
    PROTECTED_PREVIEW_MAX_BYTES,
    readBoundedResponse,
    type ProtectedPreviewKind,
  } from "./lib/protected-preview-error";

  let {
    src,
    title,
    kind,
  }: {
    src: string;
    title: string;
    kind: Exclude<ProtectedPreviewKind, "zip">;
  } = $props();

  type DocumentViewState =
    | { status: "loading" }
    | { status: "locked"; bytes: ArrayBuffer; incorrect: boolean }
    | { status: "ready"; document: DecodedDocumentPreview }
    | { status: "error"; message: string };

  let documentState = $state<DocumentViewState>({ status: "loading" });
  let activeSheetIndex = $state(0);
  let activeChapterIndex = $state(0);
  let abortController: AbortController | null = null;

  async function decode(bytes: ArrayBuffer, signal: AbortSignal, password?: string) {
    try {
      const document = await openProtectedDocument(kind, bytes, password, signal);
      if (signal.aborted) return;
      activeSheetIndex = 0;
      activeChapterIndex = 0;
      documentState = { status: "ready", document };
    } catch (cause) {
      if (signal.aborted) return;
      if (
        isProtectedPreviewError(cause) &&
        (cause.code === "password-required" || cause.code === "password-incorrect")
      ) {
        documentState = { status: "locked", bytes, incorrect: cause.code === "password-incorrect" };
        return;
      }
      documentState = {
        status: "error",
        message: isProtectedPreviewError(cause)
          ? cause.message
          : "This document could not be displayed.",
      };
    }
  }

  $effect(() => {
    const url = src;
    const controller = new AbortController();
    abortController = controller;
    documentState = { status: "loading" };
    void (async () => {
      try {
        const response = await fetch(url, { signal: controller.signal });
        if (!response.ok) throw new Error("The host could not send this file.");
        const bytes = await readBoundedResponse(response, PROTECTED_PREVIEW_MAX_BYTES, controller.signal);
        if (controller.signal.aborted) return;
        await decode(bytes, controller.signal);
      } catch (cause) {
        if (controller.signal.aborted) return;
        documentState = {
          status: "error",
          message: isProtectedPreviewError(cause)
            ? cause.message
            : cause instanceof Error
              ? cause.message
              : "The host could not send this file.",
        };
      }
    })();
    return () => {
      controller.abort();
      if (abortController === controller) abortController = null;
    };
  });

  function unlock(password: string) {
    if (documentState.status !== "locked" || !abortController || abortController.signal.aborted) return;
    const bytes = documentState.bytes;
    documentState = { status: "loading" };
    void decode(bytes, abortController.signal, password);
  }
</script>

<div class="flex min-h-0 flex-1 flex-col" data-testid="document-file-preview" aria-label={title}>
  {#if documentState.status === "loading"}
    <ContentSkeleton label="Loading document" preview />
  {:else if documentState.status === "locked"}
    <FilePasswordPrompt incorrect={documentState.incorrect} onSubmit={unlock} />
  {:else if documentState.status === "error"}
    <p role="alert" class="m-auto p-6 text-center text-workspace-chrome text-(--solus-status-error)">
      {documentState.message}
    </p>
  {:else if documentState.document.kind === "document"}
    <div class="min-h-0 flex-1 overflow-auto bg-(--solus-surface-secondary) p-6">
      <article class="select-text mx-auto flex max-w-3xl flex-col gap-3 rounded-lg border border-(--solus-container-border) bg-background p-6 text-sm leading-relaxed text-(--solus-text-primary)">
        {#if documentState.document.blocks.length === 0}
          <p class="text-(--solus-text-tertiary)">This document has no text content.</p>
        {:else}
          {#each documentState.document.blocks as block, index (index)}
            {#if block.kind === "heading"}
              <h2 class="font-semibold text-(--solus-text-primary) {block.level === 1 ? 'text-lg' : 'text-base'}">
                {block.text}
              </h2>
            {:else if block.kind === "paragraph" && block.parts}
              <p class="whitespace-pre-wrap break-words">
                {#each block.parts as part, partIndex (partIndex)}
                  {#if part.kind === "text"}{part.text}{:else}<span
                      class={part.display ? "block overflow-x-auto py-1 text-base" : "text-base"}
                      {@attach drawMath(part.math, part.display)}
                    ></span>{/if}
                {/each}
              </p>
            {:else if block.kind === "paragraph"}
              <p class="whitespace-pre-wrap break-words">{block.text}</p>
            {:else}
              <div class="overflow-x-auto">
                <table class="w-full border-collapse text-xs">
                  <tbody>
                    {#each block.rows as row, rowIndex (rowIndex)}
                      <tr class="border-b border-(--solus-container-border)">
                        {#each row as cell, cellIndex (cellIndex)}
                          <td class="border-r border-(--solus-container-border) px-2 py-1 last:border-r-0">
                            {cell}
                          </td>
                        {/each}
                      </tr>
                    {/each}
                  </tbody>
                </table>
              </div>
            {/if}
          {/each}
        {/if}
      </article>
    </div>
  {:else if documentState.document.kind === "spreadsheet"}
    {@const sheet = documentState.document.sheets[activeSheetIndex] ?? documentState.document.sheets[0]}
    <div class="flex shrink-0 items-center gap-1 overflow-x-auto border-b border-(--solus-container-border) px-3 py-1.5">
      {#each documentState.document.sheets as item, index (item.name + index)}
        <button
          type="button"
          class="cursor-pointer rounded-md px-2.5 py-1 text-xs font-medium transition-colors {index === activeSheetIndex ? 'bg-muted text-(--solus-text-primary)' : 'text-(--solus-text-tertiary) hover:bg-muted/60'}"
          onclick={() => { activeSheetIndex = index; }}
        >
          {item.name}
        </button>
      {/each}
    </div>
    <div class="min-h-0 flex-1 overflow-auto bg-(--solus-surface-secondary) p-4">
      {#if sheet}
        <table class="select-text w-full border-collapse rounded-md border border-(--solus-container-border) bg-background text-xs">
          <tbody>
            {#each sheet.rows as row, rowIndex (rowIndex)}
              <tr class="border-b border-(--solus-container-border)">
                {#each row as cell, cellIndex (cellIndex)}
                  <td class="border-r border-(--solus-container-border) px-2.5 py-1.5 text-(--solus-text-primary) last:border-r-0">
                    {cell}
                  </td>
                {/each}
              </tr>
            {/each}
          </tbody>
        </table>
        {#if sheet.truncated}
          <p class="mt-2 text-xs text-(--solus-text-tertiary)">Showing first 500 rows.</p>
        {/if}
      {/if}
    </div>
  {:else if documentState.document.kind === "presentation"}
    <div class="min-h-0 flex-1 overflow-auto bg-(--solus-surface-secondary) p-6">
      <div class="select-text mx-auto flex max-w-3xl flex-col gap-4">
        {#each documentState.document.slides as slide (slide.index)}
          <section class="rounded-lg border border-(--solus-container-border) bg-background p-5">
            <p class="mb-2 text-xs font-medium text-(--solus-text-tertiary) tabular-nums">
              Slide {slide.index}
            </p>
            {#if slide.lines.length === 0}
              <p class="text-xs text-(--solus-text-tertiary)">No text on this slide.</p>
            {:else}
              <div class="flex flex-col gap-1.5 text-sm text-(--solus-text-primary)">
                {#each slide.lines as line, lineIndex (lineIndex)}
                  <p class="whitespace-pre-wrap break-words">{line}</p>
                {/each}
              </div>
            {/if}
          </section>
        {/each}
      </div>
    </div>
  {:else}
    {@const chapters = documentState.document.chapters}
    {@const chapter = chapters[activeChapterIndex] ?? chapters[0]}
    <div class="flex shrink-0 items-center justify-between gap-2 border-b border-(--solus-container-border) px-3 py-1.5 text-xs text-(--solus-text-tertiary)">
      <span class="min-w-0 truncate text-(--solus-text-primary)">
        {documentState.document.title} — {chapter?.title ?? ""}
      </span>
      <div class="flex shrink-0 items-center gap-1 tabular-nums">
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label="Previous section"
          disabled={activeChapterIndex <= 0}
          onclick={() => { activeChapterIndex = Math.max(0, activeChapterIndex - 1); }}
        >
          <PrevIcon />
        </Button>
        <span>{activeChapterIndex + 1} / {chapters.length}</span>
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label="Next section"
          disabled={activeChapterIndex >= chapters.length - 1}
          onclick={() => { activeChapterIndex = Math.min(chapters.length - 1, activeChapterIndex + 1); }}
        >
          <NextIcon />
        </Button>
      </div>
    </div>
    <div class="min-h-0 flex-1 overflow-auto bg-(--solus-surface-secondary) p-6">
      {#if chapter}
        <article class="select-text mx-auto flex max-w-3xl flex-col gap-3 rounded-lg border border-(--solus-container-border) bg-background p-6 text-sm leading-relaxed text-(--solus-text-primary)">
          {#each chapter.paragraphs as paragraph, index (index)}
            <p class="whitespace-pre-wrap break-words">{paragraph}</p>
          {/each}
        </article>
      {/if}
    </div>
  {/if}
</div>
