
const HTML_ARGUMENT = /"html"\s*:\s*"/
const CONTENT_ARGUMENT = /"content"\s*:\s*"/
const PREVIEW_ARGUMENT = /"preview"\s*:\s*true/

const ESCAPES = {
  n: '\n',
  t: '\t',
  r: '\r',
  b: '\b',
  f: '\f',
  '"': '"',
  '\\': '\\',
  '/': '/',
} as const

function unescape(char: string): string {
  return char in ESCAPES ? ESCAPES[char as keyof typeof ESCAPES] : char
}

export function partialArtifactHtml(toolInput: string, field: 'html' | 'content' = 'html'): string | null {
  const start = (field === 'html' ? HTML_ARGUMENT : CONTENT_ARGUMENT).exec(toolInput)
  if (!start) return null

  let html = ''
  for (let i = start.index + start[0].length; i < toolInput.length; i++) {
    const char = toolInput[i]
    if (char === '"') break
    if (char !== '\\') {
      html += char
      continue
    }
    const escaped = toolInput[i + 1]
    if (escaped === undefined) break
    if (escaped === 'u') {
      const hex = toolInput.slice(i + 2, i + 6)
      if (hex.length < 4) break
      html += String.fromCharCode(Number.parseInt(hex, 16))
      i += 5
      continue
    }
    html += unescape(escaped)
    i += 1
  }
  return html
}

export function artifactHasBody(html: string): boolean {
  return /<body[\s>]/i.test(html)
}

export function isPreviewArtifactCall(toolInput: string): boolean {
  return PREVIEW_ARGUMENT.test(toolInput)
}
