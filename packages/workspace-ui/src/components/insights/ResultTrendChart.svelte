<script lang="ts">
  import {
    Axis,
    Chart,
    Highlight,
    Points,
    Spline,
    Svg,
    Text,
    Tooltip,
    type TextProps,
  } from "layerchart";
  import type { TrendLine, TrendPoint } from "./lib/chart-shape";
  import { TIME_AXIS_INSET_PX, TIME_AXIS_LABEL_GAP_PX } from "./lib/chart-axis";
  import { axisInstantFormat, formatClock, formatDayClock, formatMeasure } from "./lib/format";
  import { colorForSeries } from "./lib/span-palette";

  interface Props {
    lines: TrendLine[];
    mark: "points" | "line";
    valueFormat: "duration" | "number";
    hiddenSeries?: number;
    color?: string;
    valueLabel?: string;
    onSelect?: (point: TrendPoint) => void;
  }

  let {
    lines,
    mark,
    valueFormat,
    hiddenSeries = 0,
    color = "var(--solus-art-5)",
    valueLabel = "",
    onSelect,
  }: Props = $props();

  const split = $derived(lines.length > 1);
  const series = $derived(
    lines.map((line, index) => ({
      ...line,
      color: split ? colorForSeries(index) : color,
      ok: line.points.filter((point) => !point.failed),
      failed: line.points.filter((point) => point.failed),
    })),
  );
  const points = $derived(series.flatMap((line) => line.points));
  const colorByLabel = $derived(new Map(series.map((line) => [line.label, line.color])));

  const from = $derived(points.reduce((min, point) => Math.min(min, point.at), Infinity));
  const to = $derived(points.reduce((max, point) => Math.max(max, point.at), -Infinity));
  const spansDays = $derived(to - from > 24 * 60 * 60 * 1000);

  const FAILED_COLOR = "var(--solus-art-negative)";

  const timeTicks = $derived(
    [0, 1, 2, 3].map((step) => Math.round(from + ((to - from) / 3) * step)),
  );

  function formatValue(value: number): string {
    return formatMeasure(value, valueFormat);
  }

  function formatInstant(at: number): string {
    return spansDays ? formatDayClock(at) : formatClock(at);
  }

  const formatTick = $derived(axisInstantFormat(to - from));
</script>

{#if split}
  <ul class="flex flex-wrap items-center gap-x-3 gap-y-1 pb-1 pl-11.5" aria-label="Series">
    {#each series as line (line.label)}
      <li class="flex items-center gap-1.5 text-insights-summary text-muted-foreground">
        <span class="size-2 shrink-0 rounded-sm" style="background:{line.color}"></span>
        <span class="max-w-40 truncate" title={line.label}>{line.label}</span>
      </li>
    {/each}
    {#if hiddenSeries > 0}
      <li class="text-insights-summary text-muted-foreground opacity-70">
        +{hiddenSeries} more, in the table below
      </li>
    {/if}
  </ul>
{/if}

<div
  class="h-56 w-full sm:h-48 sm:[@media(min-height:1000px)]:h-64 {onSelect
    ? 'cursor-pointer'
    : 'cursor-crosshair'}"
>
  {#key points}
    <Chart
      data={points}
      x={(point: TrendPoint) => point.at}
      xDomain={[from, to]}
      y={(point: TrendPoint) => point.value}
      yDomain={[0, null]}
      padding={{ left: 46, top: 8, bottom: TIME_AXIS_INSET_PX, right: 24 }}
      tooltipContext={{
        mode: "quadtree",
        onclick: (_event: MouseEvent, detail: { data: TrendPoint | null }) => {
          if (detail.data) onSelect?.(detail.data);
        },
      }}
    >
      <Svg>
        <Axis
          placement="left"
          grid={{ class: "stroke-[var(--hairline)]" }}
          ticks={3}
          tickMarks={false}
          format={(value: unknown) => formatValue(Number(value))}
          classes={{ tickLabel: "text-insights-summary tabular-nums fill-[var(--muted-foreground)]" }}
        />
        <Axis
          placement="bottom"
          ticks={timeTicks}
          tickMarks={false}
          tickLength={0}
          tickLabelProps={{ dy: TIME_AXIS_LABEL_GAP_PX }}
          format={(value: unknown) => formatTick(Number(value))}
          classes={{ tickLabel: "text-insights-summary tabular-nums fill-[var(--muted-foreground)]" }}
        >
          {#snippet tickLabel({ props, index }: { props: TextProps; index: number })}
            <Text
              {...props}
              textAnchor={index === 0
                ? "start"
                : index === timeTicks.length - 1
                  ? "end"
                  : "middle"}
            />
          {/snippet}
        </Axis>
        {#each series as line (line.label)}
          {#if mark === "line"}
            {#each line.segments as segment, index (index)}
              {#if segment.length > 1}
                <Spline
                  data={segment}
                  stroke={line.color}
                  class="fill-none stroke-2"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                />
              {/if}
            {/each}
          {/if}
          <Points
            data={line.ok}
            r={mark === "line" ? 3 : 3.5}
            fill={line.color}
            class="stroke-2 stroke-(--card)"
          />
          {#if line.failed.length > 0}
            <Points data={line.failed} r={3.5} fill={FAILED_COLOR} class="stroke-2 stroke-(--card)" />
          {/if}
        {/each}
        <Highlight
          axis="both"
          lines={{ class: "stroke-[var(--hairline-strongest)]" }}
          points={{
            r: 4.5,
            class: "stroke-2 fill-(--card)",
            // One series has a hue to echo; several do not, so the ring stays
            // neutral rather than claiming the wrong line's identity.
            style: `stroke:${split ? "var(--foreground)" : color}`,
          }}
        />
      </Svg>
      <Tooltip.Root
        variant="none"
        classes={{
          root: "rounded-lg bg-card px-2.5 py-1.5 shadow-[shadow:var(--solus-menu-shadow)]",
        }}
      >
        {#snippet children({ data }: { data: TrendPoint })}
          <div class="flex flex-col gap-0.5 text-insights-summary">
            <span class="tabular-nums whitespace-nowrap text-muted-foreground"
              >{formatInstant(data.at)}</span
            >
            {#if data.series}
              <span class="flex items-center gap-1.5">
                <span
                  class="size-2 shrink-0 rounded-sm"
                  style="background:{colorByLabel.get(data.series) ?? color}"
                ></span>
                <span class="whitespace-nowrap">{data.series}</span>
              </span>
            {/if}
            <span class="flex items-baseline gap-1.5">
              <span
                class="text-insights-summary font-medium tabular-nums"
                style="color:{data.failed ? FAILED_COLOR : 'var(--foreground)'}"
                >{formatValue(data.value)}</span
              >
              {#if valueLabel}
                <span class="text-muted-foreground">{valueLabel}</span>
              {/if}
            </span>
            {#if data.failed}
              <span style="color:{FAILED_COLOR}">failed</span>
            {/if}
            {#if onSelect}
              <span class="text-muted-foreground">Click to open</span>
            {/if}
          </div>
        {/snippet}
      </Tooltip.Root>
    </Chart>
  {/key}
</div>
