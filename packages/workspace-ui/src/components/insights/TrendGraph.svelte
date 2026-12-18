<script lang="ts">
  import { cubicOut } from "svelte/easing";
  import { Tween, prefersReducedMotion } from "svelte/motion";
  import type { Trend } from "./lib/chart-shape";
  import { formatClock, formatDay, formatDayClock, formatMeasure } from "./lib/format";
  import { widenedPeriod } from "./lib/period-selection";
  import { colorForSeries } from "./lib/span-palette";
  import {
    bucketLength,
    countsDays,
    dotPath,
    hasRoomForDots,
    lineNames,
    linePath,
    lonePoints,
    placeTrendPoints,
    snappedPeriod,
    trendDomain,
    trendInstants,
    trendPointAt,
    trendPointsAt,
    trendTicks,
    trendY,
    valueAxis,
    type PlacedTrendPoint,
  } from "./lib/trend-graph";
  import { isZoom, type TimeSelection } from "./lib/volume";
  import PeriodOverview from "./PeriodOverview.svelte";
  import PeriodSelection from "./PeriodSelection.svelte";
  import TimeAxis from "./TimeAxis.svelte";

  interface Props {
    trend: Trend;
    selection: TimeSelection | null;
    onSelectionChange: (selection: TimeSelection | null) => void;
    label: string;
  }

  let { trend, selection, onSelectionChange, label }: Props = $props();

  const TOOLTIP_WIDTH_PX = 224;
  const ZOOM_MS = 260;
  const DAY_MS = 86_400_000;
  const SHORTEST_PERIOD_MS = 600_000;
  const plotId = $props.id();

  let width = $state(0);
  let height = $state(0);
  let pointed = $state.raw<PlacedTrendPoint[]>([]);
  let previewed = $state.raw<TimeSelection | null>(null);

  const isLine = $derived(trend.time.mark === "line");
  const isSplit = $derived(trend.lines.length > 1);
  const instants = $derived(trendInstants(trend));
  const domain = $derived(trendDomain(instants));
  const bucketMs = $derived(isLine ? bucketLength(instants) : 0);
  const target = $derived(previewed ?? selection ?? domain);
  const axis = $derived(valueAxis(trend.lines, target, trend.valueFormat));
  const settled = $derived({ from: target.from, to: target.to, top: axis.top });
  const view = Tween.of(() => settled, {
    easing: cubicOut,
    duration: (from, to) => (prefersReducedMotion.current || !isZoom(from, to) ? 0 : ZOOM_MS),
  });
  const placed = $derived(placeTrendPoints(trend.lines, view.current, width, height));
  const lone = $derived(lonePoints(trend.lines));
  const dots = $derived(!isLine || hasRoomForDots(target, bucketMs, width) ? placed : placed.filter((entry) => lone.has(entry.point)));
  const names = $derived(isSplit ? lineNames(trend, settled, height) : []);
  const ticks = $derived(
    trendTicks(target, instants, bucketMs, width)
      .filter((tick) => tick.at >= view.current.from && tick.at <= view.current.to)
      .map((tick) => ({ ...tick, strong: false })),
  );
  const instantLabel = $derived(countsDays(bucketMs) ? formatDay : domain.to - domain.from > DAY_MS ? formatDayClock : formatClock);
  const tooltipOnLeft = $derived(pointed.length > 0 && pointed[0].x + TOOLTIP_WIDTH_PX + 16 > width);

  const colorOf = (lineIndex: number): string => (isSplit ? colorForSeries(lineIndex) : "var(--solus-art-5)");

  function point(x: number, y: number): void {
    if (isLine) {
      pointed = trendPointsAt(placed, x);
      return;
    }
    const nearest = trendPointAt(placed, x, y);
    pointed = nearest ? [nearest] : [];
  }

  function leave(): void {
    pointed = [];
  }

  function change(next: TimeSelection | null, before: TimeSelection | null): void {
    leave();
    if (!next) onSelectionChange(null);
    else onSelectionChange(isLine ? snappedPeriod(next, instants, before) : widenedPeriod(next, SHORTEST_PERIOD_MS, domain));
  }
</script>

