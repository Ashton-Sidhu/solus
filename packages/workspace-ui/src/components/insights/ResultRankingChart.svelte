<script lang="ts">
  import type { RankingBar } from "./lib/chart-shape";
  import { formatMeasure } from "./lib/format";

  interface Props {
    bars: RankingBar[];
    valueFormat: "duration" | "number";
    hiddenBars?: number;
  }

  let { bars, valueFormat, hiddenBars = 0 }: Props = $props();

  const largest = $derived(bars.reduce((max, bar) => Math.max(max, bar.value), 0));

  function widthOf(value: number): string {
    if (largest <= 0) return "0%";
    return `${Math.max(0, (value / largest) * 100)}%`;
  }
</script>

<ul class="flex flex-col">
  {#each bars as bar, index (index)}
    <li
      class="group flex min-h-10 items-center gap-2.5 rounded-md py-2 text-insights-summary transition-colors hover:bg-[var(--wash-1)] sm:min-h-8 sm:py-1 sm:[@media(min-height:1000px)]:min-h-10 sm:[@media(min-height:1000px)]:py-2"
    >
      <span
        class="w-24 shrink-0 truncate pl-1 text-right text-muted-foreground transition-colors group-hover:text-foreground sm:w-36"
        title={bar.label}
        >{bar.label}</span
      >
      <span
        class="relative h-6 min-w-0 flex-1 rounded-r-[4px] bg-[var(--wash-1)] sm:h-5 sm:[@media(min-height:1000px)]:h-6"
        aria-hidden="true"
      >
        <span
          class="absolute inset-y-0 left-0 rounded-r-[4px]"
          style="width:{widthOf(
            bar.value,
          )};background:color-mix(in oklch, var(--solus-art-1) 72%, var(--card))"
        ></span>
      </span>
      <span class="w-16 shrink-0 pr-1 text-right font-medium tabular-nums"
        >{formatMeasure(bar.value, valueFormat)}</span
      >
    </li>
  {/each}
</ul>
{#if hiddenBars > 0}
  <p class="pl-26.5 text-insights-summary text-muted-foreground opacity-70 sm:pl-38.5">
    +{hiddenBars} more, in the table below
  </p>
{/if}
