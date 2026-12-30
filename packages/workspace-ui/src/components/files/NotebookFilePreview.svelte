<script lang="ts">
  import { ChevronRight } from "@lucide/svelte";
  import CodeBlock from "../ui/CodeBlock.svelte";
  import { parseNotebook } from "./lib/notebook";
  import { renderSection } from "./lib/rendered-markdown-pages";

  let { contents, title }: { contents: string; title: string } = $props();

  const notebook = $derived(parseNotebook(contents));

  function drawMarkdown(source: string) {
    return (host: HTMLElement) => {
      host.replaceChildren(renderSection(source));
    };
  }
</script>

<div class="min-h-0 flex-1 @container overflow-auto" data-testid="notebook-file-preview" aria-label={title}>
  {#if !notebook}
    <p role="alert" class="m-auto p-6 text-center text-workspace-chrome text-(--solus-status-error)">
      This notebook could not be read. Select Source to see the file.
    </p>
  {:else if notebook.cells.length === 0}
    <p class="p-6 text-center text-workspace-chrome text-(--solus-text-tertiary)">This notebook has no cells.</p>
  {:else}
    <article class="mx-auto flex w-full max-w-[52rem] select-text flex-col gap-5 px-3 py-4 @md:px-8 @md:py-6" aria-label={title}>
      {#each notebook.cells as cell, cellIndex (cellIndex)}
        {#if cell.kind === "markdown"}
          <div class="prose min-w-0 max-w-none break-words text-(--solus-text-primary) [&>:first-child]:mt-0 [&>:last-child]:mb-0" {@attach drawMarkdown(cell.source)}></div>
        {:else if cell.kind === "raw" && !cell.outputs.length}
          <pre class="m-0 overflow-x-auto font-mono text-xs leading-relaxed whitespace-pre-wrap">{cell.source}</pre>
        {:else if cell.source || cell.outputs.length}
          <section aria-label="Code cell {cellIndex + 1}" class="min-w-0 overflow-hidden rounded-lg border border-(--solus-container-border)">
            {#if cell.source}
              <div class="flex items-baseline bg-(--solus-code-bg)">
                {#if cell.kind === "code"}
                  <span class="shrink-0 select-none pl-3 font-mono text-[11px] tabular-nums text-muted-foreground" title="Execution count">[{cell.executionCount ?? " "}]</span>
                {/if}
                <div class="min-w-0 flex-1">
                  <CodeBlock text={cell.source} lang={cell.kind === "code" ? notebook.language : undefined} showHeader={false} />
                </div>
              </div>
            {/if}
            {#if cell.outputs.length}
              <details open class="group/output border-(--solus-container-border)" class:border-t={!!cell.source}>
                <summary class="flex cursor-pointer list-none items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-muted-foreground hover:bg-(--wash-1) focus-visible:outline-ring [&::-webkit-details-marker]:hidden">
                  <ChevronRight size={12} class="group-open/output:rotate-90" />
                  {cell.outputs.length > 1 ? `${cell.outputs.length} outputs` : "Output"}
                </summary>
                <div class="flex min-w-0 flex-col gap-2 px-4 pb-3">
                  {#each cell.outputs as output, outputIndex (outputIndex)}
                    {#if output.kind === "image"}
                      <img src={output.src} alt={output.alt} class="h-auto max-w-full self-start rounded bg-white" loading="lazy" decoding="async" />
                    {:else}
                      <pre class="m-0 overflow-x-auto font-mono text-xs leading-relaxed whitespace-pre-wrap break-words {output.isError ? 'text-(--solus-status-error)' : 'text-foreground'}">{output.text}</pre>
                    {/if}
                  {/each}
                </div>
              </details>
            {/if}
          </section>
        {/if}
      {/each}
    </article>
  {/if}
</div>
