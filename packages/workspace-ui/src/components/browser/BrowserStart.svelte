<script lang="ts">
  import { Bookmark, Clock, Star } from "@lucide/svelte";
  import { LibraryStore, type LibraryLocation } from "../../contexts/browser/library.store.svelte";
  import { addressParts } from "./lib/address";

  let { location, onOpen }: { location: LibraryLocation; onOpen: (url: string) => void } = $props();
  const library = new LibraryStore();
  const icons = { Favorites: Star, "Project bookmarks": Bookmark, "Recently visited": Clock };

  $effect(() => library.watch(location.serverId));
  $effect(() => {
    void library.revision;
    void library.loadStart(location);
  });
</script>

{#if library.error}
  <button type="button" class="text-workspace-chrome text-(--solus-text-secondary) hover:underline" onclick={() => void library.loadStart(location)}>
    Could not load links. Try again
  </button>
{:else if !library.sections.length}
  <p class="text-chrome-dense text-center text-(--solus-text-secondary)" role="status">
    {library.loading ? "Loading links…" : "Favorites, project bookmarks and recent pages appear here."}
  </p>
{:else}
  {#each library.sections as section (section.title)}
    {@const Icon = icons[section.title]}
    <section class="flex min-w-0 flex-col gap-1.5" aria-label={section.title}>
      <h2 class="text-chrome-dense flex items-center gap-2 px-2.5 font-medium text-(--solus-text-secondary)">
        <Icon class="size-3.5" aria-hidden="true" />
        {section.title}
      </h2>
      <div class="@container">
        <div class="grid grid-cols-1 gap-1 {section.title === 'Favorites' ? '@[24rem]:grid-cols-2' : ''}">
          {#each section.items as item (item.url)}
            {@const host = addressParts(item.url).host}
            <button
              type="button"
              title={item.url}
              class="text-workspace-chrome flex min-w-0 items-center gap-2.5 rounded-lg px-2.5 py-2 text-left hover:bg-[var(--wash-2)] focus-visible:bg-[var(--wash-2)] {section.title === 'Favorites' ? 'bg-[var(--wash-1)]' : ''}"
              onclick={() => onOpen(item.url)}
            >
              <span class="min-w-0 flex-1 truncate">{item.title === item.url ? host : item.title || host}</span>
              {#if item.title && item.title !== item.url && item.title !== host}
                <span class="text-chrome-dense max-w-[42%] truncate text-(--solus-text-tertiary)">{host}</span>
              {/if}
            </button>
          {/each}
        </div>
      </div>
    </section>
  {/each}
{/if}
