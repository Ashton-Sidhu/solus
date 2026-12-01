import type { SyntaxAppearance, SyntaxTheme } from '@solus/contracts/syntax-theme'

export const syntaxThemes = $state<{ light: SyntaxTheme | null; dark: SyntaxTheme | null }>({
  light: null,
  dark: null,
})

export function setSyntaxTheme(appearance: SyntaxAppearance, theme: SyntaxTheme | null): void {
  syntaxThemes[appearance] = theme && Object.freeze($state.snapshot(theme))
}

let syntaxStyle: HTMLStyleElement | undefined

export function paintSyntaxTheme(appearance: SyntaxAppearance): void {
  const theme = syntaxThemes[appearance]
  if (!theme) {
    syntaxStyle?.remove()
    syntaxStyle = undefined
    return
  }
  const colors = { ...theme.colors, foreground: theme.foreground }
  const declarations = Object.entries(colors)
    .filter(([, color]) => color !== undefined)
    .map(([token, color]) => `${syntaxColorVariable(token)}:${color}`)
    .join(';')
  if (!syntaxStyle) {
    syntaxStyle = document.createElement('style')
    document.head.append(syntaxStyle)
  }
  syntaxStyle.textContent = `:root{${declarations}}`
}

function syntaxColorVariable(token: string): string {
  return `--solus-imported-syntax-${token.replace(/[._]/g, '-')}`
}
