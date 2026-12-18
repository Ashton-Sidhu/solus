import type { BrowserSnapshot } from '@solus/contracts/browser-types'

const nodeRef = /^ *- '?[\w-]+(?: "(?:\\.|[^"\\])*"| \/.*?\/)?(?: \[[^\]]+\])* \[ref=([^\]\s]+)\](?: \[[^\]]+\])*'?(?=:|$)/

export function renderSnapshotTree(snapshot: BrowserSnapshot, maxElements?: number): string {
  const tree = snapshot.accessibilityTree
  if (!tree) return ''

  const notes = new Map<string, string>()
  for (const { ref, identifier, source, coveredBy } of snapshot.elements) {
    const details: string[] = []
    if (identifier) details.push(`id=${JSON.stringify(identifier)}`)
    if (source) details.push(`${source.file}:${source.line}`)
    if (coveredBy) details.push(`(covered by ${coveredBy})`)
    if (details.length) notes.set(ref, details.join(' ').replace(/[\r\n\u2028\u2029]+/g, ' '))
  }
  if (!notes.size && maxElements === undefined) return tree

  const limit = Math.max(0, Math.trunc(maxElements ?? Infinity))
  const lines = tree.split('\n')
  let count = 0
  for (let i = 0; i < lines.length; i++) {
    const ref = nodeRef.exec(lines[i])?.[1]
    if (!ref) continue
    if (count === limit) {
      lines.length = i
      lines.push(`# Tree truncated (maxElements=${limit}).`)
      break
    }
    count++
    const note = notes.get(ref)
    if (note) lines[i] += `  # ${note}`
  }
  return lines.join('\n')
}
