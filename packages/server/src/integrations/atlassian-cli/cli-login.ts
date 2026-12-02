import { createLogger } from '../../logger'
import { readLoginScreen, type LoginFailureReason } from './login-screen'

const log = createLogger('integrations', 'atlassian-cli/cli-login.ts')

/**
 * The OAuth sign-in of the Atlassian CLI, driven by the host
 * (docs/plans/atlassian-cli-server.md §6). `twg login` runs in a
 * pseudo-terminal; this reads what its screen says and presses the two keys
 * the CLI asks for. The person approves the code in a browser that the client
 * opens, so the host never lets the CLI open one.
 */

/** A process in a pseudo-terminal, as the host sees it: screen text out, keys in. */
export interface PtySession {
  /** The exit code when the process ended; null when it did not start or was stopped. */
  readonly ended: Promise<number | null>
  write(keys: string): void
  /** Stops the process this session started. */
  stop(): void
}

export interface LoginCode {
  userCode: string
  verificationUrl: string
  /** When Atlassian stops accepting the code, as an ISO-8601 instant. */
  expiresAt: string
}

export type LoginResult =
  | { kind: 'signed-in'; account: string | null }
  | { kind: 'failed'; reason: LoginFailureReason | 'cancelled'; message: string }

export interface CliLoginDeps {
  /** Starts `twg login` in a pseudo-terminal and gives each piece of its screen to `onOutput`. */
  start(onOutput: (text: string) => void): PtySession
  /** The CLI printed the link and the code. */
  onCode(code: LoginCode): void
  /** Atlassian approved the code; the CLI saves the sign-in. */
  onApproved(): void
  now?: () => number
  /** How long after the code's end the host waits for the CLI to report the expiry itself. */
  expiryGraceMs?: number
}

export interface CliLogin {
  readonly result: Promise<LoginResult>
  /** The person cancelled. */
  cancel(): void
}

/** Atlassian's device code lasts five minutes. The CLI's countdown replaces this when it shows one. */
const CODE_LIFETIME_SECONDS = 300
/** After the code's end the CLI reports the expiry itself; the host waits this long for that before it stops the CLI. */
const EXPIRY_GRACE_MS = 15_000
/** The screen of a complete sign-in is a few kilobytes. More than this is not a sign-in, and the text is not kept. */
const SCREEN_LIMIT_CHARS = 512 * 1024

const MESSAGES = {
  expired: 'The code expired before Atlassian got an approval.',
  refused: 'Atlassian did not approve the sign-in.',
  cancelled: 'The sign-in was cancelled.',
  cli: 'The Atlassian CLI could not complete the sign-in.',
} satisfies Record<LoginFailureReason | 'cancelled', string>

export function startCliLogin(deps: CliLoginDeps): CliLogin {
  const now = deps.now ?? Date.now
  let screen = ''
  let answeredBrowser = false
  let answeredSite = false
  let codeGiven = false
  let approvedGiven = false
  let cancelled = false
  let expired = false
  let expiryTimer: ReturnType<typeof setTimeout> | null = null
  // A key pressed before `start` returned waits for the session.
  let live: PtySession | null = null
  const early: string[] = []
  const press = (keys: string) => {
    if (live) live.write(keys)
    else early.push(keys)
  }

  const session = deps.start((text) => {
    if (screen.length < SCREEN_LIMIT_CHARS) screen += text
    const facts = readLoginScreen(screen)
    if (facts.asksBrowser && !answeredBrowser) {
      answeredBrowser = true
      // Only this key: the prompt's default is yes, so Enter would open a browser on the host.
      press('n')
    }
    if (facts.verificationUrl && facts.userCode && !codeGiven && (facts.waiting || facts.asksBrowser)) {
      codeGiven = true
      const lifetimeSeconds = facts.remainingSeconds ?? CODE_LIFETIME_SECONDS
      deps.onCode({ userCode: facts.userCode, verificationUrl: facts.verificationUrl, expiresAt: new Date(now() + lifetimeSeconds * 1000).toISOString() })
      expiryTimer = setTimeout(() => {
        expired = true
        session.stop()
      }, lifetimeSeconds * 1000 + (deps.expiryGraceMs ?? EXPIRY_GRACE_MS))
    }
    if (facts.approved && !approvedGiven) {
      approvedGiven = true
      if (expiryTimer) clearTimeout(expiryTimer)
      deps.onApproved()
    }
    if (facts.asksSite && !answeredSite) {
      answeredSite = true
      // Accepts the first site so the login completes. The person chooses their site in Solus, after the sign-in.
      press('\r')
    }
  })
  live = session
  for (const keys of early) session.write(keys)

  const result = session.ended.then((exitCode): LoginResult => {
    if (expiryTimer) clearTimeout(expiryTimer)
    const facts = readLoginScreen(screen)
    if (cancelled) return { kind: 'failed', reason: 'cancelled', message: MESSAGES.cancelled }
    if (exitCode === 0 && facts.approved) return { kind: 'signed-in', account: facts.account }
    const reason = expired ? 'expired' : facts.failure?.reason ?? 'cli'
    log.warn('atlassian_cli_login_failed', { reason, exitCode, sawCode: codeGiven, sawApproval: facts.approved })
    return { kind: 'failed', reason, message: MESSAGES[reason] }
  })

  return {
    result,
    cancel() {
      cancelled = true
      session.stop()
    },
  }
}
