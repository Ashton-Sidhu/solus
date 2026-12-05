
const REM = 16

export const PANE_STACKED_MAX = 30 * REM

export const PANE_COMPACT_MAX = 48 * REM

export function isStackedPane(width: number): boolean {
  return width > 0 && width < PANE_STACKED_MAX
}

export function isCompactPane(width: number): boolean {
  return width > 0 && width < PANE_COMPACT_MAX
}

export function observePaneWidth(el: HTMLElement, onChange: (width: number) => void): () => void {
  const report = () => onChange(el.getBoundingClientRect().width)
  report()
  const observer = new ResizeObserver(report)
  observer.observe(el)
  return () => observer.disconnect()
}

export function observeContainerWidth(
  el: HTMLElement,
  onChange: (width: number) => void,
): () => void {
  const observer = new ResizeObserver(([entry]) => {
    const box = entry?.contentBoxSize?.[0]
    onChange(box ? box.inlineSize : el.clientWidth)
  })
  observer.observe(el)
  return () => observer.disconnect()
}
