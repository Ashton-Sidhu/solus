import type { Theme, ThemedToken } from '@pierre/highlights'

export type CodeHighlighter = (code: string) => string[]

interface Highlights {
  codeToTokens: typeof import('@pierre/highlights').codeToTokens
  isSupportedLanguage: typeof import('@pierre/highlights').isSupportedLanguage
  themes: { light: Theme; dark: Theme }
}

let highlightsPromise: Promise<Highlights> | undefined

function loadHighlights(): Promise<Highlights> {
  highlightsPromise ??= Promise.all([
    import('@pierre/highlights'),
    import('@pierre/highlights/themes/github-light'),
    import('@pierre/highlights/themes/github-dark'),
  ]).then(([module, light, dark]) => ({
    codeToTokens: module.codeToTokens,
    isSupportedLanguage: module.isSupportedLanguage,
    themes: { light: light.default, dark: dark.default },
  })).catch(error => {
    highlightsPromise = undefined
    throw error
  })
  return highlightsPromise
}

const PLAIN_LANGUAGES = new Set(['plain', 'plaintext', 'text', 'txt'])

const MAX_TOKENIZED_LINE_LENGTH = 1000

export async function loadCodeHighlighter(language: string): Promise<CodeHighlighter | null> {
  const { codeToTokens, isSupportedLanguage, themes } = await loadHighlights()
  const lang = language.toLowerCase().trim()
  if (PLAIN_LANGUAGES.has(lang) || !isSupportedLanguage(lang)) return null
  const options = { lang, themes, defaultColor: false, tokenizeMaxLineLength: MAX_TOKENIZED_LINE_LENGTH } as const
  return code => codeToTokens(code, options).tokens.map(lineHtml)
}

function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

const declarationsOf = new WeakMap<NonNullable<ThemedToken['htmlStyle']>, string>()

function lineHtml(tokens: ThemedToken[]): string {
  let html = ''
  for (const token of tokens) {
    const text = escapeHtml(token.content)
    const style = token.htmlStyle
    if (!style) {
      html += text
      continue
    }
    let declarations = declarationsOf.get(style)
    if (declarations === undefined) {
      declarations = Object.entries(style).map(([property, value]) => `${property}:${value}`).join(';')
      declarationsOf.set(style, declarations)
    }
    html += `<span style="${declarations}">${text}</span>`
  }
  return html
}

export function plainCodeLines(code: string): string[] {
  return code.split('\n').map(escapeHtml)
}

const SLICE_MS = 8
const waiting: Array<() => void> = []
let isScheduled = false

export function highlightAfterPaint(task: () => void): () => void {
  waiting.push(task)
  if (!isScheduled) {
    isScheduled = true
    requestAnimationFrame(() => setTimeout(runSlice, 0))
  }
  return () => {
    const index = waiting.indexOf(task)
    if (index !== -1) waiting.splice(index, 1)
  }
}

function runSlice(): void {
  const until = performance.now() + SLICE_MS
  while (waiting.length && performance.now() < until) waiting.shift()!()
  if (waiting.length) setTimeout(runSlice, 0)
  else isScheduled = false
}
