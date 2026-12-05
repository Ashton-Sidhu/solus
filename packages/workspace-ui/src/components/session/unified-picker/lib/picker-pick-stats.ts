import { z } from 'zod'
import type { SolusEventMap, Via } from '@solus/contracts/analytics-events'
import { SearchQuery } from '@solus/contracts/search-query'
import type { PickerEntry, PickerList } from './picker-rows'
import type { PickerSort } from './picker-search'

const MEMORY_KEY = 'solus-picker-pick-memory'
const MEMORY_LIMIT = 200
const MEMORY_DAYS = 21
const DAY_MS = 86_400_000

const memorySchema = z.array(z.object({ query: z.string(), row: z.string(), at: z.number() }))
type RememberedPick = z.infer<typeof memorySchema>[number]

function hash(text: string): string {
  let value = 0x811c9dc5
  for (let index = 0; index < text.length; index++) {
    value ^= text.charCodeAt(index)
    value = Math.imul(value, 0x01000193)
  }
  return (value >>> 0).toString(36)
}

function sectionOf(list: PickerList, entry: PickerEntry): SolusEventMap['session_search_picked']['section'] {
  let section: SolusEventMap['session_search_picked']['section'] = 'none'
  for (const row of list.rows) {
    if (row === entry) return section
    if (row.kind !== 'header') continue
    const key = row.key.slice('header:'.length)
    section = key === 'top' || key === 'tasks' || key === 'sessions' || key === 'messages' ? key : 'other'
  }
  return section
}

function matchedIn(entry: PickerEntry): string {
  if (entry.kind === 'task') return entry.matchedIn ?? 'none'
  if (entry.kind === 'record') return entry.passage ? 'evidence' : 'title'
  return entry.reason?.field ?? 'none'
}

function kindOf(entry: PickerEntry): SolusEventMap['session_search_picked']['kind'] {
  if (entry.kind !== 'record') return entry.kind
  return entry.record.type === 'pullRequest' ? 'pull_request' : entry.record.type
}

export function rememberPick(
  storage: Pick<Storage, 'getItem' | 'setItem'>,
  words: readonly string[],
  rowKey: string,
  now: number,
): SolusEventMap['session_search_picked']['repeat'] {
  const query = hash(words.join(' '))
  const row = hash(rowKey)
  let memory: RememberedPick[] = []
  try {
    memory = memorySchema.parse(JSON.parse(storage.getItem(MEMORY_KEY) ?? '[]'))
  } catch {
  }
  memory = memory.filter(item => now - item.at <= MEMORY_DAYS * DAY_MS)
  const before = memory.find(item => item.query === query)
  const repeat = !before ? 'new' : before.row === row ? 'same_choice' : 'other_choice'
  memory = [{ query, row, at: now }, ...memory.filter(item => item.query !== query)].slice(0, MEMORY_LIMIT)
  try {
    storage.setItem(MEMORY_KEY, JSON.stringify(memory))
  } catch {
  }
  return repeat
}

export function pickedEvent(input: {
  list: PickerList
  entry: PickerEntry
  query: string
  sort: PickerSort
  via: Via
  storage: Pick<Storage, 'getItem' | 'setItem'>
  now: number
}): SolusEventMap['session_search_picked'] | null {
  const { words } = new SearchQuery(input.query)
  if (!words.length) return null
  return {
    position: input.entry.entryIndex + 1,
    section: sectionOf(input.list, input.entry),
    kind: kindOf(input.entry),
    matched_in: matchedIn(input.entry),
    query_words: words.length,
    sort: input.sort,
    repeat: rememberPick(input.storage, words, input.entry.key, input.now),
    via: input.via,
  }
}
