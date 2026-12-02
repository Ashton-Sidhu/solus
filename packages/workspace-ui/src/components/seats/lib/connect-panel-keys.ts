/**
 * The keys the picker's connect panel keeps from the menu it sits in. The menu
 * closes on Tab and jumps to a row on a typed letter; inside the panel Tab moves
 * between its controls and letters go to its token field. Escape still closes
 * the menu, and ← still returns to the agent rail.
 */
export function panelKeepsKey(key: string, inTextField: boolean): boolean {
  if (key === 'Escape') return false
  if (inTextField || key === 'Tab') return true
  return key.length === 1 || key === 'ArrowUp' || key === 'ArrowDown'
}

/** The control ↑ or ↓ lands on, in the panel's own order; the ends stay put. */
export function nextPanelControl(count: number, current: number, key: string): number {
  if (key === 'ArrowDown') return Math.min(count - 1, current + 1)
  if (key === 'ArrowUp') return Math.max(0, current - 1)
  return current
}
