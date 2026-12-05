
import { z } from 'zod'
import { projectInitials } from './project-badge'

export const CODEBASE_COLORS = [
  'gray', 'red', 'orange', 'amber', 'yellow', 'lime', 'green', 'emerald', 'teal',
  'cyan', 'sky', 'blue', 'indigo', 'violet', 'purple', 'fuchsia', 'pink', 'rose',
] as const
export const codebaseColorSchema = z.enum(CODEBASE_COLORS)
export type CodebaseColor = z.infer<typeof codebaseColorSchema>

const LETTERS = /^[\p{L}\p{N}]{1,2}$/u

const ONE_EMOJI = /^(?:\p{Regional_Indicator}{2}|\p{Extended_Pictographic}️?\p{Emoji_Modifier}?(?:‍\p{Extended_Pictographic}️?\p{Emoji_Modifier}?)*)$/u

export const codebaseIconSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('letters'), text: z.string().regex(LETTERS) }).strict(),
  z.object({ kind: z.literal('emoji'), emoji: z.string().max(32).regex(ONE_EMOJI) }).strict(),
])
export type CodebaseIcon = z.infer<typeof codebaseIconSchema>

export const codebaseBadgeSchema = z.object({
  color: codebaseColorSchema.optional(),
  icon: codebaseIconSchema.optional(),
}).strict()
export type CodebaseBadge = z.infer<typeof codebaseBadgeSchema>

export function parseCodebaseIcon(typed: string): CodebaseIcon | null | 'invalid' {
  const text = typed.trim()
  if (!text) return null
  if (LETTERS.test(text)) return { kind: 'letters', text: text.toUpperCase() }
  if (ONE_EMOJI.test(text) && text.length <= 32) return { kind: 'emoji', emoji: text }
  return 'invalid'
}

export function codebaseIconText(icon: CodebaseIcon | undefined): string {
  if (!icon) return ''
  return icon.kind === 'letters' ? icon.text : icon.emoji
}

export function codebaseNameColor(name: string): CodebaseColor {
  let hash = 0x811c9dc5
  const seed = name.trim().toLowerCase()
  for (let index = 0; index < seed.length; index++) {
    hash ^= seed.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193)
  }
  return CODEBASE_COLORS[(hash >>> 0) % CODEBASE_COLORS.length] ?? 'blue'
}

export interface CodebaseMark {
  color: CodebaseColor
  letters: string
  emoji: string | null
}

export function codebaseMark(codebase: { name: string; badge?: CodebaseBadge }): CodebaseMark {
  const icon = codebase.badge?.icon
  return {
    color: codebase.badge?.color ?? codebaseNameColor(codebase.name),
    letters: icon?.kind === 'letters' ? icon.text : projectInitials(codebase.name),
    emoji: icon?.kind === 'emoji' ? icon.emoji : null,
  }
}

export function withCodebaseBadge(
  badge: CodebaseBadge | undefined,
  change: { color?: CodebaseColor | null; icon?: CodebaseIcon | null },
): CodebaseBadge | undefined {
  const next: CodebaseBadge = { ...badge }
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
