<script lang="ts">
  import { formatDuration, formatRoundDuration } from "../lib/format";
  import { laneMarkAt, lanePaths } from "../lib/lane-paths";
  import { instantAt, positionOf, ticksWithPeriod } from "../lib/period-selection";
  import { formatOffset, offsetStep, offsetTicks } from "../lib/time-ticks";
  import type { StepLane, StepLaneMarks, TurnStep } from "../lib/turn-steps";
  import type { TimeSelection } from "../lib/volume";
  import PeriodSelection from "../PeriodSelection.svelte";
  import TimeAxis from "../TimeAxis.svelte";

  interface Props {
    lanes: StepLaneMarks[];
    totalMs: number;
    period: TimeSelection | null;
    onPeriodChange: (period: TimeSelection | null) => void;
    runNumbers: ReadonlyMap<string, number>;
    stepOf: (stepId: string) => TurnStep | null;
    onSelect: (stepId: string) => void;
  }

  let { lanes, totalMs, period, onPeriodChange, runNumbers, stepOf, onSelect }: Props = $props();

  const LANE_HEIGHT = 24;
  const MARK_HEIGHT = 14;
  const PICK_TOLERANCE_PX = 5;
  const LANE_COLORS = {
    user: "var(--warning)",
    model: "var(--solus-art-5)",
    subagent: "var(--solus-art-4)",
    read: "var(--solus-art-4)",
    edit: "var(--solus-art-4)",
    command: "var(--solus-art-4)",
    other: "var(--solus-art-4)",
  } satisfies Record<StepLane, string>;

  let plotWidth = $state(0);
  let pointed = $state.raw<{ step: TurnStep; x: number; lane: number } | null>(null);

  const domain = $derived({ from: 0, to: Math.max(1, totalMs) });
  const maxTicks = $derived(Math.max(2, Math.floor(plotWidth / 110)));
  const ticks = $derived(offsetTicks(0, domain.to, maxTicks));
  const drawn = $derived(lanes.map((lane) => ({ ...lane, paths: lanePaths(lane.marks, plotWidth, domain.to, MARK_HEIGHT, runNumbers) })));

  function periodLabel(at: number): string {
    return formatOffset(Math.round(at / 1000) * 1000, period ? offsetStep((period.to - period.from) / 4, 4) : 1000);
  }

  function stepAt(x: number, y: number): { step: TurnStep; x: number; lane: number } | null {
    const laneIndex = Math.floor(y / LANE_HEIGHT);
    const lane = lanes[laneIndex];
    if (!lane) return null;
    const mark = laneMarkAt(lane.marks, instantAt(x, plotWidth, domain), (PICK_TOLERANCE_PX / Math.max(1, plotWidth)) * domain.to);
    const step = mark ? stepOf(mark.stepId) : null;
    return step ? { step, x, lane: laneIndex } : null;
  }

  function tap(x: number, y: number): void {
    const hit = stepAt(x, y);
    if (hit) onSelect(hit.step.id);
    else if (period && (instantAt(x, plotWidth, domain) < period.from || instantAt(x, plotWidth, domain) > period.to)) onPeriodChange(null);
  }
</script>

<div class="flex">
  <div class="w-(--step-labels) shrink-0 pr-4 text-insights-chrome">
    {#each lanes as lane (lane.lane)}
      <div class="flex h-6 items-center justify-between gap-2">
        <span class="truncate text-muted-foreground">{lane.label}</span>
        <span class="shrink-0 tabular-nums">{lane.totalMs > 0 ? formatRoundDuration(lane.totalMs) : ""}</span>
      </div>
    {/each}
  </div>
  <div class="min-w-0 flex-1">
    <div class="relative" bind:clientWidth={plotWidth} style="height:{lanes.length * LANE_HEIGHT}px">
      {#each ticks as tick (tick.at)}
        <span class="absolute inset-y-0 w-px bg-(--hairline)" style="left:{positionOf(tick.at, domain) * 100}%"></span>
      {/each}
      <svg width={plotWidth} height={lanes.length * LANE_HEIGHT} class="absolute inset-0" aria-hidden="true">
        {#each drawn as lane, index (lane.lane)}
          <g transform="translate(0 {index * LANE_HEIGHT + (LANE_HEIGHT - MARK_HEIGHT) / 2})">
            <path d={lane.paths.marks} fill={LANE_COLORS[lane.lane]} />
            <path d={lane.paths.failures} fill="var(--failure)" />
            {#each lane.paths.numbers as number (number.x)}
              <text x={number.x} y={MARK_HEIGHT / 2} dy="0.35em" class="fill-white text-[11px] dark:fill-background font-medium tabular-nums">{number.value}</text>
            {/each}
          </g>
        {/each}
      </svg>
      <PeriodSelection
        {domain}
        {period}
        live
        onChange={onPeriodChange}
        labelOf={periodLabel}
        onPoint={(x, y) => (pointed = stepAt(x, y))}
        onLeave={() => (pointed = null)}
        onTap={tap}
      />
      {#if pointed}
        <div
          class="pointer-events-none absolute z-10 flex max-w-72 -translate-x-1/2 -translate-y-full items-baseline gap-3 rounded-lg bg-popover px-2.5 py-1.5 text-insights-chrome text-popover-foreground shadow-[shadow:var(--elev-ring)]"
          style="left:clamp(5rem,{pointed.x}px,calc(100% - 5rem));top:{pointed.lane * LANE_HEIGHT}px"
        >
          <span class="truncate">{pointed.step.name}</span>
          <span class="shrink-0 tabular-nums text-muted-foreground">{formatDuration(pointed.step.workMs)}</span>
        </div>
      {/if}
    </div>
    <TimeAxis ticks={ticksWithPeriod(ticks, period, domain, periodLabel)} {domain} />
  </div>
</div>
