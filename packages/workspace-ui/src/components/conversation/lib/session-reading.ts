import { scheduleSessionRead, type SessionResult } from '@solus/client-core/session-result'
import { AT_END_PX } from './response-scroll'

function hasOpenDialog(doc: Document): boolean {
  for (const dialog of doc.querySelectorAll('dialog[open], [role="dialog"], [role="alertdialog"], [aria-modal="true"]')) {
    if (!dialog.closest('[inert], [aria-hidden="true"], [data-state="closed"]') && dialog.getClientRects().length) return true
  }
  return false
}

export function observeSessionReading(scroll: HTMLElement, result: SessionResult, read: () => void): () => void {
  const doc = scroll.ownerDocument
  const owner = doc.defaultView
  if (!owner || result === 'failed') return () => {}
  let cancel: (() => void) | undefined
  const canRead = () => doc.visibilityState === 'visible' && doc.hasFocus() && scroll.clientHeight > 0
    && scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight < AT_END_PX && !hasOpenDialog(doc)
  const update = () => {
    if (!canRead()) {
      cancel?.()
      cancel = undefined
    } else if (!cancel) {
      cancel = scheduleSessionRead(result, () => {
        cancel = undefined
        if (canRead()) read()
      })
    }
  }
  const observer = new MutationObserver(update)
  observer.observe(doc.body, { subtree: true, attributes: true, attributeFilter: ['aria-hidden', 'inert', 'aria-modal', 'open'] })
  const portals = new MutationObserver(update)
  portals.observe(doc.body, { childList: true })
  const resize = new ResizeObserver(update)
  resize.observe(scroll)
  if (scroll.firstElementChild) resize.observe(scroll.firstElementChild)
  scroll.addEventListener('scrollend', update)
  owner.addEventListener('focus', update)
  owner.addEventListener('blur', update)
  doc.addEventListener('focusin', update)
  doc.addEventListener('visibilitychange', update)
  update()
  return () => {
    cancel?.()
    observer.disconnect()
    portals.disconnect()
    scroll.removeEventListener('scrollend', update)
    resize.disconnect()
    owner.removeEventListener('focus', update)
    owner.removeEventListener('blur', update)
    doc.removeEventListener('focusin', update)
    doc.removeEventListener('visibilitychange', update)
  }
}
