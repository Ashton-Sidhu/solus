import { onEveryDocument } from "./owner-window";

export type ChipSide = -1 | 0 | 1;

export type ChipEdge = "before" | "after";

export function anchorEdge(focusSide: ChipSide): ChipEdge {
  return focusSide < 0 ? "after" : "before";
}

export function focusEdge(anchorSide: ChipSide, previousSide: ChipSide | null, byPointer: boolean): ChipEdge {
  if (!byPointer && previousSide !== null && previousSide !== 0) return previousSide < 0 ? "after" : "before";
  return anchorSide < 0 ? "after" : "before";
}

interface SelectionPoint {
  node: Node;
  offset: number;
}

function chipAt(node: Node | null): Element | null {
  const element = node instanceof Element ? node : (node?.parentElement ?? null);
  const chip = element?.closest(".solus-token") ?? null;
  return chip?.parentElement?.isContentEditable ? null : chip;
}

function sideOf(chip: Element, point: SelectionPoint): ChipSide {
  const range = chip.ownerDocument.createRange();
  range.selectNode(chip);
  const order = range.comparePoint(point.node, point.offset);
  if (order < 0) return -1;
  if (order > 0) return 1;
  if (point.node === range.startContainer && point.offset === range.startOffset) return -1;
  if (point.node === range.endContainer && point.offset === range.endOffset) return 1;
  return 0;
}

function edgePoint(chip: Element, edge: ChipEdge): SelectionPoint {
  const range = chip.ownerDocument.createRange();
  if (edge === "before") range.setStartBefore(chip);
  else range.setStartAfter(chip);
  return { node: range.startContainer, offset: range.startOffset };
}

const SELECTED_CLASS = "solus-token--selected";

let isInstalled = false;

export function installChipSelection(): void {
  if (isInstalled || !("document" in globalThis)) return;
  isInstalled = true;
  onEveryDocument(installOnDocument);
}

function installOnDocument(ownerDocument: Document): () => void {
  const listening = new AbortController();
  const { signal } = listening;
  let pressedChip: Element | null = null;
  let isPointerDown = false;
  let previousFocus: SelectionPoint | null = null;

  ownerDocument.addEventListener("pointerdown", (event) => {
    isPointerDown = true;
    pressedChip = event.target instanceof Node ? chipAt(event.target) : null;
  }, { capture: true, signal });
  const release = () => {
    isPointerDown = false;
    pressedChip = null;
  };
  ownerDocument.addEventListener("pointerup", release, { capture: true, signal });
  ownerDocument.addEventListener("pointercancel", release, { capture: true, signal });
  ownerDocument.addEventListener("dblclick", (event) => {
    const chip = event.target instanceof Node ? chipAt(event.target) : null;
    if (!chip) return;
    const start = edgePoint(chip, "before");
    const end = edgePoint(chip, "after");
    ownerDocument.getSelection()?.setBaseAndExtent(start.node, start.offset, end.node, end.offset);
  }, { signal });

  const markedChips = new Set<Element>();

  function markSelectedChips(selection: Selection): void {
    const range = !selection.isCollapsed && selection.rangeCount > 0 ? selection.getRangeAt(0) : null;
    const common = range?.commonAncestorContainer ?? null;
    const container = (common instanceof Element ? common : common?.parentElement)?.closest(":not(svg, svg *)") ?? null;
    const selectedChips = new Set<Element>();
    if (range && container instanceof HTMLElement && !container.isContentEditable) {
      const ownChip = container.closest(".solus-token");
      if (ownChip) selectedChips.add(ownChip);
      for (const chip of container.querySelectorAll(".solus-token")) {
        if (range.intersectsNode(chip)) selectedChips.add(chip);
      }
    }
    for (const chip of markedChips) {
      if (selectedChips.has(chip)) continue;
      chip.classList.remove(SELECTED_CLASS);
      markedChips.delete(chip);
    }
    for (const chip of selectedChips) {
      if (markedChips.has(chip)) continue;
      chip.classList.add(SELECTED_CLASS);
      markedChips.add(chip);
    }
  }

  function snapToChips(selection: Selection, lastFocus: SelectionPoint | null): boolean {
    if (!selection.anchorNode || !selection.focusNode) return false;
    let anchor: SelectionPoint = { node: selection.anchorNode, offset: selection.anchorOffset };
    let focus: SelectionPoint = { node: selection.focusNode, offset: selection.focusOffset };
    if (selection.isCollapsed && !pressedChip) return false;

    const anchorChip = chipAt(anchor.node) ?? pressedChip;
    const focusChip = chipAt(focus.node);
    if (!anchorChip && !focusChip) return false;

    if (anchorChip && anchorChip === focusChip) {
      anchor = edgePoint(anchorChip, "before");
      focus = edgePoint(anchorChip, "after");
    } else {
      if (anchorChip) anchor = edgePoint(anchorChip, anchorEdge(sideOf(anchorChip, focus)));
      if (focusChip) {
        const previousSide = lastFocus ? sideOf(focusChip, lastFocus) : null;
        focus = edgePoint(focusChip, focusEdge(sideOf(focusChip, anchor), previousSide, isPointerDown));
      }
    }
    previousFocus = focus;
    if (
      anchor.node === selection.anchorNode && anchor.offset === selection.anchorOffset &&
      focus.node === selection.focusNode && focus.offset === selection.focusOffset
    ) return false;
    selection.setBaseAndExtent(anchor.node, anchor.offset, focus.node, focus.offset);
    return true;
  }

  ownerDocument.addEventListener("selectionchange", () => {
    const selection = ownerDocument.getSelection();
    if (!selection) return;
    const lastFocus = previousFocus;
    previousFocus = selection.focusNode ? { node: selection.focusNode, offset: selection.focusOffset } : null;
    if (snapToChips(selection, lastFocus)) return;
    markSelectedChips(selection);
  }, { signal });

  return () => listening.abort();
}
