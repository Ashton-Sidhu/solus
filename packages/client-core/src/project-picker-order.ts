export interface PickerOrderEntry {
  key: string
  name: string
  lastUsed: number
}

/** The order of every project picker: pinned projects in pin order, then the most recently used. */
export function byPickerOrder(pinnedIds: readonly string[]): (a: PickerOrderEntry, b: PickerOrderEntry) => number {
  const pins = new Map(pinnedIds.map((id, index) => [id, index]))
  return (a, b) =>
    (pins.get(a.key) ?? pins.size) - (pins.get(b.key) ?? pins.size)
    || b.lastUsed - a.lastUsed
    || a.name.localeCompare(b.name)
    || a.key.localeCompare(b.key)
}
