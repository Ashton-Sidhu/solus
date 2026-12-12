<script lang="ts">
  import { ChevronDown as CaretDownIcon } from "@lucide/svelte";
  import * as DropdownMenu from "../ui/dropdown-menu";
  import type { ResultRendering } from "./lib/result-shape";
  import ResultRankingChart from "./ResultRankingChart.svelte";
  import type { TimeSelection } from "./lib/volume";
  import PeriodChip from "./PeriodChip.svelte";
  import TrendGraph from "./TrendGraph.svelte";

  interface Props {
    rendering: Extract<ResultRendering, { rendering: "trend" | "ranking" }>;
    chartId: string;
    expanded: boolean;
    onMeasureChange: (name: string) => void;
    selection: TimeSelection | null;
    onSelectionChange: (selection: TimeSelection | null) => void;
  }

  let { rendering, chartId, expanded = $bindable(), onMeasureChange, selection, onSelectionChange }: Props = $props();
</script>

{#snippet measureHeading(current: string, measures: string[], detail: string)}
  <header class="flex min-h-8 items-center gap-2">
    <h2 class="text-[length:calc(var(--text-workspace-chrome)+2px)] font-medium tracking-[-0.012em]">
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
                <span class:font-medium={name === current}>{name}</span>
              </DropdownMenu.Item>
            {/each}
          </DropdownMenu.Content>
        </DropdownMenu.Root>
      {:else}
        {current}
      {/if}
    </h2>
    <span class="min-w-0 truncate text-insights-table text-muted-foreground">{detail}</span>
    {#if rendering.rendering === "trend" && selection}
      <PeriodChip period={selection} onClear={() => onSelectionChange(null)} />
    {/if}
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
    class="flex shrink-0 flex-col gap-4 px-2.5 pb-4 @max-[34rem]:px-0"
    aria-label="Trend"
  >
    {@render measureHeading(
      rendering.trend.valueColumn,
      rendering.trend.measures,
      `by ${rendering.trend.timeColumn}${rendering.trend.seriesColumn ? `, per ${rendering.trend.seriesColumn}` : ""}`,
    )}
    <div id={chartId} hidden={!expanded}>
      <TrendGraph trend={rendering.trend} {selection} {onSelectionChange} label="{rendering.trend.valueColumn} over time" />
    </div>
  </section>
{:else}
  <section
    class="flex shrink-0 flex-col gap-2 px-2.5 pt-2 pb-3 @max-[34rem]:px-0"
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
