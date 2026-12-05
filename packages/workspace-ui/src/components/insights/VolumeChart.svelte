<script lang="ts">
  import { Button } from "../ui/button";
  import VolumeBars from "./VolumeBars.svelte";
  import {
    axisInstantFormat,
    formatClock,
    formatCost,
    formatCostTick,
    formatDayClock,
    formatDuration,
  } from "./lib/format";
  import {
    bucketCountForWidth,
    bucketPoints,
    bucketAxisTicks,
    costAxisMax,
    pointsWithinSelection,
    providerTotals,
    rebucketVolume,
    volumeStats,
    volumeViewport,
    type TimeSelection,
    type VolumeBucket,
    type VolumePoint,
    type VolumeStats,
  } from "./lib/volume";
  import type { MetricsTurnVolumeBucket } from "@solus/contracts/observability-types";

  interface Props {
    points: VolumePoint[];
    aggregateBuckets?: MetricsTurnVolumeBucket[];
    aggregateStats?: VolumeStats;
    heading: string;
    countLabel: string;
    from: number;
    to: number;
    selection: TimeSelection | null;
    onSelectionChange: (selection: TimeSelection | null) => void;
  }

  let {
    points,
    aggregateBuckets,
    aggregateStats,
    heading,
    countLabel,
    from,
    to,
    selection,
    onSelectionChange,
  }: Props = $props();

  let plotWidth = $state(0);
  const AXIS_GUTTER_PX = 46;

  const hasCostSignal = $derived(
    aggregateBuckets
      ? aggregateBuckets.some((bucket) => bucket.costedCount > 0)
      : points.some((point) => point.costUsd != null),
  );
  const leftGutterPx = $derived(hasCostSignal ? 64 : AXIS_GUTTER_PX);
  const rightGutterPx = $derived(hasCostSignal ? AXIS_GUTTER_PX : 12);

  const viewport = $derived(volumeViewport(from, to, selection));
  const buckets = $derived.by(() => {
    const count = bucketCountForWidth(plotWidth - leftGutterPx - rightGutterPx);
    return aggregateBuckets
      ? rebucketVolume(aggregateBuckets, viewport.from, viewport.to, count)
      : bucketPoints(points, viewport.from, viewport.to, count);
  });
  const bucketWidthMs = $derived(
    buckets.length > 1
      ? buckets[1].at - buckets[0].at
      : viewport.to - viewport.from,
  );
  const selectedPoints = $derived(pointsWithinSelection(points, selection));
  const stats = $derived(aggregateStats ?? volumeStats(selectedPoints));
  const ticks = $derived(
    bucketAxisTicks(
      buckets,
      Math.min(9, Math.max(3, Math.round(plotWidth / 190))),
    ),
  );
  const costMax = $derived(costAxisMax(buckets));
  const showCost = $derived(hasCostSignal && costMax > 0);

  const CLAUDE_FILL = "var(--insights-provider-claude)";
  const CODEX_FILL = "var(--insights-provider-codex)";
  const ANTIGRAVITY_FILL = "var(--insights-provider-antigravity)";
  const UNKNOWN_FILL =
    "color-mix(in oklch, var(--muted-foreground) 38%, var(--card))";
  const COST_STROKE = "var(--insights-cost-line)";

  const providers = $derived(providerTotals(buckets));

  const summary = $derived([
    ...(stats.totalCostUsd == null
      ? []
      : [{ label: "Spend", value: formatCost(stats.totalCostUsd) }]),
    { label: "p50", value: formatDuration(stats.p50DurationMs) },
    { label: "p95", value: formatDuration(stats.p95DurationMs) },
  ]);

  const spansDays = $derived(to - from > 24 * 60 * 60 * 1000);
  const formatInstant = $derived(spansDays ? formatDayClock : formatClock);
  const formatTick = $derived(axisInstantFormat(to - from));

  const selectionLabel = $derived(
    selection
      ? `${formatInstant(selection.from)}–${formatInstant(selection.to)}`
      : "",
  );

  function bucketLabel(bucket: VolumeBucket): string {
    return `${formatInstant(bucket.at)}–${formatInstant(bucket.at + bucketWidthMs)}`;
  }
