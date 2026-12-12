import type { Range } from '@pierre/diffs/edit'
import type { SourceRange } from '@solus/client-core/source-excerpt'

export function selectedSourceLines({ start, end }: Range): SourceRange {
  return {
    startLine: start.line + 1,
    endLine: end.line + (end.character === 0 && end.line > start.line ? 0 : 1),
  }
}

export function quoteButton(quote: () => void): HTMLButtonElement {
  const button = document.createElement('button')
  button.type = 'button'
  button.textContent = 'Quote'
  button.title = 'Quote lines in chat'
  button.dataset.solusQuote = ''
  button.onmousedown = (event) => event.preventDefault()
  button.onclick = quote
  return button
}

export function selectedReadOnlyLines(root: ShadowRoot): SourceRange | null {
  const selection = document.getSelection()
  if (!selection || selection.isCollapsed) return null
  const range = selection.getComposedRanges?.({ shadowRoots: [root] })[0]
  if (!range || !root.contains(range.startContainer) || !root.contains(range.endContainer)) return null
  const first = range.startContainer.parentElement?.closest('[data-line]')
  const last = range.endContainer.parentElement?.closest('[data-line]')
  if (!first || !last) return null
  const startLine = Number(first.getAttribute('data-line'))
  let endLine = Number(last.getAttribute('data-line'))
  if (range.endOffset === 0 && endLine > startLine) {
    const prefix = document.createRange()
    prefix.setStart(last, 0)
    prefix.setEnd(range.endContainer, 0)
    if (!prefix.toString()) endLine--
  }
  return startLine > 0 && endLine >= startLine ? { startLine, endLine } : null
}
