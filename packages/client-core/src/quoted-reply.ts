export function quotedReplyDraft(text: string): string {
  const snippet = text.trim()
  if (!snippet) return ''
  return `${snippet
    .split('\n')
    .map((line) => `> ${line}`)
    .join('\n')}\n\n`
}

type QuoteSelectionListener = (text: string, sourceTabId: string) => void

const listeners = new Set<QuoteSelectionListener>()

export function onQuoteSelection(listener: QuoteSelectionListener): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export function quoteSelection(text: string, sourceTabId: string): void {
  for (const listener of listeners) listener(text, sourceTabId)
}
