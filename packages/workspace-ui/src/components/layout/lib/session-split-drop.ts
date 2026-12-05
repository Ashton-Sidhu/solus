import { COMPANION_PANE_DEFAULT_SIZE } from './workspace-body'

export interface Span {
  left: number
  right: number
}

export function sessionSplitDropZone(x: number, split: Span, companion: Span | null): Span | null {
  const zone = companion ?? {
    left: split.right - ((split.right - split.left) * COMPANION_PANE_DEFAULT_SIZE) / 100,
    right: split.right,
  }
  return x >= zone.left && x <= zone.right ? zone : null
}
