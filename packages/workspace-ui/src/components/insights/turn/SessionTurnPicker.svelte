<script lang="ts">
  import { ChevronDown as OpenIcon, CircleX as FailedIcon, Search as FindIcon } from "@lucide/svelte";
  import { tick } from "svelte";
  import { runtime } from "../../../contexts";
  import { Input } from "../../ui/input";
  import * as Popover from "../../ui/popover";
  import { formatDuration } from "../lib/format";
  import { rowWindow } from "../lib/row-window";
  import type { SessionSummaryView } from "../lib/session-summary";
  import { barAt, barPaths, dayLabel, sessionTurnLines, turnBars } from "../lib/session-turns";

  interface Props {
    view: SessionSummaryView;
    onOpenTurn: (traceId: string) => void;
  }

  let { view, onOpenTurn }: Props = $props();

  const SMALL_WIDTH = 184;
  const SMALL_HEIGHT = 34;
  const GRAPH_HEIGHT = 48;
  const BAR_SLOT_PX = 3;
  const ROW_HEIGHT = 34;

  let open = $state(false);
  let search = $state("");
  let onlyFailed = $state(false);
  let activeId = $state<string | null>(null);
  let graphWidth = $state(0);
  let listEl = $state<HTMLElement | null>(null);
  let searchEl = $state<HTMLInputElement | null>(null);
  let scrollTop = $state(0);
  let listHeight = $state(0);

  const listId = $props.id();
  const smallPaths = $derived(barPaths(turnBars(view.rows, Math.floor(SMALL_WIDTH / BAR_SLOT_PX)), SMALL_WIDTH, SMALL_HEIGHT));
  const bars = $derived(open ? turnBars(view.rows, Math.floor(graphWidth / BAR_SLOT_PX)) : []);
  const paths = $derived(barPaths(bars, graphWidth, GRAPH_HEIGHT));
  const failedCount = $derived(view.rows.filter((row) => row.status === "error").length);
  const now = $derived(open ? Date.now() : 0);
  const lines = $derived(open ? sessionTurnLines(view.rows, search, onlyFailed, now) : []);
  const visible = $derived(rowWindow(scrollTop, listHeight, 0, ROW_HEIGHT, lines.length));

  function showLine(id: string): void {
    const index = lines.findIndex((line) => line.id === id);
    if (index < 0 || !listEl) return;
    listEl.scrollTop = index * ROW_HEIGHT - (listEl.clientHeight - ROW_HEIGHT) / 2;
  }

  async function changeOpen(next: boolean): Promise<void> {
    open = next;
    if (!next) return;
    search = "";
    onlyFailed = false;
    activeId = view.rows.find((row) => row.isCurrent)?.traceId ?? null;
    await tick();
    if (!runtime.shouldSuppressFocus) searchEl?.focus();
    if (activeId) showLine(activeId);
  }

  function choose(traceId: string): void {
    open = false;
    onOpenTurn(traceId);
  }

  function pickBar(event: MouseEvent & { currentTarget: HTMLElement }): void {
    const bar = barAt(bars, event.clientX - event.currentTarget.getBoundingClientRect().left, graphWidth);
    if (!bar) return;
    search = "";
    onlyFailed = false;
    activeId = bar.traceId;
    void tick().then(() => showLine(bar.traceId));
  }

  function moveActive(delta: number): void {
    const turns = lines.filter((line) => line.kind === "turn");
    if (turns.length === 0) return;
    const index = turns.findIndex((line) => line.id === activeId);
    const next = turns[index < 0 ? 0 : Math.max(0, Math.min(turns.length - 1, index + delta))];
    activeId = next.id;
    const top = lines.findIndex((line) => line.id === next.id) * ROW_HEIGHT;
    if (!listEl) return;
    if (top < listEl.scrollTop) listEl.scrollTop = top - ROW_HEIGHT;
    else if (top + ROW_HEIGHT > listEl.scrollTop + listEl.clientHeight) listEl.scrollTop = top + ROW_HEIGHT - listEl.clientHeight;
  }

  function key(event: KeyboardEvent): void {
    if (event.key === "ArrowDown") moveActive(1);
    else if (event.key === "ArrowUp") moveActive(-1);
    else if (event.key === "Enter" && activeId && lines.some((line) => line.id === activeId)) choose(activeId);
    else return;
    event.preventDefault();
  }
</script>

