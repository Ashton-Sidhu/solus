export interface HostDisplay {
  readonly pinned: readonly string[]
  readonly hidden: readonly string[]
}

export const defaultHostDisplay: HostDisplay = { pinned: [], hidden: [] }

export function readHostDisplay(value: unknown): HostDisplay {
  const ids = (entries: unknown): string[] =>
    Array.isArray(entries) ? entries.filter((id): id is string => typeof id === 'string') : []
  if (!value || typeof value !== 'object') return defaultHostDisplay
  return {
    pinned: ids('pinned' in value && value.pinned),
    hidden: ids('hidden' in value && value.hidden),
  }
}

export function toggleHostDisplay(display: HostDisplay, key: keyof HostDisplay, id: string): HostDisplay {
  const ids = display[key]
  return { ...display, [key]: ids.includes(id) ? ids.filter((entry) => entry !== id) : [...ids, id] }
}

export function displayHosts<T>(display: HostDisplay, rows: readonly T[], idOf: (row: T) => string, showHidden = false): T[] {
  const pinned: T[] = []
  const others: T[] = []
  for (const row of rows) {
    const id = idOf(row)
    if (display.hidden.includes(id) && !showHidden) continue
    if (display.pinned.includes(id)) pinned.push(row)
    else others.push(row)
  }
  return pinned.concat(others)
}
