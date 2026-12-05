<script lang="ts">
  import type { Snippet } from "svelte";

  let { ordered = false, start = 1, children }: {
    ordered?: boolean;
    start?: number;
    children?: Snippet;
  } = $props();
</script>

{#if ordered}
  <ol {start} dir="auto">{@render children?.()}</ol>
{:else}
  <ul dir="auto">{@render children?.()}</ul>
{/if}
