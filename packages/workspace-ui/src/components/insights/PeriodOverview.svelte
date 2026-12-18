<script lang="ts">
  import type { Snippet } from "svelte";
  import type { TimeSelection } from "./lib/volume";
  import PeriodSelection from "./PeriodSelection.svelte";

  interface Props {
    domain: TimeSelection;
    period: TimeSelection;
    onPreview: (period: TimeSelection | null) => void;
    onChange: (period: TimeSelection | null) => void;
    labelOf: (at: number) => string;
    drawing: Snippet<[width: number, height: number]>;
  }

  let { domain, period, onPreview, onChange, labelOf, drawing }: Props = $props();

  let width = $state(0);
  let height = $state(0);
</script>

<div
  class="relative h-7 rounded-md bg-[var(--wash-1)] pointer-coarse:h-10"
  bind:clientWidth={width}
  bind:clientHeight={height}
>
  <svg class="absolute inset-0 size-full" aria-hidden="true">{@render drawing(width, height)}</svg>
  <PeriodSelection {domain} {period} {onPreview} {onChange} {labelOf} />
</div>
