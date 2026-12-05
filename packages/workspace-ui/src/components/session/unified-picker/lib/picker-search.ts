import { searchTokens, type SearchQuery } from '@solus/contracts/search-query'


export type PickerSort = 'relevance' | 'recency'

export type PickerSearchMode = 'full-text' | 'keywords'

export const PICKER_SORT_LABELS = {
  relevance: 'Relevance',
  recency: 'Recency',
} satisfies Record<PickerSort, string>

export const PICKER_SORT_HINTS = {
  relevance: 'best match first',
  recency: 'newest first',
} satisfies Record<PickerSort, string>

const flattened = new Map<string, string>()
const FLATTENED_CAP = 8192

export function flattenedLower(text: string): string {
  let value = flattened.get(text)
  if (value === undefined) {
    if (flattened.size >= FLATTENED_CAP) flattened.clear()
    value = searchTokens(text).map(token => token.text).join(' ')
    flattened.set(text, value)
  }
  return value
}

export function matchWindow(text: string, search: SearchQuery): string {
  const flat = text.replace(/\s+/g, ' ').trim()
  const at = search.firstHit(flat)
  if (at < 0) return flat.slice(0, 100)
  const start = Math.max(0, at - 32)
  const end = Math.min(flat.length, at + 72)
  return `${start > 0 ? '…' : ''}${flat.slice(start, end)}${end < flat.length ? '…' : ''}`
}
