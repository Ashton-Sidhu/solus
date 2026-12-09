export function citationSelection(selection: Selection | null, assistantOnly: boolean) {
  if (!selection || selection.isCollapsed || selection.rangeCount !== 1) return null
  const node = selection.getRangeAt(0).commonAncestorContainer
  const element = node instanceof Element ? node : node.parentElement
  if (assistantOnly && !element?.closest('[data-assistant-text]')) return null

  const tabId = element?.closest<HTMLElement>('[data-conversation-tab-id]')?.dataset.conversationTabId
  if (!tabId) return null
  const text = selection.toString().trim()
  return text ? { tabId, text } : null
}
