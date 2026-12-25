<script lang="ts">
  import { scaleBand } from "d3-scale";
  import { Axis, Bar, Bars, Chart, Svg } from "layerchart";
  import { ChevronRight as CaretRightIcon, X as XIcon } from "@lucide/svelte";
  import { SvelteSet } from "svelte/reactivity";
  import { fly } from "svelte/transition";
  import { TIME_AXIS_INSET_PX, TIME_AXIS_LABEL_GAP_PX } from "./lib/chart-axis";
  import { formatDuration, formatPercent } from "./lib/format";
  import { colorForStatus, labelForKind } from "./lib/span-palette";
  import {
    barExtent,
    spanAttributes,
    startOffsetLabel,
    type TraceView,
  } from "./lib/waterfall";
  import {
    activation,
    barsForLines,
    buildWaterfallTree,
    expandableIds,
    flattenTree,
    type WaterfallBar,
    type WaterfallLine,
  } from "./lib/waterfall-tree";

  interface Props {
    trace: TraceView;
  }

  let { trace }: Props = $props();

  const ROW_HEIGHT = 30;
  const AXIS_HEIGHT = TIME_AXIS_INSET_PX;
  const BAR_HEIGHT = 12;

  const tree = $derived(buildWaterfallTree(trace.rows, trace.totalMs));
  const expandable = $derived(expandableIds(tree));
  const NONE_EXPANDED: ReadonlySet<string> = new Set();
  const userExpanded = new SvelteSet<string>();
  let userExpandedTraceId = $state<string | null>(null);
  const expanded = $derived(
    userExpandedTraceId === trace.traceId ? userExpanded : NONE_EXPANDED,
  );

  const lines = $derived(flattenTree(tree, expanded));
  const lineIds = $derived(lines.map((line) => line.id));
  const bars = $derived(barsForLines(lines, tree, trace.totalMs));
  const plotHeight = $derived(AXIS_HEIGHT + lines.length * ROW_HEIGHT);
  const allExpanded = $derived(
    expandable.length > 0 && expandable.every((id) => expanded.has(id)),
  );

  let openSpanId = $state<string | null>(null);
  const openRow = $derived(trace.rows.find((row) => row.spanId === openSpanId) ?? null);

  let hoveredLineId = $state<string | null>(null);
  let hoveredBar = $state<WaterfallBar | null>(null);

  const openLineIds = $derived(
    bars.filter((bar) => bar.spanId === openSpanId).map((bar) => bar.lineId),
  );
  const highlightIds = $derived(
    new Set([...openLineIds, hoveredLineId, hoveredBar?.lineId].filter((id) => id != null)),
  );
  const highlightBands = $derived([...highlightIds].map((lineId) => ({ lineId })));

  function takeOwnership(): void {
    if (userExpandedTraceId === trace.traceId) return;
    userExpanded.clear();
    userExpandedTraceId = trace.traceId;
  }

  function setExpanded(id: string, open: boolean): void {
    takeOwnership();
    if (open) userExpanded.add(id);
    else userExpanded.delete(id);
  }

  function toggleAll(): void {
    takeOwnership();
    if (allExpanded) userExpanded.clear();
    else {
      for (const id of expandable) userExpanded.add(id);
    }
  }

  function selectSpan(spanId: string): void {
    openSpanId = openSpanId === spanId ? null : spanId;
  }

  function activate(line: WaterfallLine): void {
    const { toggleId, selectSpanId } = activation(line);
    if (toggleId) setExpanded(toggleId, !line.expanded);
    if (selectSpanId) selectSpan(selectSpanId);
  }

  function onLineKeydown(event: KeyboardEvent, line: WaterfallLine): void {
    if (line.type !== "group") return;
    if (event.key === "ArrowRight" && !line.expanded) {
      event.preventDefault();
      setExpanded(line.id, true);
    } else if (event.key === "ArrowLeft" && line.expanded) {
      event.preventDefault();
      setExpanded(line.id, false);
    }
  }

  function labelOf(line: WaterfallLine): string {
    if (hoveredBar?.lineId === line.id) return hoveredBar.label;
    return line.type === "group" ? line.group.label : line.row.label;
  }

  function titleOf(line: WaterfallLine): string {
    if (hoveredBar?.lineId === line.id) return hoveredBar.title;
    if (line.type === "group") {
      return line.group.detail ? `${line.group.label} — ${line.group.detail}` : line.group.label;
    }
    return line.row.title;
  }

  function durationOf(line: WaterfallLine): number | null {
    if (hoveredBar?.lineId === line.id) return hoveredBar.durationMs;
    return line.type === "group" ? line.group.totalMs : line.row.durationMs;
  }

  function shareOf(line: WaterfallLine): number | null {
    if (hoveredBar?.lineId === line.id) return null;
    return line.type === "group" ? line.group.share : line.row.share;
  }

  function durationColor(line: WaterfallLine): string {
    if (line.type === "span" && line.row.status === "error") return "var(--failure)";
    if (line.type === "group" && line.group.errorCount > 0) return "var(--failure)";
    const share = line.type === "group" ? line.group.share : line.row.share;
    if (line.depth > 0 && share != null && share > 0.25) return "var(--warning)";
    return "var(--muted-foreground)";
  }

  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  const openExtent = $derived.by(() => {
    if (!openRow || trace.totalMs <= 0) return null;
    const [from, to] = barExtent(openRow, trace.totalMs);
    return { left: (from / trace.totalMs) * 100, width: ((to - from) / trace.totalMs) * 100 };
  });

  function onDockKeydown(event: KeyboardEvent): void {
    if (event.key !== "Escape") return;
    event.stopPropagation();
    openSpanId = null;
  }

  const extentOf = (bar: WaterfallBar): [number, number] => [bar.from, bar.to];
  const bandOf = (item: { lineId: string }): string => item.lineId;
  const fullWidth = (): [number, number] => [0, trace.totalMs];
