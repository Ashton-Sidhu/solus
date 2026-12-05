import { isAbsoluteHostPath } from '@solus/contracts/host-path'

export function fileLinkTooltip(
  path: string,
  line: number | undefined,
  workingDirectory: string | undefined,
): string {
  const lineSuffix = line ? `:${line}` : ''
  if (isAbsoluteHostPath(path) || path.startsWith('~') || !workingDirectory || workingDirectory === '~') {
    return `${path}${lineSuffix}`
  }
  const separator = workingDirectory.includes('\\') && !workingDirectory.includes('/') ? '\\' : '/'
  const base = workingDirectory.replace(/[\\/]+$/, '')
  const relative = path.replace(/^\.\//, '')
  return `${base}${separator}${relative}${lineSuffix}`
}
