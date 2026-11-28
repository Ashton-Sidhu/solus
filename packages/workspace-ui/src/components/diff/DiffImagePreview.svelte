<script lang="ts">
  import { resolveHostMediaUrl, type HostMediaRequest } from "../../lib/host-media-url.svelte";

  let { request, label }: { request: HostMediaRequest; label: string } = $props();
  let url = $state<string>();
  let failed = $state(false);

  $effect(() => {
    let active = true;
    void resolveHostMediaUrl({ ...request, refresh: true }).then(
      (src) => { if (active) url = src; },
      () => { if (active) failed = true; },
    );
    return () => { active = false; };
  });
</script>

<div class="grid h-60 place-items-center overflow-hidden px-3 py-2 text-center text-xs text-muted-foreground">
  {#if failed}
    <span role="status">Image preview unavailable.</span>
  {:else if url}
    <img src={url} alt={label} class="h-full min-h-0 w-full object-contain" onerror={() => { failed = true; }} />
  {:else}
    <span role="status">Loading image preview…</span>
  {/if}
</div>
