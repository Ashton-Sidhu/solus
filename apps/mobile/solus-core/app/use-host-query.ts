import { useCallback, useMemo, useRef, useSyncExternalStore } from 'react'
import { IDLE, shownValue, type HostQuery, type LoadState } from '../lib/host-query'

export interface HostQueryView<T> {
  readonly data: T | null
  readonly error: Error | null
  readonly isPending: boolean
  readonly isRefreshing: boolean
  readonly refresh: () => void
}

export function useHostQuery<I, T>(query: HostQuery<I, T>, key: string | null): HostQueryView<T> {
  const subscribe = useCallback(
    (listener: () => void) => (key === null ? () => {} : query.subscribe(key, listener)),
    [query, key],
  )
  const read = useCallback((): LoadState<T> => (key === null ? IDLE : query.stateOf(key)), [query, key])
  const state = useSyncExternalStore(subscribe, read, read)
  const refresh = useCallback(() => {
    if (key !== null) void query.refresh(key)
  }, [query, key])
  return useMemo(() => ({
    data: shownValue(state),
    error: state.kind === 'failed' ? state.error : null,
    isPending: state.kind === 'loading' || (state.kind === 'idle' && key !== null),
    isRefreshing: state.kind === 'loading' && state.value !== null,
    refresh,
  }), [state, key, refresh])
}

const NO_STATES: readonly never[] = []

export function useHostQueryStates<I, T>(query: HostQuery<I, T>, keys: readonly string[]): readonly LoadState<T>[] {
  const joined = keys.join('\n')
  const held = useRef<readonly LoadState<T>[]>(NO_STATES)
  const subscribe = useCallback((listener: () => void) => {
    const stops = joined === '' ? [] : joined.split('\n').map((key) => query.subscribe(key, listener))
    return () => { for (const stop of stops) stop() }
  }, [query, joined])
  const read = useCallback(() => {
    const next = joined === '' ? NO_STATES : joined.split('\n').map(query.stateOf)
    if (next.length === held.current.length && next.every((state, index) => state === held.current[index])) return held.current
    held.current = next
    return next
  }, [query, joined])
  return useSyncExternalStore(subscribe, read, read)
}