<Popover.Root {open} onOpenChange={(next) => void changeOpen(next)}>
  <Popover.Trigger>
    {#snippet child({ props })}
      <button
        {...props}
        type="button"
        class="flex shrink-0 cursor-pointer flex-col items-end gap-1 rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-4 focus-visible:ring-offset-background"
        aria-label="Turn {view.position} of {view.turnCount} in this session. Choose a turn."
      >
        <svg width={SMALL_WIDTH} height={SMALL_HEIGHT} class="@max-[40rem]/turn:hidden" aria-hidden="true">
          <path d={smallPaths.usual} class="fill-[color-mix(in_oklch,var(--foreground)_28%,transparent)]" />
          <path d={smallPaths.failed} class="fill-(--failure)" />
          <path d={smallPaths.current} class="fill-foreground" />
        </svg>
        <span class="flex items-center gap-1 text-insights-chrome tabular-nums text-muted-foreground">
          {view.position || "—"} of {view.turnCount}
          <OpenIcon class="size-3" strokeWidth={1.75} aria-hidden="true" />
        </span>
      </button>
    {/snippet}
  </Popover.Trigger>
  <Popover.Content align="end" sideOffset={8} class="w-[min(35rem,calc(100vw-2rem))] gap-0 overflow-hidden rounded-2xl p-0" onOpenAutoFocus={(event) => event.preventDefault()}>
    <div class="flex h-11 shrink-0 items-center gap-2.5 border-b border-(--hairline) px-4">
      <FindIcon class="size-3.5 shrink-0 text-muted-foreground" strokeWidth={1.75} aria-hidden="true" />
      <Input
        bind:ref={searchEl}
        bind:value={search}
        bare
        type="text"
        placeholder="Find"
        aria-label="Find a turn in this session"
        role="combobox"
        aria-expanded="true"
        aria-controls="{listId}-list"
        aria-activedescendant={activeId ? `${listId}-${activeId}` : undefined}
        onkeydown={key}
      />
      {#if failedCount > 0}
        <button
          type="button"
          class="-mr-2 flex h-7 shrink-0 cursor-pointer items-center gap-1.5 rounded-full px-2.5 text-insights-table tabular-nums transition-colors hover:bg-[var(--wash-2)] aria-pressed:bg-[var(--wash-3)]"
          aria-pressed={onlyFailed}
          aria-label="Show only the {failedCount} failed turns"
          onclick={() => (onlyFailed = !onlyFailed)}
        >
          <FailedIcon class="size-3.5 text-(--failure)" strokeWidth={2} aria-hidden="true" />
          {failedCount}
        </button>
      {/if}
    </div>
    <div class="border-b border-(--hairline) px-4 pt-4 pb-2.5">
      <button type="button" tabindex="-1" class="block w-full cursor-pointer" aria-label="Find a turn on the graph" bind:clientWidth={graphWidth} onclick={pickBar}>
        <svg width={graphWidth} height={GRAPH_HEIGHT} class="block" aria-hidden="true">
          <path d={paths.usual} class="fill-[color-mix(in_oklch,var(--foreground)_28%,transparent)]" />
          <path d={paths.failed} class="fill-(--failure)" />
          <path d={paths.current} class="fill-foreground" />
        </svg>
      </button>
      {#if view.rows.length > 1}
        <div class="mt-1.5 flex justify-between text-insights-chrome text-muted-foreground">
          <span>{dayLabel(view.rows[0].startedAt, now)}</span>
          <span>{dayLabel(view.rows[view.rows.length - 1].startedAt, now)}</span>
        </div>
      {/if}
    </div>
    <div
      bind:this={listEl}
      bind:clientHeight={listHeight}
      id="{listId}-list"
      role="listbox"
      aria-label="Turns of this session"
      class="max-h-[min(20rem,50vh)] overflow-y-auto overscroll-contain p-1.5"
      data-sb
      onscroll={(event) => (scrollTop = event.currentTarget.scrollTop)}
    >
      {#if lines.length === 0}
        <p class="py-8 text-center text-insights-table text-muted-foreground">No turn matches.</p>
      {:else}
        <div class="relative" style="height:{lines.length * ROW_HEIGHT}px">
          {#each lines.slice(visible.start, visible.end) as line, offset (line.id)}
            {@const top = (visible.start + offset) * ROW_HEIGHT}
            {#if line.kind === "day"}
              <div role="presentation" class="absolute inset-x-0 flex h-8.5 items-center px-2.5 pt-1 text-insights-chrome text-muted-foreground" style="top:{top}px">{line.label}</div>
            {:else}
              <button
                type="button"
                id="{listId}-{line.id}"
                role="option"
                tabindex="-1"
                aria-selected={line.row.isCurrent}
                class="absolute inset-x-0 flex h-8.5 cursor-pointer items-center gap-3 overflow-hidden rounded-lg px-2.5 text-left text-insights-table hover:bg-[var(--wash-2)] {line.id === activeId
                  ? 'bg-[var(--wash-3)] hover:bg-[var(--wash-3)]'
                  : ''} {line.row.isCurrent ? 'font-semibold' : ''}"
                style="top:{top}px"
                onclick={() => choose(line.id)}
              >
                <span class="w-8 shrink-0 font-normal tabular-nums text-muted-foreground">{line.row.turnNumber}</span>
                <span class="min-w-0 flex-1 truncate">{line.row.title}</span>
                {#if line.row.status === "error"}
                  <FailedIcon class="size-3.5 shrink-0 text-(--failure)" strokeWidth={2} role="img" aria-label="Failed" />
                {/if}
                <span class="shrink-0 tabular-nums">{formatDuration(line.row.durationMs)}</span>
              </button>
            {/if}
          {/each}
        </div>
      {/if}
    </div>
  </Popover.Content>
</Popover.Root>
