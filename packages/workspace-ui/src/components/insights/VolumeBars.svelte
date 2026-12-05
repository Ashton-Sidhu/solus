<script lang="ts" generics="Bucket extends { at: number; total: number }">
  import type { Snippet } from "svelte";
  import { scaleBand } from "d3-scale";
  import { curveMonotoneX } from "d3-shape";
  import { Axis, Bars, Chart, Highlight, Rule, Spline, Svg, Text, Tooltip, type TextProps } from "layerchart";
  import { TIME_AXIS_INSET_PX, TIME_AXIS_LABEL_GAP_PX } from "./lib/chart-axis";
  import { countAxisTicks, stackGapUnits, stackedSegment, type TimeSelection } from "./lib/volume";

  let {
    buckets,
    bucketWidthMs,
    series,
    ticks,
    formatTick,
    line,
    leftGutterPx,
    rightGutterPx,
    viewKey,
    emptyText = null,
    tooltip,
    onBrush,
    class: className = "",
  }: {
    buckets: Bucket[];
    bucketWidthMs: number;
    series: { key: string; fill: string; value: (bucket: Bucket) => number }[];
    ticks: number[];
    formatTick: (at: number) => string;
    line?: { value: (bucket: Bucket) => number; max: number; color: string; formatTick: (value: number) => string };
    leftGutterPx: number;
    rightGutterPx: number;
    viewKey: string;
    emptyText?: string | null;
    tooltip: Snippet<[Bucket]>;
    onBrush: (selection: TimeSelection | null) => void;
    class?: string;
  } = $props();

  let plotHeight = $state(0);
  const PLOT_TOP_PX = 4;

  const countTicks = $derived(countAxisTicks(Math.max(0, ...buckets.map((bucket) => bucket.total))));
  const countTop = $derived(countTicks[countTicks.length - 1]);
  const yMax = $derived(countTop * 1.08);
  const stackGap = $derived(stackGapUnits(yMax, plotHeight - PLOT_TOP_PX - TIME_AXIS_INSET_PX));
  const showLine = $derived(line !== undefined && line.max > 0);
  const lineScale = $derived(line && line.max > 0 ? countTop / line.max : 0);

  function below(bucket: Bucket, index: number): number {
    let sum = 0;
    for (let at = 0; at < index; at++) sum += series[at].value(bucket);
    return sum;
  }

  type BrushSelectionState = {
    x: Array<number | Date | string | null>;
    reset: () => void;
  };

  function applyBrush(state: BrushSelectionState): void {
    const [first, last] = state.x;
    if (first == null || last == null || first instanceof Date || last instanceof Date) {
      onBrush(null);
      return;
    }
    const firstBucket = Number(first);
    const lastBucket = Number(last);
    if (!Number.isFinite(firstBucket) || !Number.isFinite(lastBucket)) {
      onBrush(null);
      return;
    }
    onBrush({ from: Math.min(firstBucket, lastBucket), to: Math.max(firstBucket, lastBucket) + bucketWidthMs });
    state.reset();
  }
</script>

<div class="relative w-full cursor-crosshair {className}" bind:clientHeight={plotHeight}>
  {#key viewKey}
    <Chart
      data={buckets}
      x={(bucket: Bucket) => bucket.at}
      xScale={scaleBand().padding(0.3)}
      y={(bucket: Bucket) => bucket.total}
      yDomain={[0, yMax]}
      padding={{ left: leftGutterPx, bottom: TIME_AXIS_INSET_PX, right: rightGutterPx, top: PLOT_TOP_PX }}
      tooltipContext={{ mode: "band" }}
      brush={{
        axis: "x",
        // The selection is committed on release and immediately becomes the
        // viewport, so persistent resize rails add weight without utility.
        handleSize: 1,
        onBrushEnd: ({ brush }) => applyBrush(brush),
        // The range keeps the brush's own geometry: it sits in a panel with
        // no height, so a percentage height resolves to nothing and the drag
        // shows no range at all.
        classes: {
          range:
            // Neutral, not a hue: the range marks a time, and a colour here
            // reads as one more series beside the bars.
            "cursor-crosshair border-x border-[color-mix(in_oklch,var(--foreground)_28%,transparent)] bg-[var(--wash-3)]",
          handle: "opacity-0",
        },
      }}
    >
      <Svg>
        <Axis
          placement={showLine ? "right" : "left"}
          grid={showLine ? false : { class: "stroke-[var(--hairline)]" }}
          ticks={countTicks}
          tickMarks={false}
          format={(value: unknown) => String(Math.round(Number(value)))}
          classes={{ tickLabel: "text-xs tabular-nums fill-[var(--muted-foreground)]" }}
        />
        {#if line && showLine}
          <Axis
            placement="left"
            grid={{ class: "stroke-[var(--hairline)]" }}
            ticks={countTicks}
            tickMarks={false}
            format={(value: unknown) => line.formatTick(Number(value) / lineScale)}
            classes={{ tickLabel: "text-xs tabular-nums fill-[var(--muted-foreground)]" }}
          />
        {/if}
        <Axis
          placement="bottom"
          {ticks}
          tickMarks={false}
          tickLength={0}
          tickLabelProps={{ dy: TIME_AXIS_LABEL_GAP_PX }}
          format={(value: unknown) => formatTick(Number(value))}
          classes={{ tickLabel: "text-xs tabular-nums fill-[var(--muted-foreground)]" }}
        >
          {#snippet tickLabel({ props, index }: { props: TextProps; index: number })}
            <Text {...props} textAnchor={index === 0 ? "start" : index === ticks.length - 1 ? "end" : "middle"} />
          {/snippet}
        </Axis>
        <Highlight area={{ class: "fill-[var(--wash-2)]" }} />
        <Rule y={0} class="stroke-[var(--hairline-strongest)]" />
        {#each series as part, index (part.key)}
          <Bars
            y={(bucket: Bucket) =>
              index === 0 ? [0, part.value(bucket)] : stackedSegment(below(bucket, index), below(bucket, index) + part.value(bucket), stackGap)}
            rounded="top"
            radius={3}
            fill={part.fill}
          />
        {/each}
        {#if line && showLine}
          <Spline
            y={(bucket: Bucket) => line.value(bucket) * lineScale}
            curve={curveMonotoneX}
            stroke="var(--card)"
            class="pointer-events-none fill-none stroke-[5]"
            stroke-linecap="round"
            stroke-linejoin="round"
          />
          <Spline
            y={(bucket: Bucket) => line.value(bucket) * lineScale}
            curve={curveMonotoneX}
            stroke={line.color}
            class="pointer-events-none fill-none stroke-[2]"
            stroke-linecap="round"
            stroke-linejoin="round"
          />
        {/if}
      </Svg>
      <Tooltip.Root variant="none" classes={{ root: "rounded-lg bg-card px-2.5 py-1.5 shadow-[shadow:var(--solus-menu-shadow)]" }}>
        {#snippet children({ data }: { data: Bucket })}
          {@render tooltip(data)}
        {/snippet}
      </Tooltip.Root>
    </Chart>
  {/key}
  {#if emptyText}
    <span class="pointer-events-none absolute inset-0 flex items-center justify-center text-insights-summary text-muted-foreground">{emptyText}</span>
  {/if}
</div>
