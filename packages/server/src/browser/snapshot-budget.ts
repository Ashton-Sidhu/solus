const MAX_SNAPSHOT_BYTES = 20_000
const MAX_LOG_ENTRIES = 40

// RPC callers receive the raw tree. The agent needs headroom for compaction before
// the final reply is budgeted, while reference storage must still stay bounded.
export const captureTreeBytes = { rpc: MAX_SNAPSHOT_BYTES, agent: 64 * 1024 }
export type SnapshotDestination = keyof typeof captureTreeBytes

interface SnapshotText {
  url: string
  title: string
  details: string[]
  tree: string
  visibleText: string
  console: string[]
  network: string[]
  timeline: string[]
}

function bytePrefix(text: string, bytes: number): string {
  if (bytes <= 0) return ''
  const buffer = Buffer.alloc(bytes)
  const written = buffer.write(text)
  return buffer.toString('utf8', 0, written)
}

function compactRepetitions(parts: string[]): string {
  const result: string[] = []
  for (let i = 0; i < parts.length;) {
    const start = i++
    while (i < parts.length && parts[i] === parts[start]) i++
    const count = i - start
    if (count >= 3) result.push(`${parts[start]} (×${count})`)
    else result.push(...parts.slice(start, i))
  }
  return result.join(' · ')
}

function textPrefix(text: string, bytes: number): string {
  if (Buffer.byteLength(text) <= bytes) return text
  if (bytes < 4) return ''
  const prefix = bytePrefix(text, bytes - 3)
  const tail = prefix.slice(-512)
  const boundary = tail.search(/(?:[.!?](?=\s|$)|[。！？])[^.!?。！？]*$/u)
  const end = boundary >= 0 ? boundary + 1 : tail.search(/\s\S*$/)
  return (end > 0 ? prefix.slice(0, prefix.length - tail.length + end) : prefix).trimEnd() + '…'
}

function wholeLines(tree: string, bytes: number): string {
  const prefix = bytePrefix(tree, bytes + 1)
  return prefix.slice(0, Math.max(0, prefix.lastIndexOf('\n')))
}

// Keep related paragraphs together so a long article cannot crowd out its next action.
const PROSE = /^ *- (?:paragraph|text|generic)(?: \[ref=[\w-]+\])?(?: \[box=-?\d+,-?\d+,\d+,\d+\])?: /
const LANDMARK = /^( *)- (?:navigation|complementary|banner)\b/

function* sections(lines: string[]) {
  for (let i = 0; i < lines.length;) {
    const start = i++
    const first = lines[start]
    const landmark = LANDMARK.exec(first)
    if (landmark) {
      while (lines[i]?.startsWith(landmark[1] + '  ')) i++
    } else if (PROSE.test(first)) {
      while (i < lines.length && PROSE.test(lines[i])) i++
    } else continue
    yield { start, end: i, landmark: !!landmark }
  }
}

function shortenSection(block: string, bytes: number, landmark: boolean): string {
  const marker = landmark ? '\n  # Omitted: remaining landmark entries.' : '\n# Omitted: remaining text.'
  const prefix = wholeLines(block, bytes - marker.length)
  if (prefix) return prefix + marker
  // Never cut through a reference, state, action label or box.
  const key = PROSE.exec(block)?.[0]
  if (!key) return ''
  const first = block.indexOf('\n')
  const payload = block.slice(key.length, first < 0 ? undefined : first)
  const text = textPrefix(payload, bytes - key.length)
  return text ? key + text : ''
}

export function fitSnapshotTree(tree: string, bytes: number): string {
  if (bytes <= 0) return ''
  let remaining = Buffer.byteLength(tree)
  if (remaining <= bytes) return tree
  const lines = tree.split('\n')
  const kept: string[] = []
  let cursor = 0
  let room = bytes
  for (const { start, end, landmark } of sections(lines)) {
    const before = lines.slice(cursor, start).join('\n')
    const fixed = before ? Buffer.byteLength(before) + 1 : 0
    if (fixed >= room) break
    const block = lines.slice(start, end).join('\n')
    const size = Buffer.byteLength(block)
    const tail = remaining - fixed - size
    // When both sides overflow, share the space. Otherwise let either use the spare room.
    const available = room - fixed
    const limit = Math.max(Math.floor(available / 2), available - tail)
    const part = size <= limit ? block : shortenSection(block, limit, landmark)
    if (!part) break
    if (before) kept.push(before)
    kept.push(part)
    room = available - Buffer.byteLength(part)
    cursor = end
    if (tail <= room) return kept.concat(lines.slice(cursor)).join('\n')
    remaining = tail - 1
    room--
  }
  const notice = '# Omitted: remaining accessibility tree lines.'
  if (bytes < notice.length) return ''
  const rest = kept.length ? kept.concat(lines.slice(cursor, cursor + bytes)).join('\n') : tree
  const prefix = wholeLines(rest, bytes - notice.length - 1)
  return [prefix, notice].filter(Boolean).join('\n')
}

