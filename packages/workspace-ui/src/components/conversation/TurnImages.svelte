<script lang="ts">
  import { SvelteSet } from "svelte/reactivity";
  import { nearViewport } from "../../lib/near-viewport";
  import type { BrowserSnapshotRef } from "@solus/contracts/browser-types";
  import type { Message } from "@solus/contracts/types";
  import { browserSnapshotLabel } from "@solus/client-core/browser-snapshot-label";
  import * as Carousel from "../ui/carousel";
  import Media from "../media/Media.svelte";
  import { getMarkdownImageContext } from "./lib/markdown-image";
  import { messageImages } from "./lib/turn-images";
  import { requestFilePreview } from "../../lib/filePreview";
  import { snapshotHref } from "../browser/lib/snapshot-card";

  let { message, serverId, tabId, snapshots, getGallery }: { message: Message; serverId?: string; tabId: string; snapshots: readonly BrowserSnapshotRef[]; getGallery: () => string[] } = $props();
  const context = getMarkdownImageContext();
  const visibleTiles = new SvelteSet<number>();
  const tiles = $derived(message.browserSnapshot
    ? [{ href: snapshotHref(message.browserSnapshot), label: browserSnapshotLabel(message.browserSnapshot), format: "PNG" }]
    : messageImages(message));

  function open(href: string) {
    requestFilePreview({
      path: href,
      mediaKind: "image",
      gallery: getGallery(),
      snapshots,
      tabId,
      source: { serverId: serverId ?? context?.serverId(), cwd: context?.cwd(), ctx: context?.ctx() },
    });
  }
</script>

{#each tiles as tile, index (index)}
  <Carousel.Item class="basis-34 ps-2">
  <button
    type="button"
    class="my-1 w-32 shrink-0 cursor-zoom-in rounded-lg border border-border/50 bg-muted/20 p-2 text-left hover:bg-muted/50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
    aria-label="Open {tile.label}"
    onclick={() => open(tile.href)}
  >
    <div use:nearViewport={() => visibleTiles.add(index)} class="h-14 overflow-hidden rounded-sm [&_img]:h-full [&_img]:w-full [&_img]:object-contain">
      {#if visibleTiles.has(index)}
        <Media href={tile.href} text={tile.label} />
      {/if}
    </div>
    <span class="mt-1.5 block truncate text-chrome-dense" title={tile.label}>{tile.label}</span>
    <span class="block text-chrome-dense text-muted-foreground">{tile.format}</span>
  </button>
  </Carousel.Item>
{/each}
