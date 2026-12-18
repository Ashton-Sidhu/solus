<script lang="ts" generics="TData extends { traceId: string | null }">
  import type { Snippet } from "svelte";
  import type { SvelteTable } from "@tanstack/svelte-table";
  import * as Table from "../../ui/table";
  import DataTableContextMenu from "./DataTableContextMenu.svelte";
  import DataTableResizeHandle from "./DataTableResizeHandle.svelte";
  import DataTableSortIcon from "./DataTableSortIcon.svelte";
  import { isColumnResized, nudgeColumnSize, resetColumnSize, seedColumnSize } from "./column-sizing";
  import { cellContextFrom, hasTextSelection, type CellContext } from "./table-pointer";
  import type { InsightsTableFeatures } from "./data-table-features";

  interface Props {
    dataTable: SvelteTable<InsightsTableFeatures, TData>;
    growColumn: string;
    head: (columnId: string) => { key: string; label: string; align: "start" | "end" };
    rowKey: (row: TData) => string;
    selectedKey: string | null;
    pointedKey: string | null;
    onPoint: (key: string | null) => void;
    onOpen: (row: TData) => void;
    rowMenuActions: (row: TData) => { label: string; run: () => void }[];
    rowsLoading: boolean;
    cell: Snippet<[TData, string, number]>;
    groupedRows?: Snippet<[Snippet<[TData, number]>, (key: string, sizePx: number) => string]>;
    empty: Snippet;
  }

  let {
    dataTable, growColumn, head, rowKey, selectedKey, pointedKey, onPoint, onOpen,
    rowMenuActions, rowsLoading, cell, groupedRows, empty,
  }: Props = $props();

  let listElement = $state<HTMLElement | null>(null);
  $effect(() => {
    const traceId = selectedKey;
    if (!listElement || !traceId) return;
    listElement
      .querySelector<HTMLElement>(`[data-trace-row="${CSS.escape(traceId)}"]`)
      ?.scrollIntoView({ block: "nearest" });
  });
  let rowMenu = $state.raw<{
    x: number;
    y: number;
    cell: CellContext;
    row: TData;
  } | null>(null);

  function trackStyle(key: string, sizePx: number): string {
    return key === growColumn && !isColumnResized(dataTable, key)
      ? `min-width:${sizePx}px;width:100%;max-width:0`
      : `width:${sizePx}px;min-width:${sizePx}px;max-width:${sizePx}px`;
  }

  function activate(row: TData): void {
    if (hasTextSelection()) return;
    onOpen(row);
  }

  function openRowMenu(event: MouseEvent, row: TData): void {
    event.preventDefault();
    event.stopPropagation();
    rowMenu = {
      x: event.clientX,
      y: event.clientY,
      cell: cellContextFrom(event),
      row,
    };
  }

  function hideMenuColumn(columnId: string | null): (() => void) | undefined {
    if (!columnId) return undefined;
    const column = dataTable.getColumn(columnId);
    if (!column?.getCanHide()) return undefined;
    return () => column.toggleVisibility(false);
  }

  function onRowKey(event: KeyboardEvent, row: TData): void {
    if (event.target !== event.currentTarget || event.metaKey || event.ctrlKey || event.altKey) return;
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      onOpen(row);
      return;
    }
    const step = event.key === "ArrowDown" || event.key === "j" ? 1 : event.key === "ArrowUp" || event.key === "k" ? -1 : 0;
    if (!step || !(event.target instanceof HTMLElement)) return;
    const rows = [...(listElement?.querySelectorAll<HTMLElement>("[data-trace-row]") ?? [])];
    const next = rows[rows.indexOf(event.target) + step];
    if (!next) return;
    event.preventDefault();
    next.focus();
  }
</script>

