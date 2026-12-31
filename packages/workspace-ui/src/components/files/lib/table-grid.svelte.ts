import {
  cellRange,
  columnAt,
  columnEdges,
  type CellPosition,
} from "./delimited-table";

export const TABLE_ROW_HEIGHT = 34;
export const TABLE_LETTERS_HEIGHT = 26;
/** The column letters and the first row stay in view. */
const HEADER_HEIGHT = TABLE_LETTERS_HEIGHT + TABLE_ROW_HEIGHT;
const ROW_OVERSCAN = 4;
const AUTOSCROLL_MAX_STEP = 40;

type DragKind = "cells" | "rows" | "columns";

const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value));

/** What a delimited file's table shows and which rectangle of it is selected. */
export class TableGrid {
  #source: () => string[][];
  #rowLabel: (index: number) => number;
  #drag: { kind: DragKind; pointerId: number; x: number; y: number } | null = null;
  #frame = 0;

  element = $state.raw<HTMLElement | null>(null);
  scrollTop = $state(0);
  scrollLeft = $state(0);
  width = $state(0);
  height = $state(0);
  /** The cell a selection starts from. */
  anchor = $state.raw<CellPosition | null>(null);
  /** The opposite corner, which a drag or Shift moves. */
  focus = $state.raw<CellPosition | null>(null);

