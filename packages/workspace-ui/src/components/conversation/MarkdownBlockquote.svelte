<script lang="ts">
  import type { Snippet } from "svelte";

  let { children }: { children?: Snippet } = $props();
</script>

<blockquote dir="auto">{@render children?.()}</blockquote>
