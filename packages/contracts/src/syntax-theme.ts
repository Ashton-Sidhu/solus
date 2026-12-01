import { z } from 'zod'

export type SyntaxAppearance = 'light' | 'dark'
export const MAX_SYNTAX_THEME_BYTES = 1024 * 1024

// Highlights emits token categories without a TextMate scope stack. Use a
// representative scope for each category, with alternatives for common themes.
export const SYNTAX_SCOPES = {
  comment: ['comment'],
  'comment.doc': ['comment.block.documentation'],
  string: ['string.quoted', 'string'],
  'string.escape': ['constant.character.escape'],
  'string.regex': ['string.regexp'],
  'string.special.symbol': ['constant.other.symbol'],
  number: ['constant.numeric'],
  boolean: ['constant.language.boolean', 'constant.language'],
  constant: ['variable.other.constant', 'constant'],
  'constant.builtin': ['support.constant', 'constant.language'],
  keyword: ['keyword', 'storage', 'keyword.control'],
  'keyword.control': ['keyword.control'],
  'keyword.declaration': ['storage.type', 'storage'],
  'keyword.import': ['keyword.control.import'],
  'keyword.operator': ['keyword.operator'],
  operator: ['keyword.operator'],
  function: ['entity.name.function', 'support.function'],
  'function.definition': ['entity.name.function'],
  'function.method': ['entity.name.function.member'],
  constructor: ['entity.name.function.constructor', 'entity.name.type'],
  type: ['entity.name.type', 'entity.name.class', 'support.type'],
  'type.builtin': ['support.type'],
  'type.class': ['entity.name.type.class', 'entity.name.class'],
  variable: ['variable.other.readwrite', 'variable'],
  'variable.parameter': ['variable.parameter'],
  'variable.special': ['variable.language'],
  property: ['variable.other.property', 'support.type.property-name'],
  'property.json_key': ['support.type.property-name.json', 'string.quoted.double'],
  punctuation: ['punctuation'],
  'punctuation.bracket': ['punctuation.section'],
  'punctuation.delimiter': ['punctuation.separator'],
  tag: ['entity.name.tag'],
  'tag.jsx': ['entity.name.tag.jsx'],
  'tag.component.jsx': ['support.class.component.jsx'],
  attribute: ['entity.other.attribute-name'],
  namespace: ['entity.name.namespace'],
  label: ['entity.name.label'],
  selector: ['meta.selector'],
  'selector.class': ['entity.other.attribute-name.class'],
  'selector.id': ['entity.other.attribute-name.id'],
  'selector.pseudo': ['entity.other.attribute-name.pseudo-class'],
  title: ['markup.heading'],
  emphasis: ['markup.italic'],
  'emphasis.strong': ['markup.bold'],
  link_uri: ['markup.underline.link'],
  'text.literal': ['markup.inline.raw'],
  'diff.plus': ['markup.inserted'],
  'diff.minus': ['markup.deleted'],
} as const

export type SyntaxToken = keyof typeof SYNTAX_SCOPES
const syntaxTokens =
  // SAFETY: Every own key is declared in the literal above.
  Object.keys(SYNTAX_SCOPES) as SyntaxToken[]
