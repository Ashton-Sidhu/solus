import { terminalLines } from '@solus/client-core/terminal-text'


export type LoginFailureReason = 'expired' | 'refused' | 'cli'

export interface LoginFailure {
  reason: LoginFailureReason
  message: string
}

export interface LoginScreen {
  verificationUrl: string | null
  userCode: string | null
  asksBrowser: boolean
  waiting: boolean
  remainingSeconds: number | null
  approved: boolean
  asksSite: boolean
  account: string | null
  failure: LoginFailure | null
}

// oxlint-disable-next-line no-control-regex
const CURSOR_POSITION = /\u001b\[\d*(?:;\d*)?[Hf]/g

export function screenText(raw: string): string {
  const moved = raw.replace(CURSOR_POSITION, '\n').replace(/\r\n?/g, '\n')
  return terminalLines(moved).map((line) => line.spans.map((span) => span.text).join('')).join('\n')
}

function lettersOf(text: string): string {
  return text.replace(/[^A-Za-z?]/g, '')
}

function atlassianLink(candidate: string): string | null {
  if (!URL.canParse(candidate)) return null
  const url = new URL(candidate)
  const atAtlassian = url.hostname === 'atlassian.com' || url.hostname.endsWith('.atlassian.com')
  return url.protocol === 'https:' && atAtlassian ? url.href : null
}

function failureOf(text: string): LoginFailure | null {
  const message = /Authentication failed: ([^\n]+)/.exec(text)?.[1]?.trim()
  if (!message) return null
  if (/denied/i.test(message)) return { reason: 'refused', message }
  if (/expired|timed? ?out/i.test(message)) return { reason: 'expired', message }
  return { reason: 'cli', message }
}

function lastCountdown(text: string): number | null {
  let seconds: number | null = null
  for (const match of text.matchAll(/\((\d+)s remaining\)/g)) seconds = Number(match[1])
  return seconds
}

export function readLoginScreen(raw: string): LoginScreen {
  const text = screenText(raw)
  const letters = lettersOf(text)
  const link = /Visit:\s+(https:\/\/\S+)/.exec(text)?.[1]
  return {
    verificationUrl: link ? atlassianLink(link) : null,
    userCode: /Code:\s+([A-Za-z0-9-]+)/.exec(text)?.[1] ?? null,
    asksBrowser: letters.includes('Openinbrowser?'),
    waiting: letters.includes('Waitingforauthenticationinbrowser'),
    remainingSeconds: lastCountdown(text),
    approved: text.includes('Authentication successful'),
    asksSite: letters.includes('Selectyourdefaultsite'),
    account: /Authenticated as ([^\n(]+?)\s*\(/.exec(text)?.[1] ?? null,
    failure: failureOf(text),
  }
}
