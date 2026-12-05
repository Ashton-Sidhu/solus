const enabled = process.env.EXPO_PUBLIC_SOLUS_START_TRACE === '1'
const loadedAt = Date.now()
const runtimeAge = Math.round(performance.now())
const steps: Array<[step: string, ms: number]> = []
let write: ((value: string) => void) | null = null

export const START_TRACE_KEY = 'solus.mobile.startTrace'

const snapshot = () => JSON.stringify({ loadedAt, runtimeAge, steps })

export function markStart(step: string): void {
  if (!enabled) return
  steps.push([step, Date.now() - loadedAt])
  write?.(snapshot())
}

export function keepStartTrace(store: (value: string) => void): void {
  if (!enabled) return
  write = store
  store(snapshot())
}
