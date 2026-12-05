import type { CodeIntelExternalDocumentation, MdnArticlePath } from '@solus/contracts/code-intel'
import { symbolOwnerName } from './symbol-name'

const MDN_URL_PATTERN = /https:\/\/developer\.mozilla\.org\/(?:[a-z]{2}(?:-[A-Z]{2})?\/)?docs\/[^\s)]+/
const TYPESCRIPT_STANDARD_LIBRARY_PREFIX = 'scip-typescript npm typescript '
const LOCALE_SEGMENT = /^[a-z]{2}(?:-[A-Z]{2})?$/
const DEFAULT_LOCALE = 'en-US'

function mdnUrlIn(documentation: string[]): string | null {
  for (const paragraph of documentation) {
    const match = MDN_URL_PATTERN.exec(paragraph)
    if (match) return match[0]
  }
  return null
}

function isWebOrJavaScriptLibrarySymbol(symbol: string): boolean {
  if (!symbol.startsWith(TYPESCRIPT_STANDARD_LIBRARY_PREFIX)) return false
  return /(?:^|[\/.`])lib\.(?:dom|dom\.iterable|webworker|webworker\.iterable|es\d+|esnext)(?:\.|`|\/)/.test(symbol)
}

export function mdnArticlePathFrom(url: string): MdnArticlePath | null {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return null
  }
  if (parsed.hostname !== 'developer.mozilla.org') return null
  const segments = parsed.pathname.split('/').filter(Boolean)
  const [first, ...rest] = segments
  if (first === undefined) return null
  const withLocale = LOCALE_SEGMENT.test(first) ? segments : [DEFAULT_LOCALE, first, ...rest]
  if (withLocale[1] !== 'docs' || withLocale.length < 3) return null
  return withLocale.join('/')
}

export function mdnDocumentationFor(
  symbol: string,
  displayName: string,
  documentation: string[],
): CodeIntelExternalDocumentation | null {
  const exactUrl = mdnUrlIn(documentation)
  const article = exactUrl ? mdnArticlePathFrom(exactUrl) : null
  if (article) return { provider: 'mdn', kind: 'article', article }
  if (!isWebOrJavaScriptLibrarySymbol(symbol)) return null
  return { provider: 'mdn', kind: 'search', query: mdnSearchQuery(symbol, displayName) }
}

export function mdnSearchQuery(symbol: string, displayName: string): string {
  const owner = symbolOwnerName(symbol)
  return owner ? `${owner} ${displayName}` : displayName
}
