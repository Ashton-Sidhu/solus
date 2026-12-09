export function quotedReplyDraft(text: string): string {
  const snippet = text.trim()
  if (!snippet) return ''
  return `${snippet
    .split('\n')
    .map((line) => `> ${line}`)
    .join('\n')}\n\n`
}

type QuoteSelectionListener = (text: string, sourceTabId: string) => void

const browserListeners = new Set<QuoteSelectionListener>()

export function onBrowserQuoteSelection(listener: QuoteSelectionListener): () => void {
  browserListeners.add(listener)
  return () => { browserListeners.delete(listener) }
}

export function quoteBrowserSelection(text: string, sourceTabId: string): void {
  for (const listener of browserListeners) listener(text, sourceTabId)
}
