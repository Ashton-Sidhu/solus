<script lang="ts">
  import type { Snippet } from "svelte";

  let { figure, label, children }: { figure: string; label: string; children: Snippet } = $props();
</script>

<div class="min-w-0">
  <h2 class="text-[2.625rem] leading-none font-semibold tracking-[-0.035em] tabular-nums" aria-label="{label}: {figure}">{figure}</h2>
  <div class="flex flex-col gap-0.5 pt-3 text-insights-table text-muted-foreground tabular-nums">{@render children()}</div>
</div>
