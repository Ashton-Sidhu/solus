export interface FileFindPaneBounds {
  top: number;
  left: number;
  width: number;
}

export function fileFindPosition(bounds: FileFindPaneBounds) {
  return {
    top: bounds.top + 8,
    left: bounds.left,
    width: bounds.width,
  };
}

export function isFileFindShortcut(
  event: Pick<KeyboardEvent, "code" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey">,
): boolean {
  return (
    event.code === "KeyF" &&
    (event.metaKey || event.ctrlKey) &&
    !event.altKey &&
    !event.shiftKey
  );
}

export function shouldRestoreFileEditorFocus(
  wasFindOpen: boolean,
  isFindOpen: boolean,
): boolean {
  return wasFindOpen && !isFindOpen;
}

export function preserveFileFindNavigationFocus(event: MouseEvent): boolean {
  const isNavigationControl = event
    .composedPath()
    .some(
      (target) =>
        target instanceof HTMLElement && target.dataset.searchNav !== undefined,
    );
  if (isNavigationControl) event.preventDefault();
  return isNavigationControl;
}

export function literalFindPattern(term: string, caseSensitive = false): RegExp {
  return new RegExp(term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), caseSensitive ? "gu" : "giu");
}

export function markdownFindShortcuts(
  element: HTMLElement,
  preview: () => { openFind(): boolean | undefined; closeFind(): boolean | undefined } | undefined,
) {
  function onKey(event: KeyboardEvent) {
    if (!(event.target instanceof Element)) return;
    if (!event.target.closest("[data-file-editor-pane], [data-file-preview-header]")) return;
    if (event.key === "Escape") {
      if (!preview()?.closeFind()) return;
    } else if (!isFileFindShortcut(event) || !preview()?.openFind()) return;
    event.preventDefault();
    event.stopPropagation();
  }
  element.addEventListener("keydown", onKey);
  return { destroy: () => element.removeEventListener("keydown", onKey) };
}
