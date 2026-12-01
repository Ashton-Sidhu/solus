import { getResolvedOrResolveTheme, registerCustomTheme, type DiffsThemeNames } from '@pierre/diffs'
import { SYNTAX_SCOPES, SYNTAX_TOKENS, type SyntaxTheme } from '@solus/contracts/syntax-theme'
import { withImportedSyntax } from './highlights-theme'
import { syntaxThemes } from './syntax-themes.svelte'

const themeNames = new WeakMap<SyntaxTheme, DiffsThemeNames>()
let nextThemeId = 0

export function getDiffThemeName(isDark: boolean): DiffsThemeNames {
  const appearance = isDark ? 'dark' : 'light'
  const baseName = isDark ? 'github-dark-default' : 'github-light-default'
  const theme = syntaxThemes[appearance]
  if (!theme) return baseName
  const existing = themeNames.get(theme)
  if (existing) return existing

  const name = `solus-syntax-${appearance}-${++nextThemeId}` as const
  // Pierre resolves these loaders on the main thread and transfers the
  // finished palette to its workers. Shiki is also used by search and on
  // browsers that cannot run the Highlights Wasm module.
  registerCustomTheme(name, async () => {
    const base = await getResolvedOrResolveTheme(baseName, 'highlights')
    if (!base.zed) throw new Error('The built-in Highlights theme is unavailable.')
    return { ...withImportedSyntax(base.zed, theme), name }
  }, 'zed')
  registerCustomTheme(name, async () => {
    const base = await getResolvedOrResolveTheme(baseName, 'shiki-js')
    const settings = [...(base.textmate?.settings ?? [])]
    for (const token of SYNTAX_TOKENS) {
      const foreground = theme.colors[token]
      if (foreground) settings.push({ scope: [...SYNTAX_SCOPES[token]], settings: { foreground } })
    }
    const fg = theme.foreground ?? base.fg
    return { name, type: appearance, settings, fg, bg: base.bg, colors: { ...base.colors, 'editor.foreground': fg } }
  })
  themeNames.set(theme, name)
  return name
}
