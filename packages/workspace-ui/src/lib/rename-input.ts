interface RenameInputTarget {
  scrollLeft: number
  focus(): void
  select(): void
}

export function focusRenameInputText(target: RenameInputTarget): void {
  target.focus()
  target.select()
  target.scrollLeft = 0
}

export function committedRenameValue(draft: string, current: string): string | null {
  const next = draft.trim()
  return next && next !== current ? next : null
}

export function shouldActivateRenameableRow(clickCount: number): boolean {
  return clickCount === 1
}
