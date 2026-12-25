<script lang="ts">
  import { parseNotebook } from "./lib/notebook";
  import { renderSection } from "./lib/rendered-markdown-pages";

  let { contents, title }: { contents: string; title: string } = $props();

  const cells = $derived(parseNotebook(contents));

  function drawMarkdown(source: string) {
    return (host: HTMLElement) => {
      host.replaceChildren(renderSection(source));
    };
  }
</script>

<div class="min-h-0 flex-1 overflow-auto bg-(--solus-surface-secondary) p-4" data-testid="notebook-file-preview" aria-label={title}>
  {#if !cells}
    <p role="alert" class="m-auto p-6 text-center text-workspace-chrome text-(--solus-status-error)">
      This notebook could not be read. Select Source to see the file.
    </p>
  {:else if cells.length === 0}
    <p class="p-6 text-center text-workspace-chrome text-(--solus-text-tertiary)">This notebook has no cells.</p>
  {:else}
    <div class="select-text mx-auto flex max-w-4xl flex-col gap-3">
      {#each cells as cell, cellIndex (cellIndex)}
        {#if cell.kind === "markdown"}
          <div class="prose max-w-none px-1 text-sm text-(--solus-text-primary)" {@attach drawMarkdown(cell.source)}></div>
        {:else}
          <section class="flex flex-col gap-2">
            {#if cell.source}
              <div class="flex min-w-0 gap-2">
                {#if cell.kind === "code"}
                  <span class="w-10 shrink-0 pt-2 text-right font-mono text-[11px] text-(--solus-text-tertiary) tabular-nums">
                    [{cell.executionCount ?? " "}]
                  </span>
                {/if}
                <pre class="min-w-0 flex-1 overflow-x-auto rounded-md border border-(--solus-container-border) bg-background px-3 py-2 font-mono text-xs text-(--solus-text-primary)">{cell.source}</pre>
              </div>
            {/if}
            {#each cell.outputs as output, outputIndex (outputIndex)}
              <div class="min-w-0 {cell.kind === 'code' ? 'ps-12' : ''}">
                {#if output.kind === "image"}
                  <img src={output.src} alt={output.alt} class="h-auto max-w-full rounded-md bg-white" loading="lazy" decoding="async" />
                {:else}
                  <pre class="overflow-x-auto px-3 font-mono text-xs whitespace-pre-wrap break-words {output.isError ? 'text-(--solus-status-error)' : 'text-(--solus-text-primary)'}">{output.text}</pre>
                {/if}
              </div>
            {/each}
          </section>
        {/if}
      {/each}
    </div>
  {/if}
</div>
