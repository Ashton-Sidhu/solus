export function formatSubagentDisplayTitle(title: string): string {
  const displayTitle = title.replace(/^Subagent:\s*/i, '')
  const path = /^\/root\/(?:[^/]+\/)*([^/]+)\/?$/u.exec(displayTitle)
  if (path === null) return displayTitle

  const name = path[1]!.replace(/[_\s]+/gu, ' ').trim()
  return name.replace(/(^|\s)\S/gu, (letter) => letter.toUpperCase()) || displayTitle
}

export function subagentCardDetail(detail: string | null | undefined): string | null {
  if (!detail || /^Child task ended with status\b/i.test(detail)) return null
  return (
    detail
      .replace(/!?\[([^\]]+)\]\((?:\\.|[^\\()]|\((?:\\.|[^\\()])*\))*\)/g, '$1')
      .replace(/`/g, '')
      .replace(/^[ \t]*[-*][ \t]+/gm, '')
      .replace(/\s+/g, ' ')
      .trim() || null
  )
}
