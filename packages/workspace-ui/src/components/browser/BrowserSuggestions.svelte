<script lang="ts">
  import { Clock, Bookmark, Star } from "@lucide/svelte";
  import type { Snippet } from "svelte";
  import { LibraryStore, type LibraryLocation } from "../../contexts/browser/library.store.svelte";
  let { location, query, onOpen, children }: {
    location: LibraryLocation;
    query: string;
    onOpen: (url: string) => void;
    children?: Snippet<[Snippet]>;
  } = $props();
  const library = new LibraryStore();
  let selected = $state(-1);
  let list = $state<HTMLElement>();
  const items = $derived(library.result.items.slice(0, 6));
  export function move(direction: number) {
    if (!items.length) return;
    selected = selected < 0 && direction < 0 ? items.length - 1 : (selected + direction + items.length) % items.length;
    list?.children[selected]?.scrollIntoView({ block: "nearest" });
  }
  export function choice() {
    return items[selected]?.url;
  }
  $effect(() => library.watch(location.serverId));
  $effect(() => {
    library.revision;
    selected = -1;
    const scope = location, text = query;
    const timer = setTimeout(() => void library.load(scope, text), text ? 140 : 0);
    return () => clearTimeout(timer);
  });
</script>

{#snippet rows()}
  <section bind:this={list} class="text-workspace-chrome flex min-w-0 flex-col gap-0.5" aria-label="Bookmarks and recent pages">
    {#each items as item, index}
      <button type="button" class="flex min-w-0 items-center gap-2 rounded-lg px-2 py-1.5 text-left hover:bg-[var(--wash-2)] {selected === index ? 'bg-[var(--wash-2)]' : ''}" title={item.url} onmousedown={(event) => event.preventDefault()} onclick={() => onOpen(item.url)}>
        {#if item.favorite}<Star class="size-3.5 shrink-0" />{:else if item.collection === "history"}<Clock class="size-3.5 shrink-0" />{:else}<Bookmark class="size-3.5 shrink-0" />{/if}
        <span class="max-w-[52%] truncate">{item.title}</span>
        <span class="text-chrome-dense min-w-0 flex-1 truncate text-(--solus-text-secondary)">{item.url}</span>
        <span class="text-chrome-dense capitalize text-(--solus-text-secondary)">{item.collection}</span>
      </button>
    {/each}
  </section>
{/snippet}

{#if items.length}
  {#if children}
    {@render children(rows)}
  {:else}
    {@render rows()}
  {/if}
{/if}
