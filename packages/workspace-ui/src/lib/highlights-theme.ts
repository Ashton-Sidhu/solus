import { importedTokenColor, type SyntaxTheme } from '@solus/contracts/syntax-theme'
import type { Theme } from '@pierre/highlights'

export function withImportedSyntax(base: Theme, theme: SyntaxTheme | null): Theme {
  if (!theme) return base
  const syntax = { ...base.style.syntax }
  const foreground = base.style["editor.foreground"] ?? base.style.text ?? base.style.foreground
  for (const token of new Set([...Object.keys(syntax), ...Object.keys(theme.colors)])) {
    const baseStyle = syntax[token]
    // Highlights accepts shorthand color strings as well as style objects.
    // oxlint-disable-next-line anti-slop/no-runtime-typeof -- The base theme is already typed by Highlights.
    const style = typeof baseStyle === 'string' ? { color: baseStyle } : baseStyle
    const baseColor = style?.color
    const color = importedTokenColor(theme, token) ?? (baseColor === foreground ? theme.foreground : undefined)
    if (!color) continue
    syntax[token] = { ...style, color }
  }
  const style = { ...base.style, syntax }
  if (theme.foreground) style['editor.foreground'] = theme.foreground
  return { ...base, style }
}
