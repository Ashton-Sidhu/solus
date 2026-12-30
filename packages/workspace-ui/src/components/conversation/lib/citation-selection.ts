export interface CitationSelection {
  tabId: string
  text: string
}

let renderSelection: CitationSelection | null = null

/**
 * Runs `cite` with text selected in a sandboxed render as the selection to cite.
 * The app cannot read a selection inside the frame, so the frame reports it.
 */
export function withRenderSelection(selection: CitationSelection, cite: () => void): void {
  renderSelection = selection
  try {
    cite()
  } finally {
    renderSelection = null
  }
}

export function citationSelection(selection: Selection | null, assistantOnly: boolean): CitationSelection | null {
  if (renderSelection) return renderSelection
  if (!selection || selection.isCollapsed || selection.rangeCount !== 1) return null
  const node = selection.getRangeAt(0).commonAncestorContainer
  const element = node instanceof Element ? node : node.parentElement
  if (assistantOnly && !element?.closest('[data-assistant-text]')) return null

  const tabId = element?.closest<HTMLElement>('[data-conversation-tab-id]')?.dataset.conversationTabId
  if (!tabId) return null
  const text = selection.toString().trim()
  return text ? { tabId, text } : null
}
