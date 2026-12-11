<script lang="ts">
  import { positionOf, type PlacedTick } from "./lib/period-selection";
  import type { TimeSelection } from "./lib/volume";

  let { ticks, domain }: { ticks: PlacedTick[]; domain: TimeSelection } = $props();
</script>

<div class="relative h-5 text-insights-chrome tabular-nums text-muted-foreground" aria-hidden="true">
  {#each ticks as tick (tick.at)}
    {@const position = positionOf(tick.at, domain)}
    <span
      class="absolute top-1 whitespace-nowrap {position < 0.02 ? '' : position > 0.97 ? '-translate-x-full' : '-translate-x-1/2'} {tick.strong
        ? 'text-foreground'
        : ''}"
      style="left:{position * 100}%"
    >
      {tick.label}
    </span>
  {/each}
</div>
