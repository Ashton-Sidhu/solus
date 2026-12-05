import type { AnnotationsChanged } from '@solus/contracts/types'

type AnnotationsChangedListener = (change: AnnotationsChanged) => void
const listeners = new Set<AnnotationsChangedListener>()

export function onAnnotationsChanged(listener: AnnotationsChangedListener): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function notifyAnnotationsChanged(change: AnnotationsChanged): void {
  for (const listener of listeners) listener(change)
}