export const SYNTAX_TOKENS: readonly SyntaxToken[] = syntaxTokens
const hexColor = z.string().regex(/^#[0-9a-f]{6}(?:[0-9a-f]{2})?$/i)
export const syntaxThemeSchema = z.object({
  name: z.string().trim().min(1).max(120),
  foreground: hexColor.optional(),
  colors: z.partialRecord(z.enum(SYNTAX_TOKENS), hexColor),
}).strict()
export type SyntaxTheme = z.output<typeof syntaxThemeSchema>

export function syntaxThemeSetting(appearance: SyntaxAppearance): 'lightSyntaxTheme' | 'darkSyntaxTheme' {
  return appearance === 'dark' ? 'darkSyntaxTheme' : 'lightSyntaxTheme'
}

export function importedTokenColor(theme: SyntaxTheme, token: string): string | undefined {
  // A specific token (such as a method) can fall back to its parent (function).
  for (let name = token; name; name = name.slice(0, Math.max(0, name.lastIndexOf('.')))) {
    if (Object.hasOwn(SYNTAX_SCOPES, name)) {
      // SAFETY: The own-key check proves this name is a supported token.
      const color = theme.colors[name as SyntaxToken]
      if (color) return color
    }
  }
  return undefined
}

const vsCodeThemeSchema = z.object({
  name: z.string().optional().catch(undefined),
  colors: z.object({ 'editor.foreground': z.string().optional().catch(undefined) }).optional(),
  tokenColors: z.array(z.unknown()).max(10_000).optional(),
})
const tokenRuleSchema = z.object({
  scope: z.union([z.string().transform((scope) => [scope]), z.array(z.string())]).optional(),
  settings: z.object({ foreground: z.string() }),
})

function readColor(value: string | undefined): string | undefined {
  const hex = value?.trim().toLowerCase()
  if (!hex) return undefined
  if (/^#[a-f0-9]{3,4}$/.test(hex)) return hex.replace(/[a-f0-9]/g, (digit) => digit + digit)
  return hexColor.safeParse(hex).data
}

function parseTokenColors(items: ReadonlyArray<unknown>) {
  const rules = new Map<string, string>()
  let unscoped: string | undefined
  for (const item of items) {
    const rule = tokenRuleSchema.safeParse(item).data
    const color = readColor(rule?.settings.foreground)
    if (!rule || !color) continue
    if (rule.scope === undefined) unscoped = color
    for (const group of rule.scope ?? []) {
      for (const part of group.split(',')) {
        const scope = part.trim()
        if (/^[\w-]+(?:\.[\w-]+)*$/.test(scope)) rules.set(scope, color)
      }
    }
  }
  const lookupColor = (scope: string): string | undefined =>
    rules.get(scope) ?? (scope.includes('.') ? lookupColor(scope.slice(0, scope.lastIndexOf('.'))) : undefined)

  const colors: SyntaxTheme['colors'] = {}
  for (const token of SYNTAX_TOKENS) {
    for (const scope of SYNTAX_SCOPES[token]) {
      const color = lookupColor(scope)
      if (!color) continue
      colors[token] = color
      break
    }
  }
  return { colors, unscoped }
}

export function parseVSCodeSyntaxTheme(text: string, fileName: string): SyntaxTheme {
  if (text.length > MAX_SYNTAX_THEME_BYTES) throw new Error('The theme file is too large.')
  // Replace comments outside strings, then strip trailing commas outside strings.
  const json = text.replace(/^\uFEFF/, '')
    .replace(/"(?:\\[\s\S]|[^"\\])*"|\/\/[^\r\n]*|\/\*[\s\S]*?\*\//g, (token) => token[0] === '"' ? token : ' ')
    .replace(/"(?:\\[\s\S]|[^"\\])*"|,(?=\s*[}\]])/g, (token) => token === ',' ? '' : token)
  let input: unknown
  try {
    input = JSON.parse(json)
  } catch {
    throw new Error('The theme file is not valid JSON.')
  }
  const parsed = vsCodeThemeSchema.safeParse(input)
  if (!parsed.success) throw new Error('Choose a VS Code color theme with inline token colors.')

  const { colors, unscoped } = parseTokenColors(parsed.data.tokenColors ?? [])
  const foreground = readColor(parsed.data.colors?.['editor.foreground']) ?? unscoped
  if (!foreground && Object.keys(colors).length === 0) {
    throw new Error('The theme file has no supported syntax colors.')
  }
  const name = (parsed.data.name?.trim() || fileName.replace(/\.jsonc?$/i, '').trim() || 'VS Code theme').slice(0, 120)
  return foreground ? { name, colors, foreground } : { name, colors }
}
