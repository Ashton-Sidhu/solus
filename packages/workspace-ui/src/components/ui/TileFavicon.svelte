<script lang="ts">
  import type { TileFavicon } from "../../lib/tile-favicons";

  interface Props {
    favicon: TileFavicon;
    isInset?: boolean;
    onerror: () => void;
  }
  let { favicon, isInset = false, onerror }: Props = $props();
</script>

{#if favicon.fit === "fills"}
  <span class="absolute inset-0 overflow-hidden rounded-[inherit] after:absolute after:inset-0 after:rounded-[inherit] after:ring-1 after:ring-black/12 after:ring-inset dark:after:ring-white/15">
    <img src={favicon.url} alt="" aria-hidden="true" class="size-full object-cover [color-scheme:light]" {onerror} />
  </span>
{:else}
  <span
    class="absolute inset-0 flex items-center justify-center {favicon.fit === 'dark'
      ? 'dark:rounded-[inherit] dark:bg-white dark:[&>img]:size-[84%]'
      : favicon.fit === 'light'
        ? 'not-dark:rounded-[inherit] not-dark:bg-[#2E2C28] not-dark:[&>img]:size-[84%]'
        : ''}"
  >
    <img src={favicon.url} alt="" aria-hidden="true" class="{isInset ? 'size-[92%]' : 'size-full'} object-contain [color-scheme:light]" {onerror} />
  </span>
{/if}
