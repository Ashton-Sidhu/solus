const count = (value: number, one: string, many: string) => `${value.toLocaleString('en-US')} ${value === 1 ? one : many}`

export function atMenuFooter(fileCount: number, resourceCount: number, projectCount = 0): string {
  const parts: string[] = []
  if (fileCount) parts.push(count(fileCount, 'file', 'files'))
  if (projectCount) parts.push(count(projectCount, 'project', 'projects'))
  if (resourceCount) parts.push(count(resourceCount, 'resource', 'resources'))
  return parts.join(' · ')
}
