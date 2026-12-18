<script lang="ts">
  import type { Snippet } from "svelte";
  import type { TurnMeasure } from "./lib/turn-graph";
  import type { TimeSelection } from "./lib/volume";
  import PeriodChip from "./PeriodChip.svelte";
  import SegmentedChoice from "./SegmentedChoice.svelte";

  interface Props {
    count: number;
    noun: string;
    sampled?: number | null;
    typical?: string | null;
    period: TimeSelection | null;
    onClearPeriod: () => void;
    measure: TurnMeasure;
    controls?: Snippet;
    onMeasureChange?: (measure: TurnMeasure) => void;
  }

  let { count, noun, sampled = null, typical = null, period, onClearPeriod, measure, onMeasureChange, controls }: Props = $props();

  const MEASURES: Array<{ id: TurnMeasure; label: string }> = [
    { id: "duration", label: "Duration" },
    { id: "cost", label: "Cost" },
    { id: "tokens", label: "Tokens" },
  ];
</script>

<header class="flex min-h-8 shrink-0 flex-wrap items-center gap-x-3 gap-y-2 text-insights-chrome">
  <h2 class="text-[length:calc(var(--text-workspace-chrome)+2px)] font-medium tracking-[-0.012em] tabular-nums" aria-live="polite">
    {count.toLocaleString()} {count === 1 ? noun : `${noun}s`}
  </h2>
  {#if period}<PeriodChip {period} onClear={onClearPeriod} />{/if}
  {#if typical}
    <span class="tabular-nums text-insights-table text-muted-foreground">{typical}</span>
  {/if}
  {#if sampled !== null}
    <span class="text-muted-foreground">{sampled.toLocaleString()} drawn</span>
  {/if}
  <span class="min-w-0 flex-1"></span>
  {#if controls}
    {@render controls()}
  {:else if onMeasureChange}
    <SegmentedChoice choices={MEASURES} value={measure} onChange={onMeasureChange} label="What the height shows" />
  {/if}
</header>
