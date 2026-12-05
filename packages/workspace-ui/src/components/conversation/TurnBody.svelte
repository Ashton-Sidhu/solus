<script lang="ts">
  import type { Snippet } from "svelte";

  let { visible, children }: { visible: boolean; children: Snippet } = $props();
  let hasMounted = $state(false);

  $effect(() => {
    if (visible) hasMounted = true;
  });
</script>

{#if visible || hasMounted}
  {@render children()}
{/if}
