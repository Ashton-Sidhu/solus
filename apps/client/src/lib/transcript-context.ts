import { selectedWebUrl } from '@solus/workspace-ui/components/conversation/lib/external-link'

const nativeMenuTarget = 'input, textarea, select, [contenteditable]:not([contenteditable="false"]), img, video, audio, [data-slot="context-menu-trigger"], [role="menu"]'

export function transcriptContext(target: Element, selection: Selection | null) {
  if (target.closest(nativeMenuTarget)) return null
  const transcript = target.closest<HTMLElement>('[data-conversation-tab-id]')
  const tabId = transcript?.dataset.conversationTabId
  const range = selection?.rangeCount === 1 && !selection.isCollapsed ? selection.getRangeAt(0) : null
  const node = range?.commonAncestorContainer
  const selected = selection && range?.intersectsNode(target) ? selection.toString() : ''
  const message = target.closest('[data-assistant-text]')
  const quote = Boolean(message?.contains(node ?? null) && selected.trim())
  const anchor = transcript && target.closest<HTMLAnchorElement>('a[href]')
  const link = anchor && /^https?:$/.test(anchor.protocol) ? anchor.href : null
  const url = link ?? selectedWebUrl(selected)
  return quote || url ? { tabId, text: selected, quote, url, link, transcript } : null
}

export function contextAtEvent(event: MouseEvent | KeyboardEvent) {
  if (event.defaultPrevented || !(event.target instanceof Element)) return null
  if (event instanceof KeyboardEvent && event.key !== 'ContextMenu' && !(event.shiftKey && event.key === 'F10')) return null
  const selection = window.getSelection()
  let target = event.target
  let x: number
  let y: number
  if (event instanceof KeyboardEvent) {
    const range = selection?.rangeCount && !selection.isCollapsed ? selection.getRangeAt(0) : null
    if (range && target.contains(range.commonAncestorContainer) && (target === document.body || target.matches('[data-conversation-tab-id]'))) {
      const start = range.startContainer
      target = start instanceof Element ? start : start.parentElement ?? target
    }
    const rect = (range?.intersectsNode(target) ? range : target).getBoundingClientRect()
    x = rect.left
    y = rect.bottom
  } else {
    x = event.clientX
    y = event.clientY
  }
  const context = transcriptContext(target, selection)
  return context && { ...context, x, y, previouslyFocused: document.activeElement }
}
