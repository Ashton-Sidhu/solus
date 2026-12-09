<script lang="ts">
  import { onMount, tick } from "svelte";
  import { Button } from "../ui/button";
  import { FindBar } from "../ui/find-bar";
  import { createLargeMarkdownReader } from "./lib/large-markdown-reader.svelte";

  let { count, read, reload }: {
    count: number;
    read: (index: number) => Promise<string>;
    reload: () => void;
  } = $props();

  let root: HTMLElement;
  let bar: FindBar | undefined = $state();
  let reader: ReturnType<typeof createLargeMarkdownReader> | undefined = $state();
  let open = $state(false);

  export function openFind() {
    open = true;
    void tick().then(() => bar?.focusInput());
    return true;
  }

  export function focus() { root?.focus(); }

  export function closeFind() {
    if (!open) return false;
    open = false;
    void reader?.search("");
    root.focus();
    return true;
  }

  onMount(() => {
    const active = createLargeMarkdownReader(root, count, read);
    reader = active;
    void active.move(0);
    return active.destroy;
  });
</script>

<div class="flex min-h-0 flex-1 flex-col">
  {#if reader}
    {@const active = reader}
    <div class="flex flex-wrap items-center gap-1 border-b border-border px-2 py-1">
      <Button variant="ghost" size="sm" disabled={active.loading || !!active.query || !active.page} onclick={() => active.move(active.page - 1)}>Previous</Button>
      <span class="px-1 text-xs" aria-live="polite">{active.loading && !active.pageCount ? "Loading…" : `Section ${active.page + 1}`}</span>
      <Button variant="ghost" size="sm" disabled={active.loading || !!active.query || (active.end && active.page + 1 >= active.pageCount) || !!active.error} onclick={() => active.move(active.page + 1)}>Next</Button>
      {#if open}
        <FindBar bind:this={bar} query={active.query} current={active.total ? active.current + 1 : 0} total={active.total} status={active.searching ? "Searching…" : undefined}
          ariaLabel="Find in Markdown" debounceMs={120} onQueryChange={active.search}
          onNext={() => active.select(active.current + 1)} onPrev={() => active.select(active.current - 1)} onClose={closeFind} />
      {/if}
    </div>
    {#if active.error}
      <div role="alert">{active.error} <Button variant="ghost" size="sm" onclick={reload}>Reload file</Button></div>
    {/if}
  {/if}
  <div bind:this={root} tabindex="0" role="region" aria-label="Rendered Markdown" class="prose min-h-0 flex-1 overflow-auto p-3"></div>
</div>

<style>
  :global(::highlight(file-markdown-current)) {
    background-color: Highlight;
    color: HighlightText;
  }
</style>
