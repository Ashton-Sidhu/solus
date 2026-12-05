
export type WakeSignal = 'resume' | 'activation'

export const MEANINGFUL_SUSPENSION_MS = 30_000

type WakeListener = (signal: WakeSignal) => void

const listeners = new Set<WakeListener>()
let installed = false
let hiddenAt: number | null = null

function emit(signal: WakeSignal): void {
  for (const listener of listeners) listener(signal)
}

function installWindowListeners(): void {
  if (installed || !('window' in globalThis)) return
  if (!window.addEventListener) return
  installed = true
  window.addEventListener('online', () => emit('activation'))
  if ('document' in globalThis) {
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') {
        hiddenAt = Date.now()
        return
      }
      const suspendedMs = hiddenAt === null ? 0 : Date.now() - hiddenAt
      hiddenAt = null
      emit(suspendedMs >= MEANINGFUL_SUSPENSION_MS ? 'resume' : 'activation')
    })
  }
}

export function onWakeSignal(listener: WakeListener): () => void {
  installWindowListeners()
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function classifyVisibilityReturn(suspendedMs: number): WakeSignal {
  return suspendedMs >= MEANINGFUL_SUSPENSION_MS ? 'resume' : 'activation'
}
