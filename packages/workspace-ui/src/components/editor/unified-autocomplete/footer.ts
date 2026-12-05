const count = (value: number, one: string, many: string) => `${value.toLocaleString('en-US')} ${value === 1 ? one : many}`

export function atMenuFooter(fileTotal: number | null, resourceCount: number, projectCount = 0): string {
  const parts: string[] = []
  if (fileTotal) parts.push(count(fileTotal, 'file', 'files'))
  if (projectCount) parts.push(count(projectCount, 'project', 'projects'))
  if (resourceCount) parts.push(count(resourceCount, 'resource', 'resources'))
  return parts.join(' · ')
}
