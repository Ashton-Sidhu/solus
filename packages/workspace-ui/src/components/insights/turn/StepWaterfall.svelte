<script lang="ts">
  import {
    ChevronRight as ClosedIcon,
    CornerDownRight as SubagentIcon,
    File as ReadIcon,
    MessageSquare as ReplyIcon,
    PencilLine as EditIcon,
    Settings2 as SolusIcon,
    Terminal as CommandIcon,
    User as UserIcon,
    Wrench as OtherIcon,
  } from "@lucide/svelte";
  import { tick, untrack, type Component } from "svelte";
  import { SvelteSet } from "svelte/reactivity";
  import { formatDuration } from "../lib/format";
  import { placeSegment } from "../lib/lane-paths";
  import { positionOf } from "../lib/period-selection";
  import { rowWindow } from "../lib/row-window";
  import { offsetTicks } from "../lib/time-ticks";
  import {
    idsOpenFor,
    isStepGroup,
    mergeSegments,
    stepLines,
    type SegmentRole,
    type StepGroup,
    type StepKind,
    type StepLine,
    type TurnStep,
  } from "../lib/turn-steps";
  import type { TimeSelection } from "../lib/volume";
  import TimeAxis from "../TimeAxis.svelte";

  interface Props {
    rows: Array<TurnStep | StepGroup>;
    domain: TimeSelection;
    selectedId: string | null;
    onSelect: (stepId: string | null) => void;
    scroller: HTMLElement | null;
    emptyText: string;
  }

  let { rows, domain, selectedId, onSelect, scroller, emptyText }: Props = $props();

  const ROW_HEIGHT = 28;
  const LABEL_SHARE = 0.03;
  const FAILED_END_PX = 3;
  const ICONS = {
    user: UserIcon,
    model: ReplyIcon,
    subagent: SubagentIcon,
    read: ReadIcon,
    edit: EditIcon,
    command: CommandIcon,
    other: OtherIcon,
    solus: SolusIcon,
  } satisfies Record<StepKind, Component>;
  const ROLE_COLORS = {
    model: "var(--solus-art-5)",
    work: "var(--solus-art-4)",
    user: "var(--warning)",
    solus: "var(--wash-4)",
  } satisfies Record<SegmentRole, string>;

  const openIds = new SvelteSet<string>();
  const treeId = $props.id();
  let list = $state<HTMLElement | null>(null);
  let plotWidth = $state(0);
  let scrollTop = $state(0);
  let viewportHeight = $state(800);
  let listTop = $state(0);
  let activeId = $state<string | null>(null);

  const lines = $derived(stepLines(rows, openIds));
  const span = $derived(Math.max(1, domain.to - domain.from));
  const gapMs = $derived(plotWidth > 0 ? (1 / plotWidth) * span : 0);
  const visible = $derived(rowWindow(scrollTop, viewportHeight, listTop, ROW_HEIGHT, lines.length));
  const ticks = $derived(offsetTicks(domain.from, domain.to, Math.max(2, Math.floor(plotWidth / 130))));
  const axisTicks = $derived(ticks.map((entry) => ({ ...entry, strong: false })));

  function measure(): void {
    if (!scroller || !list) return;
    scrollTop = scroller.scrollTop;
    viewportHeight = scroller.clientHeight;
    listTop = list.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop;
  }

  $effect(() => {
    if (!scroller || !list) return;
    untrack(measure);
    const observer = new ResizeObserver(measure);
    observer.observe(scroller);
    observer.observe(list);
    scroller.addEventListener("scroll", measure, { passive: true });
    const source = scroller;
    return () => {
      observer.disconnect();
      source.removeEventListener("scroll", measure);
    };
  });

  function showLine(index: number): void {
    if (!scroller || index < 0) return;
    measure();
    const top = listTop + index * ROW_HEIGHT;
    if (top < scroller.scrollTop + ROW_HEIGHT) scroller.scrollTop = top - ROW_HEIGHT * 2;
    else if (top + ROW_HEIGHT * 2 > scroller.scrollTop + scroller.clientHeight) scroller.scrollTop = top + ROW_HEIGHT * 3 - scroller.clientHeight;
  }

  $effect(() => {
    const stepId = selectedId;
    if (!stepId || !list) return;
    untrack(() => {
      activeId = stepId;
      for (const id of idsOpenFor(rows, stepId)) openIds.add(id);
      void tick().then(() => showLine(lines.findIndex((line) => line.id === stepId)));
    });
  });

  function toggle(line: StepLine): void {
    if (line.open) openIds.delete(line.id);
    else openIds.add(line.id);
  }

  function activate(line: StepLine): void {
    activeId = line.id;
    if (isStepGroup(line.row)) toggle(line);
    else onSelect(line.id === selectedId ? null : line.id);
  }

  function moveTo(index: number): void {
    const line = lines[Math.max(0, Math.min(lines.length - 1, index))];
    if (!line) return;
    activeId = line.id;
    if (selectedId && !isStepGroup(line.row)) onSelect(line.id);
    showLine(lines.indexOf(line));
  }

  function rowForKey(key: string, index: number): number | null {
    if (key === "ArrowDown") return index + 1;
    if (key === "ArrowUp") return Math.max(0, index - 1);
    if (key === "Home") return 0;
    return key === "End" ? lines.length - 1 : null;
  }

  function key(event: KeyboardEvent): void {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    const index = lines.findIndex((line) => line.id === activeId);
    const line = lines[index];
    const target = rowForKey(event.key, index);
    if (target !== null) moveTo(target);
    else if ((event.key === "Enter" || event.key === " ") && line) activate(line);
    else if (event.key === "ArrowRight" && line?.opens && !line.open) toggle(line);
    else if (event.key === "ArrowLeft" && line?.open) toggle(line);
    else if (event.key === "ArrowLeft" && line && line.depth > 0) moveTo(lines.findLastIndex((other, at) => at < index && other.depth < line.depth));
    else return;
    event.preventDefault();
    event.stopPropagation();
  }

  function failedIn(line: StepLine): boolean {
    return isStepGroup(line.row) ? line.row.failedCount > 0 : line.row.failed;
  }

  function durationOf(row: TurnStep | StepGroup): number {
    return isStepGroup(row) ? row.to - row.from : row.workMs;
  }