</script>

<div class="flex w-full items-start">
  <div class="w-52 shrink-0 @max-[40rem]:w-28">
    <div class="flex items-center" style="height:{AXIS_HEIGHT}px">
      {#if expandable.length > 0}
        <button
          type="button"
          class="cursor-pointer rounded-sm pr-1 py-0.5 text-insights-chrome text-muted-foreground outline-none transition-colors select-none hover:text-foreground focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-(--primary)"
          onclick={toggleAll}>{allExpanded ? "Collapse all" : "Expand all"}</button
        >
      {/if}
    </div>
    {#each lines as line (line.id)}
      {@const isExpandable = line.type === "group"}
      {@const isOpen = line.type === "span" && line.row.spanId === openSpanId}
      <button
        type="button"
        data-trace-line
        class="-ml-3.5 flex w-full cursor-pointer items-center gap-1 rounded-sm pr-2 text-left text-insights-chrome outline-none transition-colors select-none hover:bg-muted focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-(--primary)"
        class:font-medium={line.type === "group" || isOpen}
        style="height:{ROW_HEIGHT}px;color:{line.depth === 0
          ? 'var(--muted-foreground)'
          : 'var(--foreground)'};background:{isOpen ? 'var(--wash-2)' : 'transparent'}"
        title={titleOf(line)}
        aria-expanded={isExpandable ? line.expanded : undefined}
        onclick={() => activate(line)}
        onkeydown={(event) => onLineKeydown(event, line)}
        onmouseenter={() => (hoveredLineId = line.id)}
        onmouseleave={() => (hoveredLineId = null)}
      >
        {#each { length: line.depth } as _, level (level)}
          <span class="h-full w-1.5 shrink-0 border-l border-[var(--hairline)]"></span>
        {/each}
        <span class="flex size-2.5 shrink-0 items-center justify-center">
          {#if isExpandable}
            <CaretRightIcon
              size={9}
              weight="bold"
              class="opacity-45 transition-transform duration-150 {line.expanded ? 'rotate-90' : ''}"
            />
          {/if}
        </span>
        <span class="truncate">{labelOf(line)}</span>
        {#if line.type === "group"}
          <span
            class="shrink-0 rounded-sm bg-[var(--wash-2)] px-1 text-insights-chrome font-normal tabular-nums text-muted-foreground"
            >{line.group.memberCount}</span
          >
          {#if line.group.errorCount > 0}
            <span
              class="shrink-0 rounded-sm px-1 text-insights-chrome font-normal tabular-nums"
              style="background:color-mix(in oklch, var(--failure) 12%, transparent);color:var(--failure)"
              title="{line.group.errorCount} failed">{line.group.errorCount}</span
            >
          {/if}
        {/if}
      </button>
    {/each}
  </div>

  <div class="min-w-24 flex-1" style="height:{plotHeight}px">
    {#key trace.traceId}
      <Chart
        data={bars}
        x={extentOf}
        xDomain={[0, trace.totalMs]}
        y={bandOf}
        yScale={scaleBand()}
        yDomain={lineIds}
        padding={{ top: AXIS_HEIGHT }}
      >
        <Svg>
          <Axis
            placement="top"
            grid={{ class: "stroke-[var(--hairline)]" }}
            ticks={4}
            tickMarks={false}
            tickLength={0}
            tickLabelProps={{ dy: -TIME_AXIS_LABEL_GAP_PX }}
            format={(value: unknown) => formatDuration(Number(value))}
            classes={{ tickLabel: "text-[length:var(--text-insights-chrome)] tabular-nums fill-[var(--muted-foreground)]" }}
          />
          <Bars data={highlightBands} x={fullWidth} rounded="none" class="fill-[var(--wash-2)]" />
          {#each bars as bar (bar.id)}
            <Bar
              data={bar}
              insets={{ y: (ROW_HEIGHT - BAR_HEIGHT) / 2 }}
              rounded="all"
              radius={3}
              fill={bar.color}
              fillOpacity={bar.faded ? 0.26 : 0.92}
              class="cursor-pointer transition-[fill-opacity] duration-150"
              onclick={() => selectSpan(bar.spanId)}
              onpointerenter={() => (hoveredBar = bar)}
              onpointerleave={() => (hoveredBar = null)}
            />
          {/each}
        </Svg>
      </Chart>
    {/key}
  </div>

  <div class="w-30 shrink-0 @max-[40rem]:w-16">
    <div style="height:{AXIS_HEIGHT}px"></div>
    {#each lines as line (line.id)}
      {@const share = shareOf(line)}
      <button
        type="button"
        class="flex w-full cursor-pointer items-center justify-end gap-3 rounded-sm pl-2 outline-none transition-colors select-none hover:bg-muted focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-(--primary)"
        style="height:{ROW_HEIGHT}px;background:{line.type === 'span' &&
        line.row.spanId === openSpanId
          ? 'var(--wash-2)'
          : 'transparent'}"
        onclick={() => activate(line)}
        onmouseenter={() => (hoveredLineId = line.id)}
        onmouseleave={() => (hoveredLineId = null)}
        aria-label={line.type === "group"
          ? `Expand ${labelOf(line)}`
          : `Toggle details for ${labelOf(line)}`}
      >
        <span class="text-insights-chrome tabular-nums" style="color:{durationColor(line)}"
          >{formatDuration(durationOf(line))}</span
        >
        <span
          class="w-8 text-right text-insights-chrome tabular-nums text-muted-foreground @max-[40rem]:hidden"
          >{share == null ? "" : formatPercent(share)}</span
        >
      </button>
    {/each}
  </div>
</div>

{#if openRow?.span}
  {@const attributes = spanAttributes(openRow.span)}
  <div class="sticky bottom-0 z-20 pt-4 pb-2">
    <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
    <div
      class="flex max-h-[min(24rem,45vh)] flex-col overflow-hidden rounded-xl bg-card shadow-[0_1rem_2.5rem_-1rem_rgba(0,0,0,0.3),var(--elev-lift)] [.dark_&]:shadow-[0_1.25rem_3rem_-1rem_rgba(0,0,0,0.62),var(--elev-lift)]"
      role="group"
      aria-label="Span detail"
      tabindex="-1"
      onkeydown={onDockKeydown}
      transition:fly={{ y: 10, duration: reduceMotion ? 0 : 160 }}
    >
      <div class="shrink-0 shadow-[inset_0_-0.5px_0_var(--hairline)]">
        <div class="flex items-center gap-3 px-4 pt-3">
          <span class="min-w-0 truncate text-insights-chrome text-muted-foreground"
            >{labelForKind(openRow.span.kind)} · {openRow.span.service}</span
          >
          <span class="flex-1"></span>
          <button
            type="button"
            class="-mr-1 flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground outline-none transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-(--primary)"
            title="Close detail"
            aria-label="Close span detail"
            onclick={() => (openSpanId = null)}><XIcon size={12} weight="bold" /></button
          >
        </div>
        <div class="truncate px-4 pt-0.5 text-insights-summary font-medium">{openRow.span.name}</div>
        <div class="flex items-baseline gap-2.5 px-4 pt-1.5 pb-2.5">
          <span class="text-insights-summary font-medium tabular-nums">{formatDuration(openRow.durationMs)}</span>
          {#if openRow.share != null}
            <span class="text-insights-chrome tabular-nums text-muted-foreground"
              >{formatPercent(openRow.share)} of turn</span
            >
          {/if}
          <span class="text-insights-chrome tabular-nums text-muted-foreground"
            >{startOffsetLabel(openRow.startOffsetMs)}</span
          >
          <span class="flex-1"></span>
          <span
            class="shrink-0 text-insights-chrome"
            style="color:{openRow.span.status === 'error'
              ? colorForStatus(openRow.span.status)
              : 'var(--muted-foreground)'}">{openRow.span.status}</span
          >
        </div>
        <div class="relative h-0.5 bg-[var(--wash-2)]">
          {#if openExtent}
            <span
              class="absolute inset-y-0 bg-[var(--muted-foreground)]"
              style="left:{openExtent.left}%;width:{openExtent.width}%"
            ></span>
          {/if}
        </div>
      </div>
      <div class="flex min-h-0 flex-col gap-3.5 overflow-y-auto px-4 pt-3.5 pb-3.5" data-sb>
        {#if attributes.length === 0}
          <p class="m-0 text-insights-chrome text-muted-foreground">
            This span recorded no attributes beyond its timing.
          </p>
        {/if}
        {#if attributes.length > 0}
          <div class="grid grid-cols-2 gap-x-5 gap-y-3.5 sm:grid-cols-4">
            {#each attributes as attribute (attribute.key)}
              <div class="flex min-w-0 flex-col gap-1">
                <span class="text-insights-chrome text-muted-foreground">{attribute.key}</span>
                <span class="text-insights-chrome tabular-nums wrap-anywhere select-text">{attribute.value}</span>
              </div>
            {/each}
          </div>
        {/if}
      </div>
    </div>
  </div>
{/if}
