<script lang="ts">
  import { Bookmark, Star } from "@lucide/svelte";
  import { splitHostKey } from "@solus/client-core/host-key";
  import { getWorkspaceContext } from "../../contexts";
  import { browserStore } from "../../contexts/browser/browser.store.svelte";
  import { LibraryStore } from "../../contexts/browser/library.store.svelte";
  import { toasts } from "../../lib/toasts";
  import PanelSection from "./PanelSection.svelte";

  let { serverId, projectId, projectRoot }: { serverId: string; projectId: string; projectRoot?: string } = $props();
  const session = getWorkspaceContext();
  const library = new LibraryStore();
  let collapsed = $state(false);
  let offset = $state(0);
  $effect(() => library.watch(serverId, true));
  $effect(() => {
    library.revision;
    void library.load({ serverId, projectId }, "", "project", offset);
  });

  async function visit(url: string) {
    try {
      const key = await browserStore.open(serverId, { target: { kind: "url", url, projectRoot } });
      session.openBrowser(splitHostKey(key).path, serverId);
    } catch (cause) {
      toasts.error("Could not open the bookmark", { description: cause instanceof Error ? cause.message : String(cause) });
    }
  }
</script>

{#if library.result.items.length || offset}
  <PanelSection title="Bookmarks" {collapsed} onToggle={() => collapsed = !collapsed}>
    <div class="flex flex-col gap-0.5 px-2 text-[13px] font-normal pointer-coarse:text-workspace-chrome">
      {#each library.result.items as item (item.url)}
        <button class="flex h-7 items-center gap-2 rounded-md px-2 text-left hover:bg-[var(--wash-2)]" title={item.description || item.url} onclick={() => visit(item.url)}>
          {#if item.favorite}<Star class="size-4 shrink-0" />{:else}<Bookmark class="size-4 shrink-0" />{/if}
          <span class="truncate">{item.title}</span>
        </button>
      {/each}
      {#if offset}<button onclick={() => offset -= 40}>Previous</button>{/if}
      {#if library.result.more}<button onclick={() => offset += 40}>Next</button>{/if}
    </div>
  </PanelSection>
{/if}
