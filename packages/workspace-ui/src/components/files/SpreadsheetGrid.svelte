<script lang="ts">
  import { Copy as CopyIcon, Grid2x2 as SelectAllIcon } from "@lucide/svelte";
  import { Button } from "../ui/button";
  import * as ContextMenu from "../ui/context-menu";
  import { copyText, toasts } from "../../lib/toasts";
  import { cellCount, columnName, copiedCells, rangeName } from "./lib/delimited-table";
  import { rememberReadingPosition } from "./lib/reading-position";
  import { TABLE_LETTERS_HEIGHT, TABLE_ROW_HEIGHT, TableGrid } from "./lib/table-grid.svelte";

  let { rows, title, positionKey, rowNumbers, truncated = false }: {
    rows: string[][];
    title: string;
    positionKey?: string;
    rowNumbers?: number[];
    truncated?: boolean;
  } = $props();

  const gridId = $props.id();
  const grid = new TableGrid(() => rows, (index) => rowNumbers?.[index] ?? index + 1);
  let menu = $state<{ x: number; y: number } | null>(null);
  let isTap = false;

  function mountGrid(element: HTMLElement) {
    grid.element = element;
    const position = positionKey ? rememberReadingPosition(element, JSON.stringify([positionKey, "table"])) : null;
    const frame = requestAnimationFrame(() => position?.restore());
    // Without selected text, browsers send the copy event to the body and not to the focused table.
    const ownerDocument = element.ownerDocument;
    const copy = (event: ClipboardEvent) => {
      if (ownerDocument.activeElement !== element || !grid.range || !event.clipboardData) return;
      event.preventDefault();
      event.stopPropagation();
      event.clipboardData.setData("text/plain", copiedCells(grid.rows, grid.range));
    };
    ownerDocument.addEventListener("copy", copy, true);
    return () => {
      cancelAnimationFrame(frame);
      position?.destroy();
      grid.endDrag();
      ownerDocument.removeEventListener("copy", copy, true);
      grid.element = null;
    };
  }

  async function copySelection() {
    if (!grid.range) return;
    const count = cellCount(grid.range);
    if (await copyText(copiedCells(grid.rows, grid.range))) {
      toasts.success(count === 1 ? "Cell copied" : `${count.toLocaleString()} cells copied`);
    } else toasts.error("Could not copy the cells");
    grid.element?.focus({ preventScroll: true });
  }

  function openMenu(event: MouseEvent) {
    event.preventDefault();
    grid.endDrag();
    if (!grid.isSelectedAt(event)) grid.selectAt(event);
    if (grid.range) menu = { x: event.clientX, y: event.clientY };
  }

  function closeMenu() {
    menu = null;
    grid.element?.focus({ preventScroll: true });
  }

  function pressKey(event: KeyboardEvent) {
    if (!grid.pressKey(event)) return;
    event.preventDefault();
    event.stopPropagation();
  }
</script>

