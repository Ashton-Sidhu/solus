import { terminalLines } from '@solus/client-core/terminal-text'

/**
 * What the screen of `twg login` says (docs/plans/atlassian-cli-server.md §6
 * and §14). The CLI has no machine-readable sign-in, so the host reads the
 * text its pseudo-terminal shows. The CLI draws that screen again and again:
 * the text has control sequences, cursor moves in place of line breaks, and,
 * on a plain terminal, prompts drawn one character at a time. This module
 * turns all of that into facts and nothing else; `cli-login.ts` acts on them.
 */

export type LoginFailureReason = 'expired' | 'refused' | 'cli'

export interface LoginFailure {
  reason: LoginFailureReason
  /** The CLI's own words. */
  message: string
}

/** The facts of the screen so far. Each is true once the screen has shown it; none goes back to false. */
export interface LoginScreen {
  /** The link of the device sign-in, with the code in it. Null until the CLI prints one at Atlassian. */
  verificationUrl: string | null
  userCode: string | null
  /** The CLI asked "Open in browser?". Its default answer is yes. */
  asksBrowser: boolean
  /** The CLI waits for the approval at Atlassian. */
  waiting: boolean
  /** The newest countdown of that wait. Null until the CLI shows one. */
  remainingSeconds: number | null
  /** Atlassian approved the code. */
  approved: boolean
  /** The account has more than one site and the CLI shows its list. */
  asksSite: boolean
  /** The person's name at Atlassian, once the CLI knows it. */
  account: string | null
  failure: LoginFailure | null
}

// A cursor position stands in for a line break when a screen is drawn again. The escape byte is what this finds.
// oxlint-disable-next-line no-control-regex
const CURSOR_POSITION = /\u001b\[\d*(?:;\d*)?[Hf]/g

/** The screen's text with no control sequences, and a line break at each place the terminal moved the cursor. */
export function screenText(raw: string): string {
  const moved = raw.replace(CURSOR_POSITION, '\n').replace(/\r\n?/g, '\n')
  return terminalLines(moved).map((line) => line.spans.map((span) => span.text).join('')).join('\n')
}

/** The letters of the screen alone, so a prompt reads the same when it was drawn one character at a time. */
function lettersOf(text: string): string {
  return text.replace(/[^A-Za-z?]/g, '')
}

/** The device sign-in is at Atlassian. A link to another place is not one the host gives a browser. */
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

/** Reads everything the pseudo-terminal wrote so far. */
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
