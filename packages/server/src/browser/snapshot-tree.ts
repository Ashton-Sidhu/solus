import type { BrowserSnapshot } from '@solus/contracts/browser-types'

const nodeRef = /^ *- '?[\w-]+(?: "(?:\\.|[^"\\])*"| \/.*?\/)?(?: \[[^\]]+\])* \[ref=([^\]\s]+)\](?: \[[^\]]+\])*'?(?=:|$)/

function elementNotes(elements: BrowserSnapshot['elements']) {
  const notes = new Map<string, string>()
  for (const { ref, identifier, source, coveredBy } of elements) {
    const details: string[] = []
    if (identifier) details.push(`id=${JSON.stringify(identifier)}`)
    if (source) details.push(`${source.file}:${source.line}`)
    if (coveredBy) details.push(`(covered by ${coveredBy})`)
    if (details.length) notes.set(ref, details.join(' ').replace(/[\r\n\u2028\u2029]+/g, ' '))
  }
  return notes
}

// Keep groups of siblings together, particularly repeated rows with identical actions.
// Only unwrap a plain container around a single leaf or a field repeating its label.
function compactLines(tree: string, notes: Map<string, string>): string[] {
  const input = tree.split('\n')
  const lines: string[] = []
  for (let i = 0; i < input.length; i++) {
    const line = input[i]
    const wrapper = /^( *)- generic \[ref=([\w-]+)\]:$/.exec(line)
    if (!wrapper || notes.has(wrapper[2])) {
      lines.push(line)
      continue
    }
    const indent = wrapper[1] + '  '
    const first = input[i + 1]
    const second = input[i + 2]
    if (!first?.startsWith(indent + '- ')) {
      lines.push(line)
      continue
    }
    if (!second?.startsWith(indent)) {
      lines.push(first.slice(2))
      i++
    } else if (!input[i + 3]?.startsWith(indent) && second.startsWith(indent + '- ') && repeatedLabel(first, second)) {
      lines.push((first.startsWith(indent + '- text: ') ? second : first).slice(2))
      i += 2
    } else {
      lines.push(wrapper[1] + '- generic:')
    }
  }
  return lines
}

function repeatedLabel(first: string, second: string): boolean {
  const label = /^ *- text: (.+)$/
  const control = /^ *- (?:textbox|checkbox|radio|combobox|searchbox|spinbutton|switch) "([^"\\]+)" /
  const text = label.exec(first)?.[1] ?? label.exec(second)?.[1]
  return !!text && text === (control.exec(first)?.[1] ?? control.exec(second)?.[1])
}

export function renderSnapshotTree(snapshot: BrowserSnapshot, maxElements?: number): string {
  const tree = snapshot.accessibilityTree
  if (!tree) return ''
  const notes = elementNotes(snapshot.elements)
  const limit = Math.max(0, Math.trunc(maxElements ?? Infinity))
  const lines = snapshot.screenshot ? tree.split('\n') : compactLines(tree, notes)
  let count = 0
  for (let i = 0; i < lines.length; i++) {
    const ref = nodeRef.exec(lines[i])?.[1]
    if (!ref) continue
    const note = notes.get(ref)
    if (!snapshot.screenshot && !note && /^ *- paragraph \[ref=[\w-]+\]: /.test(lines[i])) {
      lines[i] = lines[i].replace(/ \[ref=[\w-]+\]/, '')
    } else if (count++ === limit) {
      lines.length = i
      lines.push(`# Tree truncated (maxElements=${limit}).`)
      break
    }
    if (note) lines[i] += `  # ${note}`
  }
  return lines.join('\n')
}
