<script lang="ts">
  import { ChevronDown as CaretDownIcon } from "@lucide/svelte";
  import * as DropdownMenu from "../ui/dropdown-menu";
  import type { ResultRendering } from "./lib/result-shape";
  import ResultRankingChart from "./ResultRankingChart.svelte";
  import ResultTrendChart from "./ResultTrendChart.svelte";

  /**
   * The chart of a query answer that is a trend or a ranking, above its table.
   * Hidden rather than unmounted when collapsed, so expanding it does not rebuild
   * the chart or lose its hover state.
   */
  interface Props {
    rendering: Extract<ResultRendering, { rendering: "trend" | "ranking" }>;
    chartId: string;
    expanded: boolean;
    onMeasureChange: (name: string) => void;
  }

  let { rendering, chartId, expanded = $bindable(), onMeasureChange }: Props = $props();
</script>

<!-- A result carries several measures and the chart draws one. Which one it
     drew is the heading, and the heading is the control that changes it — the
     answer names itself rather than hiding the choice in a toolbar. The pick
     is by column name, so re-running the same question keeps it and asking a
     different one silently falls back to that answer's own preference. -->
{#snippet measureHeading(current: string, measures: string[], detail: string)}
  <header class="flex items-baseline gap-2">
    <h2 class="text-insights-summary font-semibold">
      {#if measures.length > 1}
        <DropdownMenu.Root>
          <DropdownMenu.Trigger
            class="-mx-1 flex cursor-pointer items-center gap-1 rounded-md px-1 transition-colors hover:bg-[var(--wash-1)]"
            title="Chart another measure"
          >
            {current}
            <CaretDownIcon size={10} weight="bold" class="opacity-50" />
          </DropdownMenu.Trigger>
          <DropdownMenu.Content align="start" class="w-max min-w-40 max-w-[calc(100vw-2rem)] overflow-x-auto">
            {#each measures as name (name)}
              <DropdownMenu.Item class="whitespace-nowrap" onSelect={() => onMeasureChange(name)}>
                <span class:font-semibold={name === current}>{name}</span>
              </DropdownMenu.Item>
            {/each}
          </DropdownMenu.Content>
        </DropdownMenu.Root>
      {:else}
        {current}
      {/if}
    </h2>
    <span class="text-insights-summary text-muted-foreground">{detail}</span>
    <button
      type="button"
      class="ml-auto flex size-6 shrink-0 cursor-pointer items-center justify-center self-center rounded-md text-insights-summary text-muted-foreground transition-[background-color,color,scale] hover:bg-[var(--wash-1)] hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring active:scale-[0.96] pointer-coarse:tap-area"
      aria-label={expanded ? "Collapse chart" : "Expand chart"}
      aria-controls={chartId}
      aria-expanded={expanded}
      title={expanded ? "Collapse chart" : "Expand chart"}
      onclick={() => (expanded = !expanded)}
    >
      <CaretDownIcon
        class="size-[1em] transition-transform {expanded ? 'rotate-180' : ''}"
        aria-hidden="true"
      />
    </button>
  </header>
{/snippet}

{#if rendering.rendering === "trend"}
  <section
    class="flex shrink-0 flex-col gap-1.5 rounded-xl bg-card px-4 py-3 shadow-[shadow:var(--insights-card-shadow)]"
    aria-label="Trend"
  >
    {@render measureHeading(
      rendering.trend.valueColumn,
      rendering.trend.measures,
      `by ${rendering.trend.timeColumn}${rendering.trend.seriesColumn ? `, per ${rendering.trend.seriesColumn}` : ""}`,
    )}
    <div id={chartId} hidden={!expanded}>
      <ResultTrendChart
        lines={rendering.trend.lines}
        mark={rendering.trend.mark}
        valueFormat={rendering.trend.valueFormat}
        hiddenSeries={rendering.trend.hiddenSeries}
      />
    </div>
  </section>
{:else}
  <section
    class="flex shrink-0 flex-col gap-2 rounded-xl bg-card px-4 py-3 shadow-[shadow:var(--insights-card-shadow)]"
    aria-label="Ranking"
  >
    {@render measureHeading(
      rendering.ranking.valueColumn,
      rendering.ranking.measures,
      `by ${rendering.ranking.dimensionColumn}`,
    )}
    <div id={chartId} hidden={!expanded}>
      <ResultRankingChart
        bars={rendering.ranking.bars}
        valueFormat={rendering.ranking.valueFormat}
        hiddenBars={rendering.ranking.hiddenBars}
      />
    </div>
  </section>
{/if}
