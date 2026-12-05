import type { Editor } from "@tiptap/core";

export function selectionRect(editor: Editor): DOMRect | null {
  const editorSelection = editor.state.selection;
  if (
    editorSelection.empty ||
    editorSelection.toJSON().type !== "text" ||
    !editorSelection.$from.sameParent(editorSelection.$to)
  ) {
    return null;
  }

  const selection = window.getSelection();
  if (selection && selection.rangeCount > 0 && !selection.isCollapsed) {
    const rect = selection.getRangeAt(0).getBoundingClientRect();
    if (rect.width > 0 || rect.height > 0) return rect;
  }

  const { from, to } = editorSelection;
  try {
    const start = editor.view.coordsAtPos(from);
    const end = editor.view.coordsAtPos(to);
    const left = Math.min(start.left, end.left);
    const top = Math.min(start.top, end.top);
    return new DOMRect(
      left,
      top,
      Math.max(start.right, end.right) - left,
      Math.max(start.bottom, end.bottom) - top,
    );
  } catch {
    return null;
  }
}

export function clampedCentre(rect: DOMRect, bubbleWidth: number): number {
  const margin = 12;
  const half = bubbleWidth / 2;
  return Math.min(
    Math.max(rect.left + rect.width / 2, half + margin),
    window.innerWidth - half - margin,
  );
}