  readonly rows = $derived.by(() => this.#source());
  readonly columnCount = $derived(this.rows.reduce((count, row) => Math.max(count, row.length), 0));
  readonly gutterWidth = $derived.by(() => Math.max(36, String(this.#rowLabel(this.rows.length - 1)).length * 8 + 16));
  readonly measuredEdges = $derived(columnEdges(this.rows, this.columnCount));
  readonly edges = $derived.by(() => {
    const measured = this.measuredEdges;
    const extra = Math.max(0, this.width - this.gutterWidth - (measured.at(-1) ?? 0));
    return extra && this.columnCount
      ? measured.map((edge, i) => edge + Math.floor(extra * i / this.columnCount))
      : measured;
  });
  readonly contentWidth = $derived(this.gutterWidth + (this.edges.at(-1) ?? 0));
  readonly contentHeight = $derived(HEADER_HEIGHT + Math.max(0, this.rows.length - 1) * TABLE_ROW_HEIGHT);

  readonly firstRow = $derived(Math.max(1, Math.floor(this.scrollTop / TABLE_ROW_HEIGHT) + 1 - ROW_OVERSCAN));
  readonly lastRow = $derived(Math.min(
    this.rows.length - 1,
    Math.ceil((this.scrollTop + this.height - HEADER_HEIGHT) / TABLE_ROW_HEIGHT) + ROW_OVERSCAN,
  ));
  readonly firstColumn = $derived(Math.max(0, columnAt(this.edges, this.scrollLeft) - 1));
  readonly lastColumn = $derived(Math.min(this.columnCount - 1, columnAt(this.edges, this.scrollLeft + this.width) + 1));
  readonly visibleRows = $derived(Array.from({ length: Math.max(0, this.lastRow - this.firstRow + 1) }, (_, index) => this.firstRow + index));
  readonly visibleColumns = $derived(Array.from({ length: Math.max(0, this.lastColumn - this.firstColumn + 1) }, (_, index) => this.firstColumn + index));

  readonly range = $derived(this.anchor && this.focus ? cellRange(this.#inside(this.anchor), this.#inside(this.focus)) : null);

  constructor(source: () => string[][], rowLabel: (index: number) => number) {
    this.#source = source;
    this.#rowLabel = rowLabel;
  }

  #inside({ row, column }: CellPosition): CellPosition {
    return { row: clamp(row, 0, this.rows.length - 1), column: clamp(column, 0, this.columnCount - 1) };
  }

  rowTop(row: number): number {
    return HEADER_HEIGHT + (row - 1) * TABLE_ROW_HEIGHT;
  }

  isSelected(row: number, column: number): boolean {
    const range = this.range;
    return !!range && row >= range.top && row <= range.bottom && column >= range.left && column <= range.right;
  }

  selectAll(): void {
    this.anchor = { row: 0, column: 0 };
    this.focus = { row: this.rows.length - 1, column: this.columnCount - 1 };
  }

  /** What is under the pointer. A header strip stands for whole rows or columns. */
  #pointerTarget(clientX: number, clientY: number): { kind: DragKind; cell: CellPosition } | null {
    if (!this.element) return null;
    const box = this.element.getBoundingClientRect();
    const x = clientX - box.left;
    const y = clientY - box.top;
    if (x >= this.element.clientWidth || y >= this.element.clientHeight) return null;
    if (x >= this.contentWidth - this.scrollLeft || y >= this.contentHeight - this.scrollTop) return null;
    const kind = y < TABLE_LETTERS_HEIGHT ? "columns" : x < this.gutterWidth ? "rows" : "cells";
    return { kind, cell: this.#cellAt(x, y) };
  }

  #cellAt(x: number, y: number): CellPosition {
    return this.#inside({
      row: y < HEADER_HEIGHT ? 0 : 1 + Math.floor((y - HEADER_HEIGHT + this.scrollTop) / TABLE_ROW_HEIGHT),
      column: columnAt(this.edges, x - this.gutterWidth + this.scrollLeft),
    });
  }

  startDrag(event: PointerEvent): void {
    const isHandle = event.target instanceof Element && !!event.target.closest("[data-selection-handle]");
    const target = this.#pointerTarget(event.clientX, event.clientY);
    if (event.button !== 0 || !target || !this.element) return;
    // A finger scrolls the table, so only the handle drags. A tap selects through the click event.
    if (event.pointerType === "touch" && !isHandle) return;
    // Control-click opens the menu on macOS and must keep the block it acts on.
    if (event.ctrlKey && this.isSelectedAt(event)) return;
    event.preventDefault();
    this.element.focus({ preventScroll: true });
    this.element.ownerDocument.getSelection()?.removeAllRanges();
    const kind = isHandle ? "cells" : target.kind;
    if (isHandle && this.range) {
      this.anchor = { row: this.range.top, column: this.range.left };
      this.focus = { row: this.range.bottom, column: this.range.right };
    } else this.select(target, event.shiftKey);
    this.element.setPointerCapture(event.pointerId);
    this.#drag = { kind, pointerId: event.pointerId, x: event.clientX, y: event.clientY };
  }

  selectAt(event: MouseEvent, extend = false): void {
    const target = this.#pointerTarget(event.clientX, event.clientY);
    if (target) this.select(target, extend);
  }

  isSelectedAt(event: MouseEvent): boolean {
    const target = this.#pointerTarget(event.clientX, event.clientY);
    return !!target && this.isSelected(target.cell.row, target.cell.column);
  }

  select({ kind, cell }: { kind: DragKind; cell: CellPosition }, extend: boolean): void {
    if (!extend || !this.anchor) {
      this.anchor = { row: kind === "columns" ? 0 : cell.row, column: kind === "rows" ? 0 : cell.column };
    }
    this.#extend(kind, cell);
  }

  #extend(kind: DragKind, cell: CellPosition): void {
    const next = {
      row: kind === "columns" ? this.rows.length - 1 : cell.row,
      column: kind === "rows" ? this.columnCount - 1 : cell.column,
    };
    if (this.focus?.row !== next.row || this.focus.column !== next.column) this.focus = next;
  }

  drag(event: PointerEvent): void {
    if (this.#drag?.pointerId !== event.pointerId) return;
    this.#drag.x = event.clientX;
    this.#drag.y = event.clientY;
    if (!this.#frame) this.#followPointer();
  }

  endDrag(event?: PointerEvent): void {
    if (event && this.#drag?.pointerId !== event.pointerId) return;
    this.#drag = null;
    this.element?.ownerDocument.defaultView?.cancelAnimationFrame(this.#frame);
    this.#frame = 0;
  }

  /** Extends the selection to the pointer, and keeps scrolling while the pointer is past an edge. */
  #followPointer = (): void => {
    this.#frame = 0;
    const drag = this.#drag;
    const element = this.element;
    if (!drag || !element) return;
    const box = element.getBoundingClientRect();
    const x = drag.x - box.left;
    const y = drag.y - box.top;
    const startsInFirstRow = this.anchor?.row === 0;
    const past = (position: number, start: number, end: number) =>
      position < start ? position - start : position >= end - 1 ? position - end + 2 : 0;
    const step = (distance: number) => clamp(distance, -AUTOSCROLL_MAX_STEP, AUTOSCROLL_MAX_STEP);
    const across = drag.kind === "rows" ? 0 : step(past(x, this.gutterWidth, element.clientWidth));
    const down = drag.kind === "columns" ? 0 : step(past(y, startsInFirstRow ? 0 : HEADER_HEIGHT, element.clientHeight));
    const { scrollTop, scrollLeft } = element;
    if (across || down) element.scrollBy(across, down);
    this.syncScroll();
    // The first row covers rows that scrolled under it, so a drag reaches it only from the top.
    const reachesFirstRow = startsInFirstRow || this.scrollTop === 0;
    this.#extend(drag.kind, this.#cellAt(
      clamp(x, this.gutterWidth, element.clientWidth - 1),
      clamp(y, reachesFirstRow ? 0 : HEADER_HEIGHT, element.clientHeight - 1),
    ));
    if (element.scrollTop !== scrollTop || element.scrollLeft !== scrollLeft) {
      this.#frame = element.ownerDocument.defaultView?.requestAnimationFrame(this.#followPointer) ?? 0;
    }
  };

  syncScroll(): void {
    if (!this.element) return;
    this.scrollTop = this.element.scrollTop;
    this.scrollLeft = this.element.scrollLeft;
  }

  /** Moves the selection for a key press. Returns false when the key is not a table key. */
  pressKey(event: KeyboardEvent): boolean {
    if (this.rows.length === 0 || event.altKey) return false;
    const toEdge = event.metaKey || event.ctrlKey;
    if (toEdge && event.code === "KeyA" && !event.shiftKey) {
      this.selectAll();
      return true;
    }
    const from = this.#inside((event.shiftKey ? this.focus : this.anchor) ?? { row: 0, column: 0 });
    const target = this.#keyTarget(event.key, from, toEdge);
    if (!target) return false;
    const next = this.anchor ? this.#inside(target) : from;
    if (!event.shiftKey || !this.anchor) this.anchor = next;
    this.focus = next;
    this.#reveal(next);
    return true;
  }

  #keyTarget(key: string, { row, column }: CellPosition, toEdge: boolean): CellPosition | null {
    const lastRow = this.rows.length - 1;
    const lastColumn = this.columnCount - 1;
    const page = Math.max(1, Math.floor((this.height - HEADER_HEIGHT) / TABLE_ROW_HEIGHT) - 1);
    switch (key) {
      case "ArrowUp": return { row: toEdge ? 0 : row - 1, column };
      case "ArrowDown": return { row: toEdge ? lastRow : row + 1, column };
      case "ArrowLeft": return { row, column: toEdge ? 0 : column - 1 };
      case "ArrowRight": return { row, column: toEdge ? lastColumn : column + 1 };
      case "PageUp": return { row: row - page, column };
      case "PageDown": return { row: row + page, column };
      case "Home": return { row: toEdge ? 0 : row, column: 0 };
      case "End": return { row: toEdge ? lastRow : row, column: lastColumn };
      default: return null;
    }
  }

  #reveal({ row, column }: CellPosition): void {
    const element = this.element;
    if (!element) return;
    const top = Math.max(0, row - 1) * TABLE_ROW_HEIGHT;
    const bottom = this.rowTop(row) + TABLE_ROW_HEIGHT - element.clientHeight;
    element.scrollTop = top < element.scrollTop ? top : Math.max(element.scrollTop, Math.min(top, bottom));
    const left = this.edges[column];
    const right = this.gutterWidth + this.edges[column + 1] - element.clientWidth;
    element.scrollLeft = left < element.scrollLeft ? left : Math.max(element.scrollLeft, Math.min(left, right));
    this.syncScroll();
  }
}
