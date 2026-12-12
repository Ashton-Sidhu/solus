<script lang="ts">
  import {
    Axis,
    Chart,
    Highlight,
    Points,
    Svg,
    Text,
    Tooltip,
    type TextProps,
  } from "layerchart";
  import type { TrendPoint } from "../../insights/lib/chart-shape";
  import { TIME_AXIS_INSET_PX, TIME_AXIS_LABEL_GAP_PX } from "../../insights/lib/chart-axis";
  import { axisInstantFormat, formatClock, formatDayClock, formatDuration } from "../../insights/lib/format";

  interface Props {
    points: TrendPoint[];
    onSelect: (point: TrendPoint) => void;
  }

  let { points, onSelect }: Props = $props();

  const COLOR = "var(--solus-art-5)";

  const finished = $derived(points.filter((point) => !point.failed));
  const failed = $derived(points.filter((point) => point.failed));

  const from = $derived(points.reduce((min, point) => Math.min(min, point.at), Infinity));
  const to = $derived(points.reduce((max, point) => Math.max(max, point.at), -Infinity));
  const spansDays = $derived(to - from > 24 * 60 * 60 * 1000);

  const FAILED_COLOR = "var(--solus-art-negative)";

  const timeTicks = $derived(
    [0, 1, 2, 3].map((step) => Math.round(from + ((to - from) / 3) * step)),
  );

  function formatInstant(at: number): string {
    return spansDays ? formatDayClock(at) : formatClock(at);
  }

  const formatTick = $derived(axisInstantFormat(to - from));
</script>

<div class="h-48 w-full [@media(min-height:1000px)]:h-64 cursor-pointer">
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
          if (detail.data) onSelect(detail.data);
        },
      }}
    >
      <Svg>
        <Axis
          placement="left"
          grid={{ class: "stroke-[var(--hairline)]" }}
          ticks={3}
          tickMarks={false}
          format={(value: unknown) => formatDuration(Number(value))}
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
        <Points data={finished} r={3.5} fill={COLOR} class="stroke-2 stroke-(--card)" />
        {#if failed.length > 0}
          <Points data={failed} r={3.5} fill={FAILED_COLOR} class="stroke-2 stroke-(--card)" />
        {/if}
        <Highlight
          axis="both"
          lines={{ class: "stroke-[var(--hairline-strongest)]" }}
          points={{
            r: 4.5,
            class: "stroke-2 fill-(--card)",
            style: `stroke:${COLOR}`,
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
            <span class="flex items-baseline gap-1.5">
              <span
                class="text-insights-summary font-medium tabular-nums"
                style="color:{data.failed ? FAILED_COLOR : 'var(--foreground)'}"
                >{formatDuration(data.value)}</span
              >
              <span class="text-muted-foreground">duration</span>
            </span>
            {#if data.failed}
              <span style="color:{FAILED_COLOR}">failed</span>
            {/if}
            <span class="text-muted-foreground">Click to open</span>
          </div>
        {/snippet}
      </Tooltip.Root>
    </Chart>
  {/key}
</div>
