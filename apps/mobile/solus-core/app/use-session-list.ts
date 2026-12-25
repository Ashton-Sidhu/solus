import { useCallback, useSyncExternalStore } from 'react'
import type { SessionList } from '../features/sessions/session-list'
import type { SessionListLayout, SessionListLayoutAnswer, SessionListLayoutOptions } from '../features/sessions/session-list-layout'
import type { SessionRow } from '../features/sessions/session-row'

export function useSessionRow(list: Pick<SessionList, 'row' | 'rowChanges'>, key: string, visible = true): SessionRow | undefined {
  const subscribe = useCallback((listener: () => void) => list.rowChanges.subscribe(key, listener), [list, key])
  const read = () => list.row(key)
  return useSyncExternalStore(visible ? subscribe : subscribeNever, read, read)
}

const subscribeNever = () => () => {}

export function useSessionListLayout(layout: SessionListLayout, options: SessionListLayoutOptions, visible: boolean): SessionListLayoutAnswer {
  const read = () => visible ? layout.answer(options) : layout.lastAnswer() ?? layout.answer(options)
  return useSyncExternalStore(visible ? layout.subscribe : subscribeNever, read, read)
}
