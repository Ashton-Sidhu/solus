<script lang="ts">
  import { X as ClearIcon } from "@lucide/svelte";
  import { tick } from "svelte";
  import { runtime } from "../../../contexts";
  import { Input } from "../../ui/input";
  import { findStep, groupSteps, matchingSteps, stepsWithin, type StepTree } from "../lib/turn-steps";
  import type { TimeSelection } from "../lib/volume";
  import StepLanes from "./StepLanes.svelte";
  import StepWaterfall from "./StepWaterfall.svelte";

  interface Props {
    tree: StepTree;
    runNumbers: ReadonlyMap<string, number>;
    selectedId: string | null;
    onSelect: (stepId: string | null) => void;
  }

  let { tree, runNumbers, selectedId, onSelect }: Props = $props();

  let period = $state.raw<TimeSelection | null>(null);
  let scroller = $state<HTMLElement | null>(null);
  let finding = $state(false);
  let query = $state("");
  let findEl = $state<HTMLInputElement | null>(null);

  const domain = $derived(period ?? { from: 0, to: Math.max(1, tree.totalMs) });
  const shown = $derived(matchingSteps(stepsWithin(tree.steps, period), query));
  const rows = $derived(query.trim() ? shown : groupSteps(shown));

  export async function openFind(): Promise<void> {
    finding = true;
    await tick();
    if (!runtime.shouldSuppressFocus) findEl?.focus();
  }

  export function closeTopLayer(): boolean {
    if (finding) {
      closeFind();
      return true;
    }
    if (period) {
      period = null;
      return true;
    }
    return false;
  }

  function closeFind(): void {
    finding = false;
    query = "";
  }

  function findKey(event: KeyboardEvent): void {
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    closeFind();
  }
</script>

<div
  bind:this={scroller}
  class="-mx-2.5 min-h-0 flex-1 overflow-x-hidden overflow-y-auto px-2.5 pb-8 [--step-labels:9.375rem] @max-[40rem]/turn:[--step-labels:7.5rem]"
  data-sb
>
  <div class="z-10 bg-background pt-1 pb-3 [@media(min-height:700px)]:sticky [@media(min-height:700px)]:top-0">
    <StepLanes
      lanes={tree.lanes}
      totalMs={tree.totalMs}
      {period}
      onPeriodChange={(next) => (period = next)}
      {runNumbers}
      stepOf={(id) => findStep(tree.steps, id)}
      {onSelect}
    />
    {#if finding}
      <div class="mt-2 flex h-8 items-center gap-2 rounded-full bg-[var(--wash-2)] pr-1 pl-3.5 text-insights-table">
        <Input bind:ref={findEl} bind:value={query} bare type="text" placeholder="Find a step" aria-label="Find a step" onkeydown={findKey} />
        <span class="shrink-0 tabular-nums text-muted-foreground">{query.trim() ? `${shown.length} of ${tree.steps.length}` : ""}</span>
        <button type="button" class="relative flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-full text-muted-foreground hover:bg-[var(--wash-3)] hover:text-foreground pointer-coarse:tap-area" aria-label="Close find" onclick={closeFind}>
          <ClearIcon class="size-3.5" strokeWidth={1.75} aria-hidden="true" />
        </button>
      </div>
    {/if}
  </div>
  <StepWaterfall
    {rows}
    {domain}
    {selectedId}
    {onSelect}
    {scroller}
    emptyText={query.trim() ? "No step matches." : period ? "No step ran in this period." : "This turn recorded no steps."}
  />
</div>
