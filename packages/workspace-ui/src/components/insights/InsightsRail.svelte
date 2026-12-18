<script lang="ts">
  import type { TurnFlag } from "@solus/contracts/observability-types";
  import DataTableContextMenu from "./data-table/DataTableContextMenu.svelte";
  import type { RailItem } from "./lib/rail";
  import { flagChoice, flagColor, flagTitle } from "./lib/turn-flags";
  import { formatDuration } from "./lib/format";
  import { isRunningTurn } from "./lib/turn-rows";
  import { turnStatusMark } from "./lib/turn-status";
  import TurnStatusMark from "./TurnStatusMark.svelte";

  interface Props {
    items: RailItem[];
    heading: string;
    selectedIndex: number;
    onOpenItem: (item: RailItem) => void;
    onOpenSession: (sessionId: string) => void;
    flags?: ReadonlyMap<string, TurnFlag>;
    emptyHint: string;
    scrollTop?: number;
  }

  let {
    items,
    heading,
    selectedIndex,
    onOpenItem,
    onOpenSession,
    flags,
    emptyHint,
    scrollTop = $bindable(0),
  }: Props = $props();
  let rowMenu = $state<{ x: number; y: number; item: RailItem } | null>(null);

  let listElement = $state<HTMLElement | null>(null);

  function onListKeydown(event: KeyboardEvent): void {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    if (items.length === 0) return;
    event.preventDefault();
    const next =
      event.key === "ArrowDown"
        ? Math.min(selectedIndex + 1, items.length - 1)
        : Math.max(selectedIndex - 1, 0);
    const item = items[next];
    if (!item || next === selectedIndex) return;
    onOpenItem(item);
    listElement?.querySelectorAll<HTMLElement>("[data-rail-row]")[next]?.focus();
  }

  $effect(() => {
    const index = selectedIndex;
    if (!listElement || index < 0) return;
    listElement.querySelectorAll<HTMLElement>("[data-rail-row]")[index]?.scrollIntoView({ block: "nearest" });
  });

  function openRowMenu(event: MouseEvent, item: RailItem): void {
    event.preventDefault();
    event.stopPropagation();
    rowMenu = { x: event.clientX, y: event.clientY, item };
  }

  function rowMenuActions(item: RailItem): { label: string; run: () => void }[] {
    const actions = [
      {
        label: item.spanId ? "Open in waterfall" : "Open turn",
        run: () => onOpenItem(item),
      },
    ];
    const sessionId = item.sessionId;
    if (sessionId) {
      actions.push({
        label: "Open session",
        run: () => onOpenSession(sessionId),
      });
    }
    return actions;
  }
</script>

<section
  class="flex h-full min-h-0 flex-1 flex-col overflow-hidden"
  aria-label={heading}
>
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div
    class="-mx-2 min-h-0 flex-1 overflow-y-auto px-2"
    data-sb
    bind:this={listElement}
    onkeydown={onListKeydown}
    onscroll={(event) => (scrollTop = event.currentTarget.scrollTop)}
  >
    {#if items.length === 0}
      <div class="flex flex-col items-center gap-2 px-4 py-16 text-center text-muted-foreground">
        <span class="text-sm">No rows match this query</span>
        <span class="text-xs">{emptyHint}</span>
      </div>
    {:else}
      {#each items as item, index (item.key)}
        {@const selected = index === selectedIndex}
        {@const mark = turnStatusMark(item)}
        {@const flag = item.spanId ? undefined : flags?.get(item.traceId)}
        <button
          type="button"
          class="grid h-14 w-full cursor-pointer grid-cols-[minmax(0,1fr)_auto] content-center items-center gap-x-3 gap-y-0.5 overflow-hidden rounded-lg border-0 px-2.5 text-left transition-colors duration-150 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-(--primary) {selected
            ? 'bg-[var(--wash-3)]'
            : 'bg-transparent hover:bg-[var(--wash-1)]'}"
          data-rail-row
          data-selected={selected}
          data-status={item.status}
          aria-current={selected ? "true" : undefined}
          aria-label={mark ? `${item.title}, ${mark.label}` : item.title}
          onclick={() => onOpenItem(item)}
          oncontextmenu={(event) => openRowMenu(event, item)}
        >
          <span class="flex min-w-0 items-center gap-2">
            <span class="truncate text-insights-table text-foreground" title={item.title}>{item.title}</span>
            {#if flag}
              {@const choice = flagChoice(flag.kind)}
              <span class="flex shrink-0 items-center" style="color:{flagColor(flag.kind)}" role="img" aria-label={choice.label} title={flagTitle(flag.kind, flag.note)}>
                <choice.icon size={13} aria-hidden="true" />
              </span>
            {/if}
          </span>
          <span class="flex shrink-0 items-center justify-end gap-1.5 text-insights-table tabular-nums">
            {#if mark}<TurnStatusMark {mark} />{/if}
            {isRunningTurn(item) ? "Running" : formatDuration(item.durationMs)}
          </span>
          <span class="truncate text-insights-chrome tabular-nums text-muted-foreground">{item.modelLabel ? `${item.timeLabel}, ${item.modelLabel}` : item.timeLabel}</span>
          <span class="text-right text-insights-chrome tabular-nums text-muted-foreground">{item.costLabel ?? ""}</span>
        </button>
      {/each}
      <div class="h-3"></div>
    {/if}
  </div>

  {#if rowMenu}
    {@const menu = rowMenu}
    <DataTableContextMenu
      x={menu.x}
      y={menu.y}
      insightsId={menu.item.traceId}
      actions={rowMenuActions(menu.item)}
      onClose={() => (rowMenu = null)}
    />
  {/if}

</section>
