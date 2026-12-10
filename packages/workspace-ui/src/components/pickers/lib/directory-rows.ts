import type { DirectoryEntry } from '@solus/contracts/types'
import type { DirectoryChange } from './directory-edits.svelte'

export type DirectoryGroupLabel = 'Repositories' | 'Folders' | 'Files'

export type DirectoryListItem =
  | { kind: 'heading'; label: DirectoryGroupLabel; count: number }
  | { kind: 'entry'; entry: DirectoryEntry; index: number }

const GROUP_ORDER: DirectoryGroupLabel[] = ['Repositories', 'Folders', 'Files']
const HEADING_HEIGHT = 36
const ROW_HEIGHT = 40

function groupOf(entry: DirectoryEntry): DirectoryGroupLabel {
  if (!entry.isDir) return 'Files'
  return entry.isRepo ? 'Repositories' : 'Folders'
}

export function groupEntries(entries: readonly DirectoryEntry[]): DirectoryEntry[] {
  return GROUP_ORDER.flatMap((label) => entries.filter((entry) => groupOf(entry) === label))
}

export function directoryListItems(rows: readonly DirectoryEntry[]): DirectoryListItem[] {
  const items: DirectoryListItem[] = []
  let heading: Extract<DirectoryListItem, { kind: 'heading' }> | null = null
  rows.forEach((entry, index) => {
    const label = groupOf(entry)
    if (heading?.label !== label) {
      heading = { kind: 'heading', label, count: 0 }
      items.push(heading)
    }
    heading.count += 1
    items.push({ kind: 'entry', entry, index })
  })
  return items
}

export function directoryItemKey(item: DirectoryListItem): string {
  return item.kind === 'heading' ? `group:${item.label}` : item.entry.path
}

export function directoryItemHeight(item: DirectoryListItem): number {
  return item.kind === 'heading' ? HEADING_HEIGHT : ROW_HEIGHT
}

let nameCollator: Intl.Collator | null = null

function placeEntry(entries: DirectoryEntry[], entry: DirectoryEntry): void {
  nameCollator ??= new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })
  const { compare } = nameCollator
  const following = entries.findIndex(
    (other) => other.isDir === entry.isDir && compare(other.name, entry.name) > 0,
  )
  if (following >= 0) entries.splice(following, 0, entry)
  else if (entry.isDir) entries.splice(entries.filter((other) => other.isDir).length, 0, entry)
  else entries.push(entry)
}

export function applyDirectoryChange(entries: DirectoryEntry[], change: DirectoryChange): void {
  if (change.kind !== 'created') {
    const index = entries.findIndex((entry) => entry.path === change.entry.path)
    if (index >= 0) entries.splice(index, 1)
  }
  if (change.kind === 'created') {
    placeEntry(entries, { name: change.name, isDir: true, path: change.path })
  } else if (change.kind === 'renamed') {
    placeEntry(entries, { ...change.entry, name: change.name, path: change.path, isProject: false })
  }
}
