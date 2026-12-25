import type { BrowserSnapshot } from '@solus/contracts/browser-types'
import { cutText } from '@solus/contracts/text-cut'
import { browserUrlForLog } from './surface-driver'

const MAX_LINE = 500
const MAX_ENTRY_TEXT = 2000
const CREDENTIAL = /\b(?:authorization|cookie|password|passwd|(?:access[_-]?|refresh[_-]?)?token|api[_-]?key|secret)["']?\s*[:=]|\bbearer\s+/i

function limit(text: string, length: number): string {
  return text.length <= length ? text : `${cutText(text, length - 1)}…`
}

export function diagnosticUrl(url: string): string {
  if (/^[\s"']*d[\t\r\n]*a[\t\r\n]*t[\t\r\n]*a:/i.test(url)) return 'data:…'
  if (/^\/(?![/\\])/.test(url)) return limit(url.split(/[?#]/, 1)[0], MAX_ENTRY_TEXT)
  if (!/^(?:https?|wss?|file|ftp):\/\//i.test(url)) return '(unknown URL)'
  return limit(browserUrlForLog(url), MAX_ENTRY_TEXT)
}

export function diagnosticText(text: string): string {
  const sanitized = text
    .replace(/(?<![a-z\d])d[\t\r\n]*a[\t\r\n]*t[\t\r\n]*a:[\s\S]*/i, 'data:…')
    .replace(/(?:https?|wss?|file|ftp):\/\/[^\s"'<>]+/gi, diagnosticUrl)
    .replace(/\s+/g, ' ')
    .trim()
  const credential = sanitized.search(CREDENTIAL)
  return limit(credential < 0 ? sanitized : sanitized.slice(0, credential) + '[redacted]', MAX_ENTRY_TEXT)
}

function time(at: number): string {
  return new Date(at).toISOString().slice(11)
}

export function snapshotDiagnostics(snapshot: BrowserSnapshot) {
  return {
    console: snapshot.console.map(entry =>
      `${time(entry.at)} ${entry.level} ${diagnosticText(entry.text)}`),
    network: snapshot.network.map(entry => {
      const failure = entry.failure ? ` — ${limit(diagnosticText(entry.failure), 160)}` : ''
      const status = entry.status === 0 && entry.failure ? 'failed' : entry.status
      const prefix = `${time(entry.at)} ${limit(entry.method, 32)} ${status} `
      return prefix + limit(diagnosticUrl(entry.url), MAX_LINE - prefix.length - failure.length) + failure
    }),
  }
}
