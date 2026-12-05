
export interface ComposerCollapseState {
  enabled: boolean
  focused: boolean
  recording: boolean
}

export function shouldCollapseComposer(state: ComposerCollapseState): boolean {
  return state.enabled && !state.focused && !state.recording
}

export const COMPOSER_REFOCUS_GRACE_MS = 150

export function resolveComposerInset(state: {
  currentInset: number
  dockHeight: number
  collapsed: boolean
}): number {
  return state.collapsed
    ? Math.max(state.currentInset, state.dockHeight)
    : state.dockHeight
}

export const FLOATING_LAYER_SELECTOR =
  '[data-bits-floating-content-wrapper], [role="dialog"]'

export function floatingLayerOf(node: Node): Element | null {
  const element = node.nodeType === 1 ? (node as Element) : node.parentElement
  return element?.closest(FLOATING_LAYER_SELECTOR) ?? null
}

export function keyboardHoldsComposerOpen(args: {
  root: Element
  activeElement: Element | null
  documentHasFocus: boolean
}): boolean {
  if (!args.documentHasFocus) return true
  const active = args.activeElement
  if (!active) return false
  return args.root.contains(active) || floatingLayerOf(active) !== null
}

export function selectionHoldsComposerOpen(
  selection: Pick<Selection, 'isCollapsed' | 'rangeCount' | 'getRangeAt'> | null,
  transcript: Node | null,
): boolean {
  if (!transcript || !selection || selection.isCollapsed || selection.rangeCount === 0) return false
  return transcript.contains(selection.getRangeAt(0).commonAncestorContainer)
}
