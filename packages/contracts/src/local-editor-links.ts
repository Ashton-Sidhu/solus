const LOCAL_EDITOR_FILE_SCHEMES = new Set(['vscode', 'vscode-insiders', 'vscodium', 'cursor'])

export function localEditorFileUrl(href: string): string | null {
  let url: URL
  try {
    url = new URL(href.trim())
  } catch {
    return null
  }
  const scheme = url.protocol.slice(0, -1).toLowerCase()
  if (!LOCAL_EDITOR_FILE_SCHEMES.has(scheme)) return null
  if (url.host !== 'file' || url.username || url.password || url.pathname.length <= 1) return null
  return `${scheme}:${href.trim().slice(url.protocol.length)}`
}

export function remoteEditorFileUrl(href: string): string | null {
  let url: URL
  try { url = new URL(href.trim()) } catch { return null }
  if (url.username || url.password || url.port || url.hash) return null
  const scheme = url.protocol.slice(0, -1).toLowerCase()
  if (scheme === 'zed') {
    return url.host === 'ssh' && !url.search && /^\/(?:(?:[A-Za-z0-9._-]|%2b)+@)?[A-Za-z0-9][A-Za-z0-9._-]*(?::\d{1,5})?\//i.test(url.pathname)
      ? href.trim() : null
  }
  if (scheme !== 'vscode' && scheme !== 'cursor') return null
  return url.host === 'vscode-remote' && (!url.search || url.search === '?windowId=_blank')
    && /^\/ssh-remote\+(?:(?:[A-Za-z0-9._-]|%2b)+%40)?[A-Za-z0-9][A-Za-z0-9._-]*(?:(?:%3a|:)\d{1,5})?\//i.test(url.pathname)
    ? href.trim() : null
}
