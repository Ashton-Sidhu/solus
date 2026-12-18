<script lang="ts">
  import { cubicOut } from "svelte/easing";
  import { Tween, prefersReducedMotion } from "svelte/motion";
  import { formatClock, formatDayClock } from "./lib/format";
  import { widenedPeriod } from "./lib/period-selection";
  import { TICK_SPACING_PX, instantTicks } from "./lib/time-ticks";
  import {
    POINT_TONES,
    bucketBars,
    clearestLabelX,
    measureScale,
    placePoints,
    placedPointAt,
    pointPaths,
    pointReading,
    scaledY,
    slowestLabel,
    slowestShareStart,
    type GraphData,
    type GraphPoint,
    type PlacedPoint,
    type PointTone,
    type TurnMeasure,
  } from "./lib/turn-graph";
  import { isZoom, type TimeSelection } from "./lib/volume";
  import PeriodOverview from "./PeriodOverview.svelte";
  import PeriodSelection from "./PeriodSelection.svelte";
  import TimeAxis from "./TimeAxis.svelte";

  interface Props {
    graph: GraphData;
    periodGraph: GraphData | null;
    measure: TurnMeasure;
    domain: TimeSelection;
    selection: TimeSelection | null;
    onSelectionChange: (selection: TimeSelection | null) => void;
    pointedKey: string | null;
    onPointedChange: (key: string | null) => void;
    onOpenPoint: (point: GraphPoint) => void;
    label: string;
    heightClass?: string;
  }

  let {
    graph,
    periodGraph,
    measure,
    domain,
    selection,
    onSelectionChange,
    pointedKey,
    onPointedChange,
    onOpenPoint,
    label,
    heightClass = "h-52 [@media(min-height:1000px)]:h-60",
  }: Props = $props();

  const TONE_CLASS = {
    finished: "stroke-[color-mix(in_oklch,var(--foreground)_34%,var(--background))]",
    running: "stroke-(--solus-art-5)",
    stopped: "stroke-(--warning)",
    failed: "stroke-(--failure)",
  } satisfies Record<PointTone, string>;
  const TOOLTIP_WIDTH_PX = 248;
  const MIN_WIDTH_FOR_LABEL_PX = 560;
  const OVERVIEW_DOT_WIDTH_PX = 2.5;
  const ZOOM_MS = 260;
  const DAY_MS = 86_400_000;
  const SHORTEST_PERIOD_MS = 600_000;

  let width = $state(0);
  let height = $state(0);
  let hovered = $state.raw<PlacedPoint | null>(null);
  let previewed = $state.raw<TimeSelection | null>(null);

  const period = $derived(previewed ?? selection);
  const target = $derived(period ?? domain);
  const view = Tween.of(() => ({ from: target.from, to: target.to }), {
    easing: cubicOut,
    duration: (from, to) => (prefersReducedMotion.current || !isZoom(from, to) ? 0 : ZOOM_MS),
  });
  const drawn = $derived((previewed ? null : periodGraph) ?? graph);
  const points = $derived(drawn.points);
  const scale = $derived(graph.points ? measureScale(graph.points, measure, domain.to) : null);
  const placed = $derived(points && scale ? placePoints(points, measure, scale, view.current, width, height, domain.to) : []);
  const paths = $derived(pointPaths(placed));
  const dotWidth = $derived(placed.length > width / 1.5 ? 5 : 7);
  const bars = $derived(points ? null : bucketBars(drawn.buckets, view.current, width, height));
  const slowest = $derived(points ? slowestShareStart(points, measure, period) : null);
  const pointed = $derived(hovered ?? (pointedKey ? (placed.find((entry) => entry.point.key === pointedKey) ?? null) : null));
  const instantLabel = $derived(domain.to - domain.from > DAY_MS ? formatDayClock : formatClock);
  const ticks = $derived(
    instantTicks(target.from, target.to, Math.max(2, Math.floor(width / TICK_SPACING_PX)))
      .filter((tick) => tick.at >= view.current.from && tick.at <= view.current.to)
      .map((tick) => ({ ...tick, strong: false })),
  );
  const tooltipOnLeft = $derived(hovered !== null && hovered.x + TOOLTIP_WIDTH_PX + 16 > width);

  function point(x: number, y: number): void {
    const next = placedPointAt(placed, x, y);
    if (next?.point.key === hovered?.point.key) return;
    hovered = next;
    onPointedChange(next?.point.key ?? null);
  }

  function leave(): void {
    if (!hovered) return;
    hovered = null;
    onPointedChange(null);
  }

  function tap(x: number, y: number): void {
    const tapped = placedPointAt(placed, x, y);
    if (tapped) onOpenPoint(tapped.point);
  }

  function zoom(next: TimeSelection | null): void {
    leave();
    onSelectionChange(next && widenedPeriod(next, SHORTEST_PERIOD_MS, domain));
  }
</script>

