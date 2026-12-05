import { hostPathBaseName, isAbsoluteHostPath } from './host-path'


function projectFolderDestination(path: string): string {
  return encodeURIComponent(path)
    .replace(/[!'()*]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`)
    .replace(/%2F/g, (slash, offset: number) => offset === 0 ? slash : '/')
}

export function projectFolderMarkdown(path: string): string {
  const label = (hostPathBaseName(path) || path).replace(/[\\[\]*_&]/g, '\\$&')
  return `[${label}](${projectFolderDestination(path)})`
}

export function projectFolderPath(destination: string): string | null {
  if (!/^(?:%2F|%5C%5C|[A-Za-z]%3A)/.test(destination)) return null
  try {
    const path = decodeURIComponent(destination)
    return isAbsoluteHostPath(path) && projectFolderDestination(path) === destination ? path : null
  } catch {
    return null
  }
}
