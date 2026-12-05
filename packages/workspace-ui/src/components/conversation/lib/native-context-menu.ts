import type { NativeContextMenuItem } from '@solus/contracts/host-api'
import { localApi } from '@solus/client-core/local-api'

export type ContextMenuEntry =
  | { label: string; run: () => void }
  | { label: string; submenu: { label: string; run: () => void }[] }


const actions = new Map<string, () => void>()
let offer = 0
let isSubscribed = false

export function hasNativeContextMenu(): boolean {
  return !!localApi.setContextMenuItems && !!localApi.onContextMenuItem
}

export function contextMenuItems(entries: ContextMenuEntry[], offerId: number, register: (id: string, run: () => void) => void): NativeContextMenuItem[] {
  let index = 0
  const item = (label: string, run: () => void): NativeContextMenuItem => {
    const id = `${offerId}:${index++}`
    register(id, run)
    return { id, label }
  }
  return entries.map((entry) =>
    'submenu' in entry
      ? { id: `${offerId}:${index++}`, label: entry.label, submenu: entry.submenu.map((child) => item(child.label, child.run)) }
      : item(entry.label, entry.run))
}

export function offerNativeContextMenuItems(entries: ContextMenuEntry[]): void {
  const setItems = localApi.setContextMenuItems
  const onItem = localApi.onContextMenuItem
  if (!setItems || !onItem) return
  if (!isSubscribed) {
    isSubscribed = true
    onItem((id) => actions.get(id)?.())
  }
  actions.clear()
  setItems(contextMenuItems(entries, ++offer, (id, run) => actions.set(id, run)))
}
