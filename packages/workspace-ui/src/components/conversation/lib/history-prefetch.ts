import { HISTORY_PREFETCH_SCREENS } from '@solus/client-core/session-history-page'

export interface HistoryScroll {
  scrollTop: number
  clientHeight: number
  scrollHeight: number
  atEnd: boolean
}

export function shouldReadOlderHistory(scroll: HistoryScroll, force = false): boolean {
  if (force) return true
  if (scroll.scrollHeight <= scroll.clientHeight) return true
  if (scroll.atEnd) return false
  return scroll.scrollTop <= scroll.clientHeight * HISTORY_PREFETCH_SCREENS
}
