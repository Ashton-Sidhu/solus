import { getContext, setContext } from 'svelte'
import { getOwnerWindow } from '../lib/owner-window'

const KEY = Symbol('popover-layer')

export function setPopoverLayer(ref: { el: HTMLElement | null }): void {
  setContext(KEY, ref)
}

export function getPopoverLayer(): { el: HTMLElement | null } {
  return getContext(KEY)
}

export function useClickOutside(
  isOpen: () => boolean,
  refs: () => Array<HTMLElement | null>,
  onOutside: () => void,
): void {
  const ownerDocument = getOwnerWindow().document
  $effect(() => {
    if (!isOpen()) return
    const handler = (e: MouseEvent) => {
      if (!(e.target instanceof Node)) return
      const target = e.target
      for (const el of refs()) {
        if (el?.contains(target)) return
      }
      onOutside()
    }
    const timer = window.setTimeout(() => {
      ownerDocument.addEventListener('mousedown', handler)
    }, 0)
    return () => {
      window.clearTimeout(timer)
      ownerDocument.removeEventListener('mousedown', handler)
    }
  })
}
