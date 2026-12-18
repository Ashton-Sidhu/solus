const MAX_SNAPSHOT_BYTES = 20_000
const VISIBLE_TEXT_RESERVE_BYTES = 4_000
const MAX_LOG_ENTRIES = 40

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

function compactRepetitions(text: string): string {
  const parts = text.split(' · ')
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

function wholeLines(tree: string, bytes: number): string {
  const prefix = bytePrefix(tree, bytes + 1)
  return prefix.slice(0, Math.max(0, prefix.lastIndexOf('\n')))
}

// A large sidebar can precede the entire article. Trim inside that landmark,
// resuming at its next sibling so children never move to a different parent.
function trimLandmark(tree: string, bytes: number): string {
  const landmarks = /^( *)- (navigation|complementary|banner)\b.*(?:\n\1  .*)+/gm
  for (const match of tree.matchAll(landmarks)) {
    const [section, indent, role] = match
    const rest = tree.slice(match.index + section.length)
    if (!rest || match.index >= bytes) break
    const before = tree.slice(0, match.index)
    const marker = `\n${indent}  # Omitted: remaining ${role} entries.`
    const room = bytes - Buffer.byteLength(before + marker)
    if (room <= 0) break
    const keep = Math.max(Math.floor(room / 2), room - Buffer.byteLength(rest.slice(0, room)))
    if (Buffer.byteLength(section) > keep) {
      return before + wholeLines(section, keep) + marker + rest
    }
  }
  return tree
}

export function boundSnapshotTree(tree: string): string {
  if (tree.length <= MAX_SNAPSHOT_BYTES) return tree
  const compact = trimLandmark(tree, MAX_SNAPSHOT_BYTES)
  if (compact.length <= MAX_SNAPSHOT_BYTES) return compact
  const end = compact.lastIndexOf('\n', MAX_SNAPSHOT_BYTES)
  return compact.slice(0, Math.max(0, end)) + '\n# Omitted: remaining accessibility tree lines.'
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
  let tree = snapshot.tree.slice(0, MAX_SNAPSHOT_BYTES + 1)
  const visibleText = compactRepetitions(limit(snapshot.visibleText, 8000, 'remaining visible text'))
  let visible = visibleText
  function log(label: string, entries: string[]) {
    const kept = entries.slice(-MAX_LOG_ENTRIES).map(entry => limit(entry, 500, `${label} entry text`))
    return { label, kept, count: entries.length }
  }
  const consoleLog = log('console', snapshot.console)
  const network = log('network', snapshot.network)
  const timeline = log('action timeline', snapshot.timeline)

  function render(): string {
    const sections = [header, visible && `visible text: ${visible}`, tree]
    const notices = [...omitted]
    for (const { label, kept, count } of [consoleLog, network, timeline]) {
      if (kept.length) sections.push(`${label}:\n${kept.join('\n')}`)
      if (kept.length < count) notices.push(`${count - kept.length} older ${label} entries`)
    }
    if (notices.length) sections.push(`Omitted: ${notices.join(', ')}.`)
    return sections.filter(Boolean).join('\n\n')
  }

  let text = render()
  for (const group of [timeline, network, consoleLog]) {
    while (group.kept.length && Buffer.byteLength(text) > MAX_SNAPSHOT_BYTES) {
      group.kept = group.kept.slice(Math.ceil(group.kept.length / 2))
      text = render()
    }
  }
  if (Buffer.byteLength(text) <= MAX_SNAPSHOT_BYTES) return text.toWellFormed()

  // The tree starts at the top of the document, even after scrolling far past it.
  visible = bytePrefix(visibleText, VISIBLE_TEXT_RESERVE_BYTES)
  if (visible !== visibleText) omitted.add('remaining visible text')
  if (tree && Buffer.byteLength(render()) > MAX_SNAPSHOT_BYTES) {
    tree = ''
    const room = MAX_SNAPSHOT_BYTES - Buffer.byteLength(render() + '\n\n')
    const compact = trimLandmark(snapshot.tree, room)
    if (Buffer.byteLength(compact) <= room) tree = compact
    else {
      omitted.add('remaining accessibility tree lines')
      tree = wholeLines(compact, MAX_SNAPSHOT_BYTES - Buffer.byteLength(render() + '\n\n'))
    }
  }
  visible = ''
  const available = MAX_SNAPSHOT_BYTES - Buffer.byteLength(render() + '\n\nvisible text: ')
  visible = bytePrefix(visibleText, available)
  if (visible === visibleText && snapshot.visibleText.length <= 8000) omitted.delete('remaining visible text')
  text = render()
  if (Buffer.byteLength(text) <= MAX_SNAPSHOT_BYTES) return text.toWellFormed()
  const notice = '\n\nOmitted: remaining snapshot details, tree, visible text and diagnostics.'
  return bytePrefix(header, MAX_SNAPSHOT_BYTES - Buffer.byteLength(notice)) + notice
}
