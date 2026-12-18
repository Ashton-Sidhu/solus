import { getContext, setContext } from 'svelte'
import type { PaneId } from '../../../contexts/workspace/routing/location'

export interface PaneCopyTarget {
  label: string
  value: string | null
}

type ReadCopyTarget = () => PaneCopyTarget | null

const COPY_TARGET_PANE = Symbol('copy-target-pane')
const publishedTargets = new Map<PaneId, Set<ReadCopyTarget>>()

export function setCopyTargetPane(readPaneId: () => PaneId): void {
  setContext(COPY_TARGET_PANE, readPaneId)
}

export function publishCopyTarget(read: ReadCopyTarget): void {
  const readPaneId = getContext<(() => PaneId) | undefined>(COPY_TARGET_PANE)
  if (!readPaneId) return
  $effect(() => {
    const paneId = readPaneId()
    const targets = publishedTargets.get(paneId) ?? new Set<ReadCopyTarget>()
    targets.add(read)
    publishedTargets.set(paneId, targets)
    return () => {
      targets.delete(read)
      if (targets.size === 0) publishedTargets.delete(paneId)
    }
  })
}

export function publishedCopyTarget(paneId: PaneId): PaneCopyTarget | null {
  for (const read of publishedTargets.get(paneId) ?? []) {
    const target = read()
    if (target) return target
  }
  return null
}
