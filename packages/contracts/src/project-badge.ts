
export function projectInitials(name: string): string {
  const [first, second] = name.match(/[\p{L}\p{N}]+/gu) ?? []
  if (!first) return ''
  const initials = second ? first.charAt(0) + second.charAt(0) : first.slice(0, 2)
  return initials.toUpperCase()
}

export function projectBadgeHue(projectName: string): number {
  let hash = 0x811c9dc5
  for (let index = 0; index < projectName.length; index++) {
    hash ^= projectName.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193)
  }
  return (hash >>> 0) % 360
}

export interface ProjectBadgeColors {
  background: string
  foreground: string
}

export function projectBadgeColors(projectName: string, appearance: 'light' | 'dark'): ProjectBadgeColors {
  const hue = projectBadgeHue(projectName)
  return appearance === 'dark'
    ? { background: `hsl(${hue} 32% 26%)`, foreground: `hsl(${hue} 70% 82%)` }
    : { background: `hsl(${hue} 70% 92%)`, foreground: `hsl(${hue} 50% 36%)` }
}
