import { AT_END_PX } from './response-scroll'

export function hasOpenDialog(doc: Document): boolean {
  for (const dialog of doc.querySelectorAll('dialog[open], [role="dialog"], [role="alertdialog"], [aria-modal="true"]')) {
    if (!dialog.closest('[inert], [aria-hidden="true"], [data-state="closed"]') && dialog.getClientRects().length) return true
  }
  return false
}

export function observeSessionReading(scroll: HTMLElement, report: (visible: boolean) => void): () => void {
  const doc = scroll.ownerDocument
  const owner = doc.defaultView
  if (!owner) return () => {}
  let visible = false
  const atEnd = () => scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight < AT_END_PX
  const canRead = () => doc.visibilityState === 'visible' && doc.hasFocus() && scroll.clientHeight > 0
    && atEnd() && !hasOpenDialog(doc)
  const update = () => {
    const next = canRead()
    if (next === visible) return
    visible = next
    report(visible)
  }
  const onScroll = () => {
    if (atEnd() !== visible) update()
  }
  const observer = new MutationObserver(update)
  observer.observe(doc.body, { subtree: true, attributes: true, attributeFilter: ['aria-hidden', 'inert', 'aria-modal', 'open'] })
  const portals = new MutationObserver(update)
  portals.observe(doc.body, { childList: true })
  const resize = new ResizeObserver(update)
  resize.observe(scroll)
  if (scroll.firstElementChild) resize.observe(scroll.firstElementChild)
  scroll.addEventListener('scroll', onScroll, { passive: true })
  owner.addEventListener('focus', update)
  owner.addEventListener('blur', update)
  doc.addEventListener('focusin', update)
  doc.addEventListener('visibilitychange', update)
  update()
  return () => {
    if (visible) report(false)
    observer.disconnect()
    portals.disconnect()
    scroll.removeEventListener('scroll', onScroll)
    resize.disconnect()
    owner.removeEventListener('focus', update)
    owner.removeEventListener('blur', update)
    doc.removeEventListener('focusin', update)
    doc.removeEventListener('visibilitychange', update)
  }
}