function missingText(viewport: string, tree: string) {
  const shown = new Set<string>()
  for (const line of tree.split('\n')) {
    const name = /^ *- '?[\w-]+ "([^"]+)"/.exec(line)?.[1]
    if (name) shown.add(name)
    const key = PROSE.exec(line)?.[0]
    if (key) shown.add(line.slice(key.length))
  }
  // A viewport can show just a fragment of a long paragraph. Short labels must
  // match exactly so that e.g. “Pay” cannot disappear because “Payment” is present.
  return compactRepetitions(viewport.split(' · ').filter(part =>
    !shown.has(part) && !(part.length >= 80 && tree.includes(part)),
  ))
}

function pageContent(tree: string, viewport: string, bytes: number): string {
  const label = 'visible text: '
  const room = bytes - label.length - 2
  const reserve = Math.min(Math.floor(room / 2), Buffer.byteLength(viewport))
  // Deduplicate only against content that survives with space reserved for the viewport.
  const minimum = fitSnapshotTree(tree, room - reserve)
  const extra = missingText(viewport, minimum)
  if (!extra) return fitSnapshotTree(tree, bytes)
  const needed = Math.min(reserve, Buffer.byteLength(extra))
  const kept = needed === reserve ? minimum : fitSnapshotTree(tree, room - needed)
  const visible = textPrefix(extra, room - Buffer.byteLength(kept))
  return [visible && label + visible, kept].filter(Boolean).join('\n\n')
}

export function budgetSnapshotText(snapshot: SnapshotText): string {
  const omitted = new Set<string>()
  function limit(text: string, chars: number, label: string): string {
    if (text.length <= chars) return text
    omitted.add(label)
    return text.slice(0, chars - 1).replace(/[\uD800-\uDBFF]$/, '') + '…'
  }

  const header = [
    `${limit(snapshot.url, 2048, 'URL suffix')} — ${limit(snapshot.title, 2048, 'title suffix')}`,
    ...snapshot.details,
  ].join('\n')
  function log(label: string, entries: string[]) {
    const kept = entries.slice(-MAX_LOG_ENTRIES).map(entry => limit(entry, 500, `${label} entry text`))
    return { label, kept, count: entries.length }
  }
  const consoleLog = log('console', snapshot.console)
  const network = log('network', snapshot.network)
  const timeline = log('action timeline', snapshot.timeline)

  const logs = [consoleLog, network, timeline]
  function render(body: string, includeLogs = true): string {
    const sections = [header, body]
    const notices = [...omitted]
    for (const { label, kept, count } of logs) {
      if (includeLogs && kept.length) sections.push(`${label}:\n${kept.join('\n')}`)
      const dropped = includeLogs ? count - kept.length : count
      if (dropped) notices.push(`${dropped} older ${label} entries`)
    }
    if (notices.length) sections.push(`Omitted: ${notices.join(', ')}.`)
    return sections.filter(Boolean).join('\n\n')
  }

  const bytes = MAX_SNAPSHOT_BYTES - Buffer.byteLength(render('', false)) - 2
  const body = pageContent(snapshot.tree, snapshot.visibleText, bytes)
  let text = render(body)
  for (const group of [timeline, network, consoleLog]) {
    while (group.kept.length && Buffer.byteLength(text) > MAX_SNAPSHOT_BYTES) {
      group.kept = group.kept.slice(Math.ceil(group.kept.length / 2))
      text = render(body)
    }
  }
  if (Buffer.byteLength(text) <= MAX_SNAPSHOT_BYTES) return text.toWellFormed()
  const notice = '\n\nOmitted: remaining snapshot details, tree, visible text and diagnostics.'
  return bytePrefix(header, MAX_SNAPSHOT_BYTES - Buffer.byteLength(notice)) + notice
}