</script>

{#if lines.length === 0}
  <p class="py-10 text-center text-insights-chrome text-muted-foreground">{emptyText}</p>
{:else}
  <div class="relative">
    <div class="pointer-events-none absolute inset-y-0 right-0 left-(--step-labels)" bind:clientWidth={plotWidth}>
      {#each ticks as entry (entry.at)}
        <span class="absolute top-0 bottom-5 w-px bg-(--hairline)" style="left:{positionOf(entry.at, domain) * 100}%"></span>
      {/each}
    </div>
    <div
      bind:this={list}
      role="tree"
      tabindex="0"
      aria-label="Steps of the turn"
      aria-activedescendant={activeId ? `${treeId}-${activeId}` : undefined}
      class="group/tree relative -mx-2.5 rounded-lg outline-none"
      style="height:{lines.length * ROW_HEIGHT}px"
      onkeydown={key}
    >
      {#each lines.slice(visible.start, visible.end) as line, offset (line.id)}
        {@const row = line.row}
        {@const Icon = ICONS[row.kind]}
        {@const failed = failedIn(line)}
        {@const whole = placeSegment(row.from, row.to, domain)}
        <div
          id="{treeId}-{line.id}"
          role="treeitem"
          tabindex="-1"
          aria-level={line.depth + 1}
          aria-selected={line.id === selectedId}
          aria-expanded={line.opens ? line.open : undefined}
          class="absolute inset-x-0 flex h-7 cursor-pointer items-center rounded-md px-2.5 text-insights-table outline-none hover:bg-[var(--wash-1)] {line.id === selectedId
            ? 'bg-[var(--wash-3)] hover:bg-[var(--wash-3)]'
            : ''} {line.id === activeId ? 'group-focus-visible/tree:ring-1 group-focus-visible/tree:ring-ring group-focus-visible/tree:ring-inset' : ''}"
          style="top:{(visible.start + offset) * ROW_HEIGHT}px"
          title={isStepGroup(row) ? undefined : row.title}
          onclick={() => activate(line)}
          onkeydown={key}
        >
          <span class="flex w-(--step-labels) shrink-0 items-center gap-2 pr-4" style="padding-left:{line.depth * 14}px">
            <Icon class="size-3.5 shrink-0 text-muted-foreground" strokeWidth={1.5} aria-hidden="true" />
            <span class="min-w-0 truncate">{row.name}</span>
            {#if line.opens}
              <button
                type="button"
                tabindex="-1"
                class="relative -ml-1 flex size-3.5 shrink-0 cursor-pointer items-center justify-center text-muted-foreground hover:text-foreground pointer-coarse:tap-area"
                aria-label={line.open ? "Close the group" : "Open the group"}
                onclick={(event) => {
                  event.stopPropagation();
                  toggle(line);
                }}
              >
                <ClosedIcon class="size-3 transition-transform duration-150 motion-reduce:transition-none {line.open ? 'rotate-90' : ''}" strokeWidth={2} aria-hidden="true" />
              </button>
            {/if}
          </span>
          <span class="relative h-full min-w-0 flex-1" aria-hidden="true">
            {#each mergeSegments(row.segments, gapMs) as segment, index (index)}
              {@const placed = placeSegment(segment.from, segment.to, domain)}
              {#if placed}
                <span
                  class="absolute top-1/2 h-2.5 min-w-0.5 -translate-y-1/2"
                  style="left:{placed.left}%;width:max(2px,calc({placed.width}% - 1px));background:{ROLE_COLORS[segment.role]}"
                ></span>
              {/if}
            {/each}
            {#if whole && failed && row.to <= domain.to}
              <span
                class="absolute top-1/2 h-2.5 -translate-y-1/2 bg-(--failure)"
                style="left:max(0px,calc({whole.left + whole.width}% - {FAILED_END_PX + 1}px));width:{FAILED_END_PX}px"
              ></span>
            {/if}
            {#if whole && (durationOf(row) / span >= LABEL_SHARE || line.id === selectedId)}
              <span
                class="absolute top-1/2 -translate-y-1/2 whitespace-nowrap tabular-nums text-muted-foreground"
                style={whole.left + whole.width > 88 ? `right:calc(${100 - whole.left}% + 8px)` : `left:calc(${whole.left + whole.width}% + 8px)`}
              >
                {formatDuration(durationOf(row))}
              </span>
            {/if}
          </span>
        </div>
      {/each}
    </div>
    <div class="pl-(--step-labels)"><TimeAxis ticks={axisTicks} {domain} /></div>
  </div>
{/if}
