
import { z } from 'zod'

export const PROJECT_COLORS = [
  'gray', 'red', 'orange', 'amber', 'yellow', 'lime', 'green', 'emerald', 'teal',
  'cyan', 'sky', 'blue', 'indigo', 'violet', 'purple', 'fuchsia', 'pink', 'rose',
] as const
export const projectColorSchema = z.enum(PROJECT_COLORS)
export type ProjectColor = z.infer<typeof projectColorSchema>

export interface ProjectTileColors {
  background: string
  letter: string
}

export const PROJECT_TILE_COLORS = {
  gray: { background: '#7D7A70', letter: '#FFFFFF' },
  red: { background: '#C0554F', letter: '#FFFFFF' },
  orange: { background: '#C56A3E', letter: '#FFFFFF' },
  amber: { background: '#B27F24', letter: '#FFFFFF' },
  yellow: { background: '#E3C456', letter: '#3B300C' },
  lime: { background: '#AEC25A', letter: '#2C3410' },
  green: { background: '#568F52', letter: '#FFFFFF' },
  emerald: { background: '#368C64', letter: '#FFFFFF' },
  teal: { background: '#3B9186', letter: '#FFFFFF' },
  cyan: { background: '#36879F', letter: '#FFFFFF' },
  sky: { background: '#4389BD', letter: '#FFFFFF' },
  blue: { background: '#4F7BC0', letter: '#FFFFFF' },
  indigo: { background: '#5D69BC', letter: '#FFFFFF' },
  violet: { background: '#7670BC', letter: '#FFFFFF' },
  purple: { background: '#8D66B6', letter: '#FFFFFF' },
  fuchsia: { background: '#A65BAB', letter: '#FFFFFF' },
  pink: { background: '#BF5D8A', letter: '#FFFFFF' },
  rose: { background: '#C05A70', letter: '#FFFFFF' },
} satisfies Record<ProjectColor, ProjectTileColors>

const LETTERS = /^[\p{L}\p{N}]{1,2}$/u

const ONE_EMOJI = /^(?:\p{Regional_Indicator}{2}|\p{Extended_Pictographic}️?\p{Emoji_Modifier}?(?:‍\p{Extended_Pictographic}️?\p{Emoji_Modifier}?)*)$/u

export const projectBadgeIconSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('letters'), text: z.string().regex(LETTERS) }).strict(),
  z.object({ kind: z.literal('emoji'), emoji: z.string().max(32).regex(ONE_EMOJI) }).strict(),
])
export type ProjectBadgeIcon = z.infer<typeof projectBadgeIconSchema>

export const projectBadgeSchema = z.object({
  color: projectColorSchema.optional(),
  icon: projectBadgeIconSchema.optional(),
}).strict()
export type ProjectBadge = z.infer<typeof projectBadgeSchema>

export function parseProjectBadgeIcon(typed: string): ProjectBadgeIcon | null | 'invalid' {
  const text = typed.trim()
  if (!text) return null
  if (LETTERS.test(text)) return { kind: 'letters', text: text.toUpperCase() }
  if (ONE_EMOJI.test(text) && text.length <= 32) return { kind: 'emoji', emoji: text }
  return 'invalid'
}

export function projectBadgeIconText(icon: ProjectBadgeIcon | undefined): string {
  if (!icon) return ''
  return icon.kind === 'letters' ? icon.text : icon.emoji
}

export function projectNameColor(name: string): ProjectColor {
  let hash = 0x811c9dc5
  const seed = name.trim().toLowerCase()
  for (let index = 0; index < seed.length; index++) {
    hash ^= seed.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193)
  }
  return PROJECT_COLORS[(hash >>> 0) % PROJECT_COLORS.length] ?? 'blue'
}

export interface ProjectMark {
  color: ProjectColor
  letters: string
  emoji: string | null
}

export function projectMark(project: { name: string; badge?: ProjectBadge }): ProjectMark {
  const icon = project.badge?.icon
  return {
    color: project.badge?.color ?? projectNameColor(project.name),
    letters: icon?.kind === 'letters' ? icon.text : projectInitials(project.name),
    emoji: icon?.kind === 'emoji' ? icon.emoji : null,
  }
}

export function withProjectBadge(
  badge: ProjectBadge | undefined,
  change: { color?: ProjectColor | null; icon?: ProjectBadgeIcon | null },
): ProjectBadge | undefined {
  const next: ProjectBadge = { ...badge }
  if (change.color !== undefined) {
    if (change.color === null) delete next.color
    else next.color = change.color
  }
  if (change.icon !== undefined) {
    if (change.icon === null) delete next.icon
    else next.icon = change.icon
  }
  return next.color || next.icon ? next : undefined
}

export function projectInitials(name: string): string {
  const [first, second] = name.match(/[\p{L}\p{N}]+/gu) ?? []
  if (!first) return ''
  const initials = second ? first.charAt(0) + second.charAt(0) : first.slice(0, 2)
  return initials.toUpperCase()
}