</script>

<section
  class="flex shrink-0 flex-col gap-4 rounded-xl bg-card px-5 pt-4 pb-3 shadow-[shadow:var(--insights-card-shadow)]"
  aria-label="Volume"
>
  <header class="flex flex-col gap-3">
    <div class="flex min-h-6 flex-wrap items-center gap-x-2 gap-y-1">
      <h2 class="text-insights-summary font-medium">{heading}</h2>
      {#if selection}
        <span class="text-muted-foreground" aria-hidden="true">·</span>
        <span class="text-insights-summary text-muted-foreground tabular-nums"
          >{selectionLabel}</span
        >
        <Button
          variant="ghost"
          size="xs"
          class="text-muted-foreground hover:text-foreground"
          onclick={() => onSelectionChange(null)}
          aria-label="Reset the chart zoom">Reset</Button
        >
      {:else}
        <span class="text-xs text-muted-foreground"
          >Drag across the chart to zoom</span
        >
      {/if}
    </div>
    <div class="flex flex-wrap items-end gap-x-10 gap-y-3">
      <div class="flex items-baseline gap-2">
        <span
          class="text-[1.75rem] leading-none font-semibold tracking-tight"
          >{stats.counted.toLocaleString()}</span
        >
        <span class="text-insights-summary text-muted-foreground"
          >{countLabel.toLowerCase()}</span
        >
      </div>
      <dl class="flex flex-wrap gap-x-8 gap-y-2">
        {#each summary as stat (stat.label)}
          <div class="flex flex-col">
            <dt class="text-xs text-muted-foreground">{stat.label}</dt>
            <dd class="text-insights-summary font-medium tabular-nums">
              {stat.value}
            </dd>
          </div>
        {/each}
      </dl>
      <span class="flex-1"></span>
      <ul
        class="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground"
        aria-label="Providers"
      >
        <li class="flex items-center gap-1.5">
          <span
            class="h-2 w-2.5 rounded-[3px]"
            style="background:{CLAUDE_FILL}"
            aria-hidden="true"
          ></span>
          Claude Code
          <span class="text-foreground tabular-nums"
            >{providers.claudeCode.toLocaleString()}</span
          >
        </li>
        <li class="flex items-center gap-1.5">
          <span
            class="h-2 w-2.5 rounded-[3px]"
            style="background:{CODEX_FILL}"
            aria-hidden="true"
          ></span>
          Codex
          <span class="text-foreground tabular-nums"
            >{providers.codex.toLocaleString()}</span
          >
        </li>
        {#if providers.antigravity > 0}
          <li class="flex items-center gap-1.5">
            <span
              class="h-2 w-2.5 rounded-[3px]"
              style="background:{ANTIGRAVITY_FILL}"
              aria-hidden="true"
            ></span>
            Google Antigravity
            <span class="text-foreground tabular-nums"
              >{providers.antigravity.toLocaleString()}</span
            >
          </li>
        {/if}
        {#if providers.unknownProvider > 0}
          <li class="flex items-center gap-1.5">
            <span
              class="h-2 w-2.5 rounded-[3px]"
              style="background:{UNKNOWN_FILL}"
              aria-hidden="true"
            ></span>
            Unknown
            <span class="text-foreground tabular-nums"
              >{providers.unknownProvider.toLocaleString()}</span
            >
          </li>
        {/if}
        {#if showCost}
          <li class="flex items-center gap-1.5">
            <span
              class="h-0.5 w-3 rounded-full"
              style="background:{COST_STROKE}"
              aria-hidden="true"
            ></span>
            Spend
          </li>
        {/if}
      </ul>
    </div>
  </header>

  <div class="w-full" bind:clientWidth={plotWidth}>
    <VolumeBars
      class="h-52 sm:h-44 sm:[@media(min-height:1000px)]:h-52"
      {buckets}
      {bucketWidthMs}
      series={[
        { key: "claude", fill: "var(--insights-provider-claude-fill)", value: (bucket) => bucket.claudeCode },
        { key: "codex", fill: "var(--insights-provider-codex-fill)", value: (bucket) => bucket.codex },
        { key: "antigravity", fill: "var(--insights-provider-antigravity-fill)", value: (bucket) => bucket.antigravity },
        { key: "unknown", fill: UNKNOWN_FILL, value: (bucket) => bucket.unknownProvider },
      ]}
      {ticks}
      {formatTick}
      line={hasCostSignal ? { value: (bucket) => bucket.costUsd, max: costMax, color: COST_STROKE, formatTick: formatCostTick } : undefined}
      {leftGutterPx}
      {rightGutterPx}
      viewKey={`${viewport.from}:${viewport.to}`}
      emptyText={points.length === 0 ? "Nothing in this window" : null}
      onBrush={onSelectionChange}
    >
      {#snippet tooltip(data: VolumeBucket)}
        <div class="flex flex-col gap-0.5 text-insights-summary">
          <span class="tabular-nums whitespace-nowrap text-muted-foreground"
            >{bucketLabel(data)}</span
          >
          <span class="flex items-baseline gap-1.5">
            <span class="text-insights-summary font-medium tabular-nums"
              >{data.total}</span
            >
            <span class="text-muted-foreground"
              >{countLabel.toLowerCase()}</span
            >
          </span>
          {#if data.claudeCode > 0}
            <span class="flex items-center gap-1.5">
              <span
                class="h-1.5 w-2.5 rounded-sm"
                style="background:{CLAUDE_FILL}"
                aria-hidden="true"
              ></span>
              <span class="text-insights-summary font-medium tabular-nums"
                >{data.claudeCode}</span
              >
              <span class="text-muted-foreground">Claude Code</span>
            </span>
          {/if}
          {#if data.codex > 0}
            <span class="flex items-center gap-1.5">
              <span
                class="h-1.5 w-2.5 rounded-sm"
                style="background:{CODEX_FILL}"
                aria-hidden="true"
              ></span>
              <span class="text-insights-summary font-medium tabular-nums"
                >{data.codex}</span
              >
              <span class="text-muted-foreground">Codex</span>
            </span>
          {/if}
          {#if data.antigravity > 0}
            <span class="flex items-center gap-1.5">
              <span
                class="h-1.5 w-2.5 rounded-sm"
                style="background:{ANTIGRAVITY_FILL}"
                aria-hidden="true"
              ></span>
              <span class="text-insights-summary font-medium tabular-nums"
                >{data.antigravity}</span
              >
              <span class="text-muted-foreground">Google Antigravity</span>
            </span>
          {/if}
          {#if data.unknownProvider > 0}
            <span class="flex items-center gap-1.5">
              <span
                class="h-1.5 w-2.5 rounded-sm"
                style="background:{UNKNOWN_FILL}"
                aria-hidden="true"
              ></span>
              <span class="text-insights-summary font-medium tabular-nums"
                >{data.unknownProvider}</span
              >
              <span class="text-muted-foreground">Unknown</span>
            </span>
          {/if}
          {#if data.costedCount > 0}
            <span class="flex items-center gap-1.5">
              <span
                class="h-0.5 w-2.5 rounded-full"
                style="background:{COST_STROKE}"
                aria-hidden="true"
              ></span>
              <span class="text-insights-summary font-medium tabular-nums"
                >{formatCost(data.costUsd)}</span
              >
              <span class="text-muted-foreground"
                >{data.costedCount < data.total
                  ? `spend, ${data.costedCount} of ${data.total}`
                  : "spend"}</span
              >
            </span>
          {/if}
        </div>
      
      {/snippet}
    </VolumeBars>
  </div>
</section>