<figure class="flex h-52 min-w-0 shrink-0 flex-col [@media(min-height:1000px)]:h-60" aria-label={label}>
  <div class="flex min-h-0 flex-1">
    <div class="relative w-12 shrink-0 text-insights-chrome tabular-nums text-muted-foreground" aria-hidden="true">
      {#each axis.ticks as tick (tick.value)}
        {#if tick.value > 0}
          <span class="absolute right-2.5 -translate-y-1/2 whitespace-nowrap" style="top:{trendY(tick.value, axis.top, height)}px">{tick.label}</span>
        {/if}
      {/each}
    </div>
    <div class="relative min-w-0 flex-1 shadow-[inset_0_-1px_0_var(--hairline-strong)]" bind:clientWidth={width} bind:clientHeight={height}>
      <svg class="absolute inset-0 size-full overflow-visible" aria-hidden="true">
        <defs><clipPath id={plotId}><rect x="-1" y="-4" width={width + 2} height={height + 8} /></clipPath></defs>
        {#each axis.ticks as tick (tick.value)}
          {@const y = trendY(tick.value, axis.top, height)}
          {#if tick.value > 0}<line x1="0" x2={width} y1={y} y2={y} class="stroke-(--hairline)" stroke-width="1" shape-rendering="crispEdges" />{/if}
        {/each}
        {#if isLine && pointed.length > 0}
          <line x1={pointed[0].x} x2={pointed[0].x} y1="0" y2={height} class="stroke-(--hairline-strongest)" stroke-width="1" shape-rendering="crispEdges" />
        {/if}
        {#if isLine}
          <g clip-path="url(#{plotId})">
            {#each trend.lines as line, index (line.label)}
              <path d={linePath(line, view.current, width, height)} class="fill-none" style="stroke:{colorOf(index)}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" />
            {/each}
          </g>
        {/if}
        {#each trend.lines as line, index (line.label)}
          <path d={dotPath(dots, index, false)} class="fill-none" style="stroke:{colorOf(index)}" stroke-width="7" stroke-linecap="round" />
          <path d={dotPath(dots, index, true)} class="fill-none stroke-(--failure)" stroke-width="7" stroke-linecap="round" />
        {/each}
        {#each pointed as entry (entry.lineIndex)}
          <circle cx={entry.x} cy={entry.y} r="5" class="fill-background" style="stroke:{entry.point.failed ? 'var(--failure)' : colorOf(entry.lineIndex)}" stroke-width="2" />
        {/each}
      </svg>
      <PeriodSelection
        domain={target}
        period={null}
        onChange={(next) => change(next, null)}
        labelOf={instantLabel}
        onPoint={point}
        onLeave={leave}
        onTap={point}
      />
      {#if pointed.length > 0}
        <div
          class="pointer-events-none absolute top-0 z-10 flex w-56 flex-col gap-1 rounded-[10px] bg-(--solus-tx-card-bg) px-3 py-2 text-insights-chrome shadow-[shadow:0_0_0_0.5px_color-mix(in_oklch,var(--foreground)_12%,transparent),0_8px_24px_-8px_color-mix(in_oklch,var(--foreground)_22%,transparent)]"
          style="left:{tooltipOnLeft ? pointed[0].x - TOOLTIP_WIDTH_PX - 12 : pointed[0].x + 12}px"
          aria-hidden="true"
        >
          <span class="tabular-nums text-muted-foreground">{instantLabel(pointed[0].point.at)}{pointed[0].point.failed ? ", failed" : ""}</span>
          {#each pointed as entry (entry.lineIndex)}
            <span class="flex items-center gap-2">
              {#if isSplit}
                <span class="shrink-0 rounded-full {isLine ? 'h-0.5 w-2.5' : 'size-1.5'}" style="background:{colorOf(entry.lineIndex)}"></span>
                <span class="min-w-0 flex-1 truncate">{trend.lines[entry.lineIndex].label}</span>
              {/if}
              <span class="font-medium tabular-nums">{formatMeasure(entry.point.value, trend.valueFormat)}</span>
            </span>
          {/each}
        </div>
      {/if}
    </div>
    {#if isSplit}
      <ul class="relative w-40 shrink-0 text-insights-chrome text-muted-foreground @max-[44rem]:w-26" aria-label="Lines">
        {#each names as name (name.lineIndex)}
          <li class="absolute right-0 left-2.5 flex -translate-y-1/2 items-center gap-1.5" style="top:{name.y}px" title={name.label}>
            <span class="shrink-0 rounded-full {isLine ? 'h-0.5 w-2.5' : 'size-1.5'}" style="background:{colorOf(name.lineIndex)}"></span>
            <span class="min-w-0 truncate">{name.label}</span>
          </li>
        {/each}
      </ul>
    {/if}
  </div>
  <div class="flex shrink-0 pl-12">
    <div class="min-w-0 flex-1">
      <TimeAxis {ticks} domain={view.current} />
      {#if selection}
        <div class="pt-2">
          <PeriodOverview
            {domain}
            period={selection}
            onPreview={(next) => (previewed = next)}
            onChange={(next) => change(next, selection)}
            labelOf={instantLabel}
          >
            {#snippet drawing(stripWidth, stripHeight)}
              {@const full = { ...domain, top: valueAxis(trend.lines, domain, trend.valueFormat).top }}
              {@const stripPoints = placeTrendPoints(trend.lines, full, stripWidth, stripHeight)}
              {@const stripDots = isLine ? stripPoints.filter((entry) => lone.has(entry.point)) : stripPoints}
              {#each trend.lines as line, index (line.label)}
                {#if isLine}
                  <path d={linePath(line, full, stripWidth, stripHeight)} class="fill-none" style="stroke:{colorOf(index)}" stroke-width="1.25" stroke-linejoin="round" />
                {/if}
                <path d={dotPath(stripDots, index, false)} class="fill-none" style="stroke:{colorOf(index)}" stroke-width="2.5" stroke-linecap="round" />
                <path d={dotPath(stripDots, index, true)} class="fill-none stroke-(--failure)" stroke-width="2.5" stroke-linecap="round" />
              {/each}
            {/snippet}
          </PeriodOverview>
        </div>
      {/if}
    </div>
    {#if isSplit}
      <span class="w-40 shrink-0 truncate pt-1 pl-2.5 text-insights-chrome text-muted-foreground @max-[44rem]:w-26" title={trend.hiddenSeries > 0 ? "The table has all of them" : undefined}>
        {#if trend.hiddenSeries > 0}+{trend.hiddenSeries} more{/if}
      </span>
    {/if}
  </div>
</figure>
