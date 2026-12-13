<script lang="ts">
  import type { AppCallStats, AppCallView } from "@solus/contracts/apps";
  import VolumeBars from "../../insights/VolumeBars.svelte";
  import { formatDuration } from "../../insights/lib/format";
  import { bucketAxisTicks, type TimeSelection } from "../../insights/lib/volume";
  import { Button } from "../../ui/button";
  import TurnGraph from "../../insights/TurnGraph.svelte";
  import TurnGraphHeader from "../../insights/TurnGraphHeader.svelte";
  import SegmentedChoice from "../../insights/SegmentedChoice.svelte";
  import { callGraph } from "./lib/call-traces";
  import { bucketRangeLabel, callBarText, callBars, callTickFormat, type CallBar } from "./lib/activity";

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
  let plotWidth = $state(0);
  const bars = $derived(stats ? callBars(stats) : []);
  const ticks = $derived(bucketAxisTicks(bars, Math.min(9, Math.max(3, Math.round(plotWidth / 190)))));
  const graph = $derived(callGraph(calls));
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

    {#if view === "duration"}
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
        label="Call duration over time"
      />
    {:else}
      <div class="w-full" bind:clientWidth={plotWidth}>
        <VolumeBars
          class="h-36"
          buckets={bars}
          bucketWidthMs={stats.bucketMs}
          series={[
            { key: "ok", fill: "color-mix(in oklch, var(--solus-accent) 50%, transparent)", value: (bar) => bar.ok },
            { key: "failed", fill: "var(--solus-art-negative)", value: (bar) => bar.failed },
          ]}
          {ticks}
          formatTick={callTickFormat(stats)}
          leftGutterPx={34}
          rightGutterPx={12}
          viewKey={`${stats.since}:${stats.until}:${stats.bucketMs}`}
          emptyText={stats.calls === 0 ? "No call in this time" : null}
          onBrush={onZoom}
        >
          {#snippet tooltip(bar: CallBar)}
            <div class="flex flex-col gap-0.5 text-xs">
              <span class="whitespace-nowrap text-muted-foreground tabular-nums">{bucketRangeLabel(bar.at, stats.bucketMs)}</span>
              <span class="whitespace-nowrap text-foreground tabular-nums">{callBarText(bar)}</span>
            </div>
          {/snippet}
        </VolumeBars>
      </div>
    {/if}
  {:else if error}
    <div class="flex flex-wrap items-center gap-3" role="alert">
      <p class="m-0 text-sm text-(--solus-text-secondary)">{error}</p>
      <Button size="sm" variant="outline" onclick={onRetry}>Try again</Button>
    </div>
  {:else}
    <p class="m-0 text-sm text-(--solus-text-tertiary)" role="status" aria-busy="true">Reading…</p>
  {/if}
</section>