{#snippet traceRow(row: TData, indent: number)}
  {@const key = rowKey(row)}
  {@const current = key === selectedKey}
  <Table.Row
    class="group/turn h-9 cursor-pointer border-0 bg-transparent outline-none hover:bg-transparent pointer-coarse:h-11 [&+&>td]:bg-none [&>td]:transition-colors [&>td:first-child]:rounded-l-lg [&>td:last-child]:rounded-r-lg {current
      ? '[&>td]:bg-[var(--wash-3)]'
      : key === pointedKey
        ? '[&>td]:bg-[var(--wash-2)]'
        : 'focus-visible:[&>td]:bg-[var(--wash-2)]'}"
    data-trace-row={key}
    aria-current={current ? "true" : undefined}
    tabindex={0}
    onpointerenter={() => onPoint(key)}
    onfocus={() => onPoint(key)}
    onclick={() => activate(row)}
    oncontextmenu={(event) => openRowMenu(event, row)}
    onkeydown={(event) => onRowKey(event, row)}
  >
    {#each dataTable.getVisibleLeafColumns() as column (column.id)}
      <Table.Cell
        class="overflow-hidden px-3 py-0"
        style={trackStyle(head(column.id).key, column.getSize())}
        data-column-id={column.id}
        data-column-label={head(column.id).label}
        >{@render cell(row, column.id, indent)}</Table.Cell
      >
    {/each}
  </Table.Row>
{/snippet}

<div class="min-h-0 flex-1 overflow-auto" role="group" data-sb bind:this={listElement} onpointerleave={() => onPoint(null)}>
  <Table.Root
    containerClass="overflow-visible rounded-none border-0 bg-transparent shadow-none dark:bg-transparent"
    class="min-w-full border-separate border-spacing-0 [&_td]:bg-none"
  >
    <Table.Header
      class="sticky top-0 z-10 bg-background shadow-[0_1px_0_var(--hairline-strong)]"
    >
      {#each dataTable.getHeaderGroups() as headerGroup (headerGroup.id)}
        <Table.Row
          class="border-0 bg-transparent hover:bg-transparent"
        >
          {#each headerGroup.headers as header (header.id)}
            {@const definition = head(header.column.id)}
            {@const sorted = header.column.getIsSorted()}
            <Table.Head
              colspan={header.colSpan}
              class="group/head relative h-9 px-3 text-insights-table font-normal tracking-normal normal-case text-muted-foreground {definition.key === 'startedAt' ? 'pl-9' : ''}"
              style="{trackStyle(
                definition.key,
                header.getSize(),
              )};text-align:{definition.align === 'end' ? 'right' : 'left'}"
              aria-sort={sorted === "asc"
                ? "ascending"
                : sorted === "desc"
                  ? "descending"
                  : "none"}
            >
              <button
                type="button"
                class="group/sort flex h-9 w-full cursor-pointer items-center gap-1 outline-none transition-colors hover:text-foreground focus-visible:text-foreground {sorted
                  ? 'text-foreground'
                  : ''}"
                class:flex-row-reverse={definition.align === "end"}
                onclick={header.column.getToggleSortingHandler()}
              >
                <span class="truncate">{definition.label}</span>
                <DataTableSortIcon direction={sorted} />
              </button>
              <DataTableResizeHandle
                columnLabel={definition.label}
                active={header.column.getIsResizing()}
                onStart={(event, renderedWidthPx) => {
                  seedColumnSize(dataTable, definition.key, renderedWidthPx);
                  header.getResizeHandler()(event);
                }}
                onNudge={(delta) =>
                  nudgeColumnSize(dataTable, definition.key, delta)}
                onReset={() => resetColumnSize(dataTable, definition.key)}
              />
            </Table.Head>
          {/each}
        </Table.Row>
      {/each}
    </Table.Header>
    <Table.Body
      class={["select-text motion-safe:transition-opacity", rowsLoading && "opacity-60"]}
      aria-busy={rowsLoading}
    >
      {#if dataTable.getSortedRowModel().rows.length === 0}
        <Table.Row class="border-0 hover:bg-transparent">
          <Table.Cell colspan={Math.max(1, dataTable.getVisibleLeafColumns().length)} class="p-0">
            {@render empty()}
          </Table.Cell>
        </Table.Row>
      {:else if groupedRows}
        {@render groupedRows(traceRow, trackStyle)}
      {:else}
        {#each dataTable.getRowModel().rows as row (rowKey(row.original))}
          {@render traceRow(row.original, 0)}
        {/each}
      {/if}
    </Table.Body>
  </Table.Root>
</div>

{#if rowMenu}
  {@const menu = rowMenu}
  <DataTableContextMenu
    x={menu.x}
    y={menu.y}
    cell={menu.cell}
    insightsId={menu.row.traceId}
    actions={rowMenuActions(menu.row)}
    onHideColumn={hideMenuColumn(menu.cell.columnId)}
    onResetWidths={() => dataTable.resetColumnSizing()}
    onClose={() => (rowMenu = null)}
  />
{/if}
