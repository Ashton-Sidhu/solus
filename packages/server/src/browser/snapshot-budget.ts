const MAX_SNAPSHOT_BYTES = 20_000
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

export function boundSnapshotTree(tree: string): string {
  if (tree.length <= MAX_SNAPSHOT_BYTES) return tree
  const end = tree.lastIndexOf('\n', MAX_SNAPSHOT_BYTES)
  return tree.slice(0, Math.max(0, end)) + '\n# Omitted: remaining accessibility tree lines.'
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
  const visibleText = limit(snapshot.visibleText, 8000, 'remaining visible text')
  let visible = visibleText
  function log(label: string, entries: string[]) {
    const kept = entries.slice(-MAX_LOG_ENTRIES).map(entry => limit(entry, 500, `${label} entry text`))
    return { label, kept, count: entries.length }
  }
  const consoleLog = log('console', snapshot.console)
  const network = log('network', snapshot.network)
  const timeline = log('action timeline', snapshot.timeline)

  function render(): string {
    const sections = [header, tree, visible && `visible text: ${visible}`]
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

  if (visible) omitted.add('remaining visible text')
  visible = ''
  if (Buffer.byteLength(render()) > MAX_SNAPSHOT_BYTES && tree) {
    omitted.add('remaining accessibility tree lines')
    tree = ''
    const available = MAX_SNAPSHOT_BYTES - Buffer.byteLength(render() + '\n\n')
    const prefix = bytePrefix(snapshot.tree, available + 1)
    tree = prefix.slice(0, Math.max(0, prefix.lastIndexOf('\n')))
  }
  const available = MAX_SNAPSHOT_BYTES - Buffer.byteLength(render() + '\n\nvisible text: ')
  visible = bytePrefix(visibleText, available)
  if (visible === snapshot.visibleText) omitted.delete('remaining visible text')
  text = render()
  if (Buffer.byteLength(text) <= MAX_SNAPSHOT_BYTES) return text.toWellFormed()
  const notice = '\n\nOmitted: remaining snapshot details, tree, visible text and diagnostics.'
  return bytePrefix(header, MAX_SNAPSHOT_BYTES - Buffer.byteLength(notice)) + notice
}
