interface SelectionHost {
  ownerDocument: { getSelection(): Selection | null } | null
  contains(other: Node | null): boolean
}

export function clickEndsTextSelection(el: SelectionHost): boolean {
  const selection = el.ownerDocument?.getSelection()
  if (!selection || selection.isCollapsed) return false
  return el.contains(selection.anchorNode) || el.contains(selection.focusNode)
}
