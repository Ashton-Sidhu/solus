import { useCallback, useSyncExternalStore } from 'react'
import type { SessionList } from '../features/sessions/session-list'
import type { SessionListLayout, SessionListLayoutAnswer, SessionListLayoutOptions } from '../features/sessions/session-list-layout'
import type { SessionRow } from '../features/sessions/session-row'

export function useSessionRow(list: Pick<SessionList, 'row' | 'rowChanges'>, key: string): SessionRow | undefined {
  const subscribe = useCallback((listener: () => void) => list.rowChanges.subscribe(key, listener), [list, key])
  const read = () => list.row(key)
  return useSyncExternalStore(subscribe, read, read)
}

export function useSessionListLayout(layout: SessionListLayout, options: SessionListLayoutOptions): SessionListLayoutAnswer {
  const read = () => layout.answer(options)
  return useSyncExternalStore(layout.subscribe, read, read)
}
