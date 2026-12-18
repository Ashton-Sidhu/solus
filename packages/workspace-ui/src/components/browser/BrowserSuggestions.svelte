<script lang="ts">
  import { Bookmark, History, Star } from "@lucide/svelte";
  import { ADDRESS_SUGGESTION_DELAY_MS } from "@solus/client-core/browser-address";
  import * as Popover from "../ui/popover";
  import { LibraryStore, type LibraryLocation } from "../../contexts/browser/library.store.svelte";
  let { location, anchor, query, onOpen, onDismiss }: {
    anchor: HTMLElement;
    location: LibraryLocation;
    query: string;
    onOpen: (url: string) => void;
    onDismiss: () => void;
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
    const timer = setTimeout(() => void library.load(scope, text), ADDRESS_SUGGESTION_DELAY_MS);
    return () => clearTimeout(timer);
  });
</script>

{#if items.length}
  <Popover.Root open onOpenChange={(open) => { if (!open) onDismiss(); }}>
    <Popover.Content
      data-browser-suggestions
      customAnchor={anchor}
      align="start"
      sideOffset={6}
      collisionPadding={8}
      trapFocus={false}
      onOpenAutoFocus={(event) => event.preventDefault()}
      onCloseAutoFocus={(event) => event.preventDefault()}
      class="max-h-[min(16rem,var(--bits-popover-content-available-height))] w-[max(20rem,var(--bits-popover-anchor-width))] max-w-(--bits-popover-content-available-width) overflow-y-auto overscroll-contain rounded-xl bg-(--solus-menu-bg) p-1 shadow-[shadow:var(--solus-menu-shadow)] ring-0"
    >
      <section bind:this={list} class="text-workspace-chrome flex min-w-0 flex-col gap-0.5" aria-label="Bookmarks and recent pages">
        {#each items as item, index}
          <button type="button" class="flex min-w-0 items-center gap-2 rounded-lg px-2 py-1.5 text-left hover:bg-[var(--wash-2)] {selected === index ? 'bg-[var(--wash-2)]' : ''}" title={item.url} onmousedown={(event) => event.preventDefault()} onclick={() => onOpen(item.url)}>
            {#if item.collection === "history"}
              <History class="size-3.5 shrink-0" aria-hidden="true" />
              <span class="sr-only">History</span>
            {:else if item.favorite}
              <Star class="size-3.5 shrink-0" />
            {:else}
              <Bookmark class="size-3.5 shrink-0" />
            {/if}
            <span class="max-w-[52%] truncate">{item.title}</span>
            <span class="text-chrome-dense min-w-0 flex-1 truncate text-(--solus-text-secondary)">{item.url}</span>
            {#if item.collection !== "history"}
              <span class="text-chrome-dense capitalize text-(--solus-text-secondary)">{item.collection}</span>
            {/if}
          </button>
        {/each}
      </section>
    </Popover.Content>
  </Popover.Root>
{/if}
