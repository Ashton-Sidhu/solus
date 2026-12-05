import { readSearchQueryHistory, rememberSearchQuery } from '@solus/client-core/session-search-history'

const STORAGE_KEY = 'solus:session-search-history:v1'
let queries = $state.raw<readonly string[]>([])
let lastStoredValue: string | null | undefined

function refresh(): void {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (raw === lastStoredValue) return
    lastStoredValue = raw
    queries = readSearchQueryHistory(JSON.parse(raw ?? 'null'))
  } catch {
  }
}

function persist(next: readonly string[]): void {
  queries = next
  try {
    const raw = JSON.stringify(next)
    localStorage.setItem(STORAGE_KEY, raw)
    lastStoredValue = raw
  } catch {
  }
}

export const sessionSearchHistory = {
  get queries() { return queries },
  remember(query: string) {
    refresh()
    const next = rememberSearchQuery(queries, query)
    if (next !== queries) persist(next)
  },
  clear() { persist([]) },
  refresh,
  onStorage(event: StorageEvent) {
    if (event.key === STORAGE_KEY || event.key === null) refresh()
  },
}
