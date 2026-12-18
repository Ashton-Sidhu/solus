<script lang="ts">
  import SiteIcon, { getIcon } from "@iconify/svelte";
  import { browserStartCard } from "@solus/client-core/browser-start";
  import { Bookmark, Clock, Star } from "@lucide/svelte";
  import { LibraryStore, type LibraryLocation } from "../../contexts/browser/library.store.svelte";
  import { ensureIconCollections } from "../../lib/iconify";
  import { BROWSER_SITE_LOGOS } from "./lib/site-logos";

  let { location, onOpen }: { location: LibraryLocation; onOpen: (url: string) => void } = $props();
  const library = new LibraryStore();
  const icons = { Favorites: Star, "Project bookmarks": Bookmark, "Recently visited": Clock };

  let logosReady = $state(false);
  void ensureIconCollections().then(() => (logosReady = true)).catch(() => {});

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
    <section class="@container flex min-w-0 flex-col gap-3" aria-label={section.title}>
      <h2 class="text-chrome-dense flex items-center gap-2 px-1 font-medium text-(--solus-text-secondary)">
        <Icon class="size-3.5" aria-hidden="true" />
        {section.title}
      </h2>
      <div class="grid grid-cols-1 gap-2.5 @[26rem]:grid-cols-2">
        {#each section.items as item (item.url)}
          {@const card = browserStartCard(item)}
          {@const logo = logosReady && card.logo && getIcon(BROWSER_SITE_LOGOS[card.logo])}
          <button
            type="button"
            title={item.url}
            class="text-workspace-chrome flex min-h-16 min-w-0 items-center gap-3 overflow-hidden rounded-xl border border-(--hairline-strong) bg-card px-3 py-2.5 text-left shadow-xs transition-colors only:col-span-full hover:border-(--hairline-strongest) hover:bg-(--wash-1) focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none active:bg-(--wash-2)"
            onclick={() => onOpen(item.url)}
          >
            <span class="grid size-9 shrink-0 place-items-center rounded-[10px] bg-(--wash-2) font-semibold text-(--solus-text-primary)" aria-hidden="true">
              {#if item.favicon}
                <img src={item.favicon} alt="" width="22" height="22" />
              {:else if logo}
                <SiteIcon icon={logo} width={21} height={21} />
              {:else}
                {card.initial}
              {/if}
            </span>
            <span class="flex min-w-0 flex-col gap-0.5">
              <span class="truncate font-medium text-(--solus-text-primary)">{card.title}</span>
              {#if card.detail}
                <span class="text-chrome-dense truncate text-foreground/70">{card.detail}</span>
              {/if}
            </span>
          </button>
        {/each}
      </div>
    </section>
  {/each}
{/if}
