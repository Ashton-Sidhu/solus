const PLACEHOLDER_TITLES = new Set([
  '',
  'untitled',
  'untitled document',
  'untitled slides',
])

const MAX_TITLE_LENGTH = 120

export function isPlaceholderWorkTitle(title: string): boolean {
  return PLACEHOLDER_TITLES.has(title.trim().toLowerCase())
}

export function firstHeadingTitle(markdown: string): string | null {
  let insideFence = false
  for (const line of markdown.split('\n')) {
    const trimmed = line.trim()
    if (trimmed.startsWith('```') || trimmed.startsWith('~~~')) {
      insideFence = !insideFence
      continue
    }
    if (insideFence) continue
    const heading = /^#\s+(.*)$/.exec(trimmed)
    if (!heading) continue
    const text = heading[1].replace(/\s+#*$/, '').trim()
    if (text) return text.slice(0, MAX_TITLE_LENGTH)
  }
  return null
}
