<script lang="ts">
  import { outsideApps } from "./outside-apps.svelte";
</script>

{#if outsideApps.copyFallback}
  {@const fallback = outsideApps.copyFallback}
  {#await import("./OutsideAppsCopyFallback.svelte") then { default: OutsideAppsCopyFallback }}
    <OutsideAppsCopyFallback kind={fallback.kind} value={fallback.value} onClose={() => outsideApps.closeCopyFallback()} />
  {/await}
{/if}
