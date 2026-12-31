import { selectedWebUrl } from './external-link'

const NATIVE_MENU_TARGET = 'input, textarea, select, [contenteditable]:not([contenteditable="false"]), img, video, audio, [role="menu"]'
const OWN_MENU_TARGET = '[data-slot="context-menu-trigger"]'

export interface SelectionContext {
  tabId: string | undefined
  text: string
  /** The document selection that `text` came from. Null for text a sandboxed render reported. */
  selection: Selection | null
  quote: boolean
  url: string | null
  link: string | null
  transcript: HTMLElement | null
}

export interface SelectionMenuPoint extends SelectionContext {
  x: number
  y: number
  previouslyFocused: Element | null
}

function selectedTextAt(target: Element, selection: Selection | null) {
  const range = selection?.rangeCount === 1 && !selection.isCollapsed ? selection.getRangeAt(0) : null
  const text = selection && range?.intersectsNode(target) ? selection.toString() : ''
  return { text: text.trim() ? text : '', range }
}

function webLinkAt(target: Element): string | null {
  const anchor = target.closest<HTMLAnchorElement>('a[href]')
  return anchor && /^https?:$/.test(anchor.protocol) ? anchor.href : null
}

/** A browser keeps its own menu for text outside a reply. The desktop app has no such menu, so it `coversPage`. */
export function selectionContext(target: Element, selection: Selection | null, coversPage: boolean): SelectionContext | null {
  if (target.closest(NATIVE_MENU_TARGET)) return null
  const transcript = target.closest<HTMLElement>('[data-conversation-tab-id]')
  const { text, range } = selectedTextAt(target, selection)
  const quotable = coversPage ? transcript : target.closest('[data-assistant-text]')
  const quote = Boolean(text && quotable?.contains(range?.commonAncestorContainer ?? null))
  const link = transcript || coversPage ? webLinkAt(target) : null
  const url = link ?? selectedWebUrl(text)
  const hasDesktopMenu = coversPage && (text !== '' || transcript !== null)
  if (!quote && !url && !hasDesktopMenu) return null
  return { tabId: transcript?.dataset.conversationTabId, text, selection, quote, url, link, transcript }
}

export function isMenuKey(event: KeyboardEvent): boolean {
  return event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')
}

export function selectionMenuAt(event: MouseEvent | KeyboardEvent, coversPage: boolean): SelectionMenuPoint | null {
  if (event.defaultPrevented || !(event.target instanceof Element) || event.target.closest(OWN_MENU_TARGET)) return null
  const { ownerDocument } = event.target
  const selection = ownerDocument.getSelection()
  let target = event.target
  let x: number
  let y: number
  if (event instanceof KeyboardEvent) {
    const range = selection?.rangeCount && !selection.isCollapsed ? selection.getRangeAt(0) : null
    if (range && target.contains(range.commonAncestorContainer) && (target === ownerDocument.body || target.matches('[data-conversation-tab-id]'))) {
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
  const context = selectionContext(target, selection, coversPage)
  return context && { ...context, x, y, previouslyFocused: ownerDocument.activeElement }
}
