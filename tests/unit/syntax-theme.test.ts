import { describe, expect, test } from 'bun:test'
import { getSharedHighlighter } from '@pierre/diffs'
import { personalSettingsDocumentSchema, personalSettingsWithDefaults } from '@solus/contracts/settings'
import { importedTokenColor, parseVSCodeSyntaxTheme } from '@solus/contracts/syntax-theme'
import { loadCodeHighlighter } from '@solus/workspace-ui/lib/code-highlight'

const sample = `{
  // A color for plain code text
  "name": "Theme // /* example */",
  "colors": { "editor.foreground": "#e5f", },
  "tokenColors": [
    { "scope": "keyword.control, string", "settings": { "foreground": "#e05cec" } },
    { "scope": ["string.quoted", "comment"], "settings": { "foreground": "#63bd77" } },
    { "scope": "keyword.control", "settings": { "foreground": "#FF30C0" } },
    { "scope": "source.ts string", "settings": { "foreground": "#ffffff" } },
  ],
}`

describe('VS Code syntax theme import', () => {
  test('reads JSONC, prefers specific scopes and uses the last rule at the same depth', () => {
    const theme = parseVSCodeSyntaxTheme(sample, 'theme.jsonc')
    expect(theme.name).toBe('Theme // /* example */')
    expect(theme.foreground).toBe('#ee55ff')
    expect(theme.colors['keyword.control']).toBe('#ff30c0')
    expect(theme.colors.string).toBe('#63bd77')
    expect(theme.colors.comment).toBe('#63bd77')
    expect(importedTokenColor(theme, 'comment.doc.example')).toBe('#63bd77')
  })

  test('rejects external rules and unsafe color values', () => {
    expect(() => parseVSCodeSyntaxTheme('{"tokenColors": "./theme.tmTheme"}', 'theme.json')).toThrow('inline token colors')
    expect(() => parseVSCodeSyntaxTheme('{"tokenColors":[{"scope":"string","settings":{"foreground":"red;display:none"}}]}', 'theme.json')).toThrow('no supported syntax colors')
    expect(() => parseVSCodeSyntaxTheme(JSON.stringify({ tokenColors: [{ scope: '-comment', settings: { foreground: '#fff' } }] }), 'theme.json')).toThrow('no supported syntax colors')
  })

  test('stores light and dark independently and clears a slot without clearing the other', () => {
    const light = parseVSCodeSyntaxTheme(sample, 'theme.jsonc')
    const dark = parseVSCodeSyntaxTheme('{"tokenColors":[{"settings":{"foreground":"#123456"}}]}', 'Dark.json')
    const saved = personalSettingsDocumentSchema.parse(JSON.parse(JSON.stringify({
      lightSyntaxTheme: light,
      darkSyntaxTheme: dark,
    })))
    expect(saved).toEqual({ lightSyntaxTheme: light, darkSyntaxTheme: dark })
    expect(personalSettingsWithDefaults({}).darkSyntaxTheme).toBeNull()
    expect(personalSettingsWithDefaults({ ...saved, lightSyntaxTheme: null }).darkSyntaxTheme).toEqual(dark)
    expect(personalSettingsDocumentSchema.safeParse({ lightSyntaxTheme: { ...light, foreground: 'url(file:///x)' } }).success).toBe(false)
  })

  test('colors conversation code in only the imported appearance', async () => {
    const theme = parseVSCodeSyntaxTheme(sample, 'theme.jsonc')
    const code = 'if (x) "hello" // comment'
    const defaults = (await loadCodeHighlighter('typescript'))!(code)[0]!
    const colored = (await loadCodeHighlighter('typescript', null, theme))!(code)[0]!
    expect(colored).toContain('--hls-dark:#ff30c0')
    expect(colored).toContain('--hls-dark:#63bd77')
    expect(colored).toContain('--hls-dark:#ee55ff')
    const lightColors = /--hls-light:#[0-9a-f]+/gi
    expect(new Set(colored.match(lightColors))).toEqual(new Set(defaults.match(lightColors)))
  })

  test('uses the imported palette in both Pierre highlighter backends', async () => {
    // Bun imports the Svelte modules as source. The app uses Svelte 5 state.
    const originalState = Object.getOwnPropertyDescriptor(globalThis, '$state')
    Object.defineProperty(globalThis, '$state', {
      configurable: true,
      value: Object.assign(<T>(value: T) => value, { snapshot: structuredClone }),
    })
    try {
      const { getDiffThemeName } = await import('@solus/workspace-ui/lib/diff-syntax-theme.svelte')
      const { setSyntaxTheme } = await import('@solus/workspace-ui/lib/syntax-themes.svelte')
      setSyntaxTheme('dark', parseVSCodeSyntaxTheme(sample, 'theme.jsonc'))
      const theme = getDiffThemeName(true)
      expect(getDiffThemeName(false)).toBe('github-light-default')
      for (const preferredHighlighter of ['highlights', 'shiki-js'] as const) {
        const highlighter = await getSharedHighlighter({ themes: [theme], langs: ['typescript'], preferredHighlighter })
        const { tokens } = highlighter.codeToTokens('if (x) "hello" // comment', { lang: 'typescript', theme })
        expect(tokens[0]?.find((token) => token.content.trim() === 'if')?.color?.toLowerCase()).toBe('#ff30c0')
        expect(tokens[0]?.find((token) => token.content.includes('hello'))?.color?.toLowerCase()).toBe('#63bd77')
      }
      setSyntaxTheme('dark', null)
      expect(getDiffThemeName(true)).toBe('github-dark-default')
    } finally {
      if (originalState) Object.defineProperty(globalThis, '$state', originalState)
      else Reflect.deleteProperty(globalThis, '$state')
    }
  })
})