{#snippet cells(row: number)}
  <div role="presentation" class="shrink-0" style:width="{grid.edges[grid.firstColumn]}px"></div>
  {#each grid.visibleColumns as column (column)}
    {@const value = grid.rows[row][column] ?? ""}
    {@const isSelected = grid.isSelected(row, column)}
    {@const isAnchor = grid.anchor?.row === row && grid.anchor.column === column}
    <div
      id="{gridId}-{row}-{column}"
      role="gridcell"
      aria-colindex={column + 1}
      aria-selected={isSelected}
      title={value || undefined}
      class="relative flex h-full shrink-0 items-center border-r border-b border-(--wash-3) px-3 {isSelected ? 'bg-(--solus-accent-soft) forced-colors:bg-[Highlight] forced-colors:text-[HighlightText]' : ''} {isAnchor ? 'outline-2 -outline-offset-2 outline-(--solus-accent)' : ''}"
      style:width="{grid.edges[column + 1] - grid.edges[column]}px"
    >
      <span class="block w-full truncate" class:text-right={/^[+-]?\d+(?:[.,]\d+)*%?$/.test(value)}>{value}</span>
      {#if grid.range?.bottom === row && grid.range.right === column}
        <span data-selection-handle aria-hidden="true" class="absolute right-0 bottom-0 hidden size-6 touch-none place-items-end p-0.5 pointer-coarse:grid">
          <span class="size-2.5 rounded-full bg-(--solus-accent)"></span>
        </span>
      {/if}
    </div>
  {/each}
{/snippet}

{#snippet rowNumber(row: number)}
  {@const isInRange = !!grid.range && row >= grid.range.top && row <= grid.range.bottom}
  <div
    role="rowheader"
    class="sticky left-0 z-10 flex h-full shrink-0 items-center justify-center border-r border-b border-(--wash-3) bg-(--solus-container-bg) px-1 font-mono text-[11px] {isInRange ? 'text-foreground' : 'text-(--solus-text-tertiary)'}"
    style:width="{grid.gutterWidth}px"
  >{rowNumbers?.[row] ?? row + 1}</div>
{/snippet}

{#if grid.rows.length === 0}
  <p class="m-auto p-6 text-center text-workspace-chrome text-(--solus-text-tertiary)">This file has no rows.</p>
{:else}
  <div class="mx-3 mb-3 flex min-h-0 flex-col overflow-hidden rounded-lg border border-(--solus-container-border) @md:mx-5 @md:mb-5" data-testid="table-file-preview">
    <div
      {@attach mountGrid}
      bind:clientWidth={grid.width}
      bind:clientHeight={grid.height}
      role="grid"
      tabindex="0"
      aria-label={title}
      aria-rowcount={grid.rows.length}
      aria-colcount={grid.columnCount}
      aria-multiselectable="true"
      aria-activedescendant={grid.focus ? `${gridId}-${grid.focus.row}-${grid.focus.column}` : undefined}
      style:height="{grid.contentHeight}px"
      class="min-h-0 cursor-cell overflow-auto text-[0.8125rem] text-(--solus-text-primary) tabular-nums select-none outline-0 {grid.range ? '' : 'focus-visible:outline-1 focus-visible:-outline-offset-1 focus-visible:outline-[color:Highlight]'}"
      onscroll={() => grid.syncScroll()}
      onpointerdown={(event) => {
        isTap = event.pointerType === "touch";
        grid.startDrag(event);
      }}
      onpointermove={(event) => grid.drag(event)}
      onpointerup={(event) => grid.endDrag(event)}
      onpointercancel={(event) => grid.endDrag(event)}
      onclick={(event) => {
        const isHandle = event.target instanceof Element && !!event.target.closest("[data-selection-handle]");
        if (isTap && !isHandle) grid.selectAt(event);
      }}
      onkeydown={pressKey}
      oncontextmenu={openMenu}
    >
      <div role="presentation" class="relative" style:width="{grid.contentWidth}px" style:height="{grid.contentHeight}px">
        <div role="presentation" class="sticky top-0 z-20 bg-(--solus-container-bg)">
          <div role="row" class="flex bg-(--wash-1) text-center font-mono text-[11px] text-(--solus-text-tertiary)" style:height="{TABLE_LETTERS_HEIGHT}px">
            <div role="presentation" class="sticky left-0 z-10 shrink-0 border-r border-b border-(--wash-4) bg-(--solus-container-bg)" style:width="{grid.gutterWidth}px"></div>
            <div role="presentation" class="shrink-0" style:width="{grid.edges[grid.firstColumn]}px"></div>
            {#each grid.visibleColumns as column (column)}
              {@const isInRange = !!grid.range && column >= grid.range.left && column <= grid.range.right}
              <div
                role="columnheader"
                aria-colindex={column + 1}
                class="shrink-0 border-r border-b border-(--wash-3) leading-[26px] {isInRange ? 'text-foreground' : ''}"
                style:width="{grid.edges[column + 1] - grid.edges[column]}px"
              >{columnName(column)}</div>
            {/each}
          </div>
          <div role="row" aria-rowindex={1} class="flex bg-(--wash-2) font-medium" style:height="{TABLE_ROW_HEIGHT}px">
            {@render rowNumber(0)}
            {@render cells(0)}
          </div>
        </div>
        {#each grid.visibleRows as row (row)}
          <div role="row" aria-rowindex={row + 1} class="absolute left-0 flex w-full hover:bg-(--wash-1)" style:top="{grid.rowTop(row)}px" style:height="{TABLE_ROW_HEIGHT}px">
            {@render rowNumber(row)}
            {@render cells(row)}
          </div>
        {/each}
      </div>
    </div>
    <div class="flex min-h-9 shrink-0 items-center gap-2 bg-(--wash-1) px-3 py-1 text-xs text-(--solus-text-tertiary) tabular-nums">
      <div class="flex min-w-0 flex-1 items-baseline gap-2" role="status">
        {#if grid.range}
          <span class="shrink-0 font-mono">{rangeName(grid.range, rowNumbers)}</span>
          {#if cellCount(grid.range) === 1}
            <span class="max-h-20 min-w-0 overflow-auto whitespace-pre-wrap break-words text-foreground">{grid.rows[grid.range.top]?.[grid.range.left]}</span>
          {:else}
            <span>{(grid.range.bottom - grid.range.top + 1).toLocaleString()} × {(grid.range.right - grid.range.left + 1).toLocaleString()}</span>
          {/if}
        {:else}
          <span class="truncate">{grid.rows.length.toLocaleString()} {grid.rows.length === 1 ? "row" : "rows"} × {grid.columnCount.toLocaleString()} {grid.columnCount === 1 ? "column" : "columns"}</span>
        {/if}
        {#if truncated}<span class="truncate" title="Only the first 500 rows are previewed">Preview limited to 500 rows</span>{/if}
      </div>
      <Button variant="ghost" size="sm" class="h-7 shrink-0 gap-1.5 text-xs" disabled={!grid.range} onclick={copySelection}>
        <CopyIcon /> Copy cells
      </Button>
    </div>
  </div>
{/if}

{#if menu}
  <ContextMenu.Root onOpenChange={(open) => { if (!open) menu = null; }}>
    <ContextMenu.PointTrigger x={menu.x} y={menu.y} />
    <ContextMenu.Content
      class="min-w-40"
      onCloseAutoFocus={(event) => event.preventDefault()}
      onkeydown={(event) => {
        if (event.key !== "Escape") return;
        // Escape also closes the pane or dialog around the table.
        event.preventDefault();
        event.stopPropagation();
        closeMenu();
      }}
    >
      <ContextMenu.Item onSelect={() => { closeMenu(); void copySelection(); }}>
        <CopyIcon /> Copy cells
      </ContextMenu.Item>
      <ContextMenu.Item onSelect={() => { closeMenu(); grid.selectAll(); }}>
        <SelectAllIcon /> Select all
      </ContextMenu.Item>
    </ContextMenu.Content>
  </ContextMenu.Root>
{/if}
