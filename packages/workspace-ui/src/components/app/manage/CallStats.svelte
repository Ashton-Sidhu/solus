<script lang="ts">
  import type { AppCallStats, AppCallView } from "@solus/contracts/apps";
  import { formatDuration } from "../../insights/lib/format";
  import type { TimeSelection } from "../../insights/lib/volume";
  import { Button } from "../../ui/button";
  import TurnGraph from "../../insights/TurnGraph.svelte";
  import TurnGraphHeader from "../../insights/TurnGraphHeader.svelte";
  import SegmentedChoice from "../../insights/SegmentedChoice.svelte";
  import { callGraph } from "./lib/call-traces";

  interface Props {
    title: string;
    stats: AppCallStats | undefined;
    error: string | null;
    calls: readonly AppCallView[];
    pointedCallId: string | null;
    zoom: TimeSelection | null;
    onZoom: (zoom: TimeSelection | null) => void;
    onRetry: () => void;
    onOpenCall: (callId: string) => void;
  }
  let { title, stats, error, calls, pointedCallId = $bindable(), zoom, onZoom, onRetry, onOpenCall }: Props = $props();

  const views = [{ id: "duration", label: "Duration" }, { id: "count", label: "Count" }] as const;
  let view = $state<"count" | "duration">("duration");
  const graph = $derived(callGraph(view === "count" && stats ? stats : calls));
  const sampled = $derived(stats && view === "duration" && calls.length < stats.calls ? calls.length : null);
</script>

<section class="flex min-w-0 flex-col gap-4" aria-label={title} data-testid="app-call-stats">
  {#if stats}
    <TurnGraphHeader
      count={stats.calls}
      noun="call"
      {sampled}
      typical="{stats.failed.toLocaleString()} failed · p50 {formatDuration(stats.p50Ms)} · p95 {formatDuration(stats.p95Ms)}"
      period={zoom}
      onClearPeriod={() => onZoom(null)}
      measure="duration"
    >
      {#snippet controls()}
        <SegmentedChoice choices={views} value={view} onChange={(next) => (view = next)} label="What the height shows" />
      {/snippet}
    </TurnGraphHeader>

    {#key view}
      <TurnGraph
        {graph}
        periodGraph={null}
        measure="duration"
        domain={{ from: stats.since, to: stats.until }}
        selection={null}
        onSelectionChange={onZoom}
        pointedKey={pointedCallId}
        onPointedChange={(key) => (pointedCallId = key)}
        onOpenPoint={(point) => onOpenCall(point.key)}
        label={view === "count" ? "Call count over time" : "Call duration over time"}
      />
    {/key}
  {:else if error}
    <div class="flex flex-wrap items-center gap-3" role="alert">
      <p class="m-0 text-sm text-(--solus-text-secondary)">{error}</p>
      <Button size="sm" variant="outline" onclick={onRetry}>Try again</Button>
    </div>
  {:else}
    <p class="m-0 text-sm text-(--solus-text-tertiary)" role="status" aria-busy="true">Reading…</p>
  {/if}
</section>