<figure class="flex min-w-0 shrink-0 flex-col {heightClass}" aria-label={label}>
  <div class="flex min-h-0 flex-1">
    <div class="relative w-10 shrink-0 text-insights-chrome tabular-nums text-muted-foreground" aria-hidden="true">
      {#if scale}
        {#each scale.ticks as tick (tick.value)}
          <span class="absolute right-2.5 -translate-y-1/2" style="top:{scaledY(tick.value, scale, height)}px">{tick.label}</span>
        {/each}
      {:else if bars && bars.top > 0}
        <span class="absolute top-0 right-2.5 -translate-y-1/2">{bars.top}</span>
      {/if}
    </div>
    <div class="relative min-w-0 flex-1 shadow-[inset_0_-1px_0_var(--hairline-strong)]" bind:clientWidth={width} bind:clientHeight={height}>
      <svg class="absolute inset-0 size-full overflow-visible" aria-hidden="true">
        {#if scale}
          {#each scale.ticks as tick (tick.value)}
            {@const y = scaledY(tick.value, scale, height)}
            <line x1="0" x2={width} y1={y} y2={y} class="stroke-(--hairline)" stroke-width="1" shape-rendering="crispEdges" />
          {/each}
          {#if slowest !== null}
            {@const y = scaledY(slowest, scale, height)}
            <line x1="0" x2={width} y1={y} y2={y} class="stroke-[color-mix(in_oklch,var(--foreground)_26%,transparent)]" stroke-width="1" stroke-dasharray="3 3" />
          {/if}
        {/if}
        {#if bars}<path d={bars.path} class="fill-[color-mix(in_oklch,var(--foreground)_22%,var(--background))]" />{/if}
        {#each POINT_TONES as tone (tone)}
          {@const path = paths.get(tone)}
          {#if path}
            <path d={path} class="fill-none {TONE_CLASS[tone]}" stroke-width={dotWidth} stroke-linecap="round" />
            {#if tone === "running"}<path d={path} class="fill-none stroke-background" stroke-width={dotWidth / 2} stroke-linecap="round" />{/if}
          {/if}
        {/each}
      </svg>
      {#if scale && slowest !== null && width >= MIN_WIDTH_FOR_LABEL_PX}
        {@const y = scaledY(slowest, scale, height)}
        <span
          class="pointer-events-none absolute -translate-1/2 rounded-full bg-background px-2 text-insights-chrome whitespace-nowrap tabular-nums text-muted-foreground"
          style="left:{clearestLabelX(placed, y, width)}px;top:{y}px"
        >{slowestLabel(slowest, measure)}</span>
      {/if}
      <PeriodSelection domain={target} period={null} onChange={zoom} labelOf={instantLabel} onPoint={point} onLeave={leave} onTap={tap} />
      {#if pointed}
        <span
          class="pointer-events-none absolute size-4 -translate-1/2 rounded-full bg-foreground shadow-[inset_0_0_0_1.5px_var(--foreground),inset_0_0_0_4px_var(--background)]"
          style="left:{pointed.x}px;top:{pointed.y}px"
          aria-hidden="true"
        ></span>
      {/if}
      {#if hovered}
        <div
          class="pointer-events-none absolute z-10 flex w-62 flex-col gap-0.5 rounded-[10px] bg-(--solus-tx-card-bg) px-3 py-2 text-insights-chrome shadow-[shadow:0_0_0_0.5px_color-mix(in_oklch,var(--foreground)_12%,transparent),0_8px_24px_-8px_color-mix(in_oklch,var(--foreground)_22%,transparent)]"
          style="left:{tooltipOnLeft ? hovered.x - TOOLTIP_WIDTH_PX - 12 : hovered.x + 12}px;top:{Math.min(hovered.y, height - 44)}px"
          aria-hidden="true"
        >
          <span class="truncate text-insights-table font-medium">{hovered.point.title || "No prompt text recorded"}</span>
          <span class="truncate tabular-nums text-muted-foreground">{instantLabel(hovered.point.at)}, {pointReading(hovered.point, measure)}</span>
        </div>
      {/if}
    </div>
  </div>
  <div class="shrink-0 pl-10"><TimeAxis {ticks} domain={view.current} /></div>
  {#if selection}
    <div class="shrink-0 pt-2 pl-10">
      <PeriodOverview
        {domain}
        period={selection}
        onPreview={(next) => (previewed = next)}
        onChange={zoom}
        labelOf={instantLabel}
      >
        {#snippet drawing(stripWidth, stripHeight)}
          {#if graph.points && scale}
            {@const stripPaths = pointPaths(placePoints(graph.points, measure, scale, domain, stripWidth, stripHeight, domain.to))}
            {#each POINT_TONES as tone (tone)}
              {@const path = stripPaths.get(tone)}
              {#if path}<path d={path} class="fill-none {TONE_CLASS[tone]}" stroke-width={OVERVIEW_DOT_WIDTH_PX} stroke-linecap="round" />{/if}
            {/each}
          {:else if !graph.points}
            <path d={bucketBars(graph.buckets, domain, stripWidth, stripHeight).path} class="fill-[color-mix(in_oklch,var(--foreground)_22%,var(--background))]" />
          {/if}
        {/snippet}
      </PeriodOverview>
    </div>
  {/if}
</figure>
