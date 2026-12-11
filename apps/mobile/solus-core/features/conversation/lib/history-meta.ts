export interface HistoryMeta {
  readonly historyCursor: string | null
  readonly hasMoreHistory: boolean
  readonly loading: boolean
  readonly error: string | null
}

export const EMPTY_HISTORY_META: HistoryMeta = {
  historyCursor: null,
  hasMoreHistory: false,
  loading: false,
  error: null,
}

export function historyMetaAfterPage(before: string | null): HistoryMeta {
  return { historyCursor: before, hasMoreHistory: before !== null, loading: false, error: null }
}

export function clearHistoryLoading(requestCursor: string, history: HistoryMeta): HistoryMeta {
  if (history.historyCursor !== requestCursor || !history.loading) return history
  return { ...history, loading: false }
}
