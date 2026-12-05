export function panelKeepsKey(key: string, inTextField: boolean): boolean {
  if (key === 'Escape') return false
  if (inTextField || key === 'Tab') return true
  return key.length === 1 || key === 'ArrowUp' || key === 'ArrowDown'
}

export function nextPanelControl(count: number, current: number, key: string): number {
  if (key === 'ArrowDown') return Math.min(count - 1, current + 1)
  if (key === 'ArrowUp') return Math.max(0, current - 1)
  return current
}
