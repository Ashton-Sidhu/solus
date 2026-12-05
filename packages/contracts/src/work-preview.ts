import type { WorkType } from './types'

export function workPreview(type: WorkType, content: string): string {
  if (type === 'artifact') return artifactPreview(content)
  return content.slice(0, 200).replace(/[#*_`]/g, '').trim()
}

export function artifactPreview(html: string): string {
  const title = artifactTitle(html)
  return title ? `Interactive artifact — ${title}` : 'Interactive artifact'
}

export const UNTITLED_ARTIFACT = 'Untitled artifact'

export function resolveArtifactTitle(title: string | undefined, html: string): string {
  return title?.trim() || artifactTitle(html) || UNTITLED_ARTIFACT
}

export function artifactTitle(html: string): string {
  const match = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)
  if (!match) return ''
  return match[1]
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120)
}
