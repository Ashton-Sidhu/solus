<script lang="ts">
  import { barHeights, chartHeading, chartTicks, type ChartBar, type ChartUnit } from "../lib/organization-insights";

  /** Turns per day (or per hour for a short window); each bar's failed share stacked on its top. */
  interface Props {
    bars: ChartBar[];
    unit: ChartUnit;
  }

  let { bars, unit }: Props = $props();
  const tallest = $derived(Math.max(0, ...bars.map((bar) => bar.total)));
  const ticks = $derived(chartTicks(bars, unit));
</script>

<section class="flex flex-col gap-2.5 pt-5" aria-label={chartHeading(unit)}>
  <div class="flex items-center justify-between gap-4">
    <h2 class="text-[12px] leading-4 font-normal text-muted-foreground">{chartHeading(unit)}</h2>
    <div class="flex gap-3.5 text-[12px] leading-4 text-muted-foreground">
      <span class="flex items-center gap-1.5"><span class="size-2 shrink-0 rounded-[2px] bg-(--solus-surface-secondary)"></span>Finished</span>
      <span class="flex items-center gap-1.5"><span class="size-2 shrink-0 rounded-[2px] bg-(--failure)"></span>Failed</span>
    </div>
  </div>
  <div class="flex h-18 shrink-0 items-end gap-1.5">
    {#each bars as bar (bar.at)}
      {@const heights = barHeights(bar, tallest)}
      <div
        class="flex min-w-0 flex-1 basis-0 flex-col overflow-hidden rounded-[2px]"
        style:height="{heights.height}%"
        title="{bar.total.toLocaleString()} turns{bar.failed ? `, ${bar.failed} failed` : ''}"
      >
        {#if bar.failed > 0}
          <div class="shrink-0 bg-(--failure)" style:height="{heights.failed}%"></div>
        {/if}
        <div class={["flex-1", bar.isCurrent ? "bg-(--solus-text-secondary)" : "bg-(--solus-surface-secondary)"]}></div>
      </div>
    {/each}
  </div>
  <div class="flex justify-between font-mono text-[11px] leading-3.5 text-muted-foreground">
    {#each ticks as tick, index (index)}
      <span>{tick}</span>
    {/each}
  </div>
</section>
