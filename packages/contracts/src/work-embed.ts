export type WorkEmbedType = 'artifact'

function toEmbedType(value: string | null): WorkEmbedType | null {
  return value === 'artifact' ? value : null
}

export interface WorkEmbedReference {
  workId: string
  title: string
  type: WorkEmbedType
}

const EMBED_LINE_RE = /^[ \t]*\[((?:\\.|[^\]\\\n])*)\]\((work:\/\/embed\?[^)\s]+)\)[ \t]*$/
const BARE_EMBED_LINE_RE = /^[ \t]*<?(work:\/\/embed\?[^>\s]+)>?[ \t]*$/

function escapeLabel(label: string): string {
  return label.replaceAll('\\', '\\\\').replaceAll('[', '\\[').replaceAll(']', '\\]')
}

function unescapeLabel(label: string): string {
  return label.replaceAll('\\[', '[').replaceAll('\\]', ']').replaceAll('\\\\', '\\')
}

export function serializeWorkEmbed(reference: WorkEmbedReference): string {
  const params = new URLSearchParams({ workId: reference.workId, type: reference.type })
  return `[${escapeLabel(reference.title)}](work://embed?${params})`
}

export function workEmbedTarget(href: string): { workId: string; type: WorkEmbedType } | null {
  try {
    const url = new URL(href)
    if (url.protocol !== 'work:' || url.hostname !== 'embed') return null
    const type = toEmbedType(url.searchParams.get('type'))
    if (!type) return null
    const workId = (url.searchParams.get('workId') ?? url.searchParams.get('id'))?.trim()
    return workId ? { workId, type } : null
  } catch {
    return null
  }
}

export function parseWorkEmbed(line: string): WorkEmbedReference | null {
  const match = EMBED_LINE_RE.exec(line)
  if (match) {
    const target = workEmbedTarget(match[2]!)
    return target ? { ...target, title: unescapeLabel(match[1]!) } : null
  }
  const bare = BARE_EMBED_LINE_RE.exec(line)
  if (!bare) return null
  const target = workEmbedTarget(bare[1]!)
  return target ? { ...target, title: '' } : null
}

export function findWorkEmbeds(markdown: string, type?: WorkEmbedType): WorkEmbedReference[] {
  const embeds: WorkEmbedReference[] = []
  for (const line of markdown.split(/\r?\n/)) {
    const embed = parseWorkEmbed(line)
    if (embed && (type === undefined || embed.type === type)) embeds.push(embed)
  }
  return embeds
}
