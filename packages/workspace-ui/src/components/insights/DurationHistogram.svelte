<script lang="ts">
  import { scaledDuration, type DurationHistogram } from "./lib/duration-plot";
  import { formatDuration } from "./lib/format";

  let { histogram, typicalMs, slowMs }: { histogram: DurationHistogram; typicalMs: number; slowMs: number } = $props();

  const typicalAt = $derived(scaledDuration(typicalMs, histogram.scale) * 100);
  const slowAt = $derived(scaledDuration(slowMs, histogram.scale) * 100);
  const showsSlow = $derived(slowAt - typicalAt > 18);
</script>

<figure class="min-w-0" aria-label="How long the calls took: half end in {formatDuration(typicalMs)}, one in 20 runs longer than {formatDuration(slowMs)}">
  <div class="relative flex h-20 items-end gap-0.5" aria-hidden="true">
    {#each histogram.bars as bar (bar.from)}
      <span class="flex h-full flex-1 items-end" title="{formatDuration(bar.from)} to {formatDuration(bar.to)}: {bar.calls.toLocaleString()} {bar.calls === 1 ? 'call' : 'calls'}">
        <span class="w-full {bar.isSlow ? 'bg-(--warning)' : 'bg-(--solus-art-4)'}" style="height:{bar.height * 100}%"></span>
      </span>
    {/each}
    <span class="pointer-events-none absolute inset-y-0 w-px bg-foreground" style="left:{typicalAt}%"></span>
  </div>
  <div class="relative h-6 whitespace-nowrap text-insights-chrome tabular-nums" aria-hidden="true">
    {#if typicalAt > 22}<span class="absolute top-1.5 left-0 text-muted-foreground">{formatDuration(histogram.scale.from)}</span>{/if}
    <span class="absolute top-1.5 {typicalAt < 8 ? '' : '-translate-x-1/2'}" style="left:{Math.min(typicalAt, 90)}%">{formatDuration(typicalMs)}</span>
    {#if showsSlow}<span class="absolute top-1.5 {slowAt > 90 ? '-translate-x-full' : '-translate-x-1/2'}" style="left:{slowAt}%">{formatDuration(slowMs)}</span>{/if}
  </div>
</figure>
