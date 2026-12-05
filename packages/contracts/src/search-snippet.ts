export const SNIPPET_HIT_OPEN = '\u0001'
export const SNIPPET_HIT_CLOSE = '\u0002'

export interface SnippetRun {
  text: string
  hit: boolean
}

export function plainSnippet(snippet: string): string {
  return snippet.replaceAll(SNIPPET_HIT_OPEN, '').replaceAll(SNIPPET_HIT_CLOSE, '')
}

export function snippetRuns(snippet: string): SnippetRun[] {
  const runs: SnippetRun[] = []
  let from = 0
  for (;;) {
    const open = snippet.indexOf(SNIPPET_HIT_OPEN, from)
    if (open < 0) break
    const close = snippet.indexOf(SNIPPET_HIT_CLOSE, open + 1)
    if (close < 0) break
    if (open > from) runs.push({ text: snippet.slice(from, open), hit: false })
    runs.push({ text: snippet.slice(open + 1, close), hit: true })
    from = close + 1
  }
  if (from < snippet.length) runs.push({ text: plainSnippet(snippet.slice(from)), hit: false })
  return runs.length ? runs : [{ text: '', hit: false }]
}

export function snippetWindow(snippet: string, before = 32, after = 72): string {
  const runs = snippetRuns(snippet.replace(/\s+/g, ' ').trim())
  let plainLength = 0
  let firstHitAt = -1
  for (const run of runs) {
    if (run.hit && firstHitAt < 0) firstHitAt = plainLength
    plainLength += run.text.length
  }
  if (firstHitAt < 0) return runs.map((run) => run.text).join('').slice(0, before + after)
  const start = Math.max(0, firstHitAt - before)
  const end = Math.min(plainLength, firstHitAt + after)
  let out = ''
  let at = 0
  for (const run of runs) {
    const runStart = Math.max(at, start)
    const runEnd = Math.min(at + run.text.length, end)
    if (runEnd > runStart) {
      const piece = run.text.slice(runStart - at, runEnd - at)
      out += run.hit ? `${SNIPPET_HIT_OPEN}${piece}${SNIPPET_HIT_CLOSE}` : piece
    }
    at += run.text.length
  }
  return `${start > 0 ? '…' : ''}${out.trim()}${end < plainLength ? '…' : ''}`
}
