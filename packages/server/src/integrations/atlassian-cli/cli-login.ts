import { createLogger } from '../../logger'
import { readLoginScreen, type LoginFailureReason } from './login-screen'

const log = createLogger('integrations', 'atlassian-cli/cli-login.ts')


export interface PtySession {
  readonly ended: Promise<number | null>
  write(keys: string): void
  stop(): void
}

export interface LoginCode {
  userCode: string
  verificationUrl: string
  expiresAt: string
}

export type LoginResult =
  | { kind: 'signed-in'; account: string | null }
  | { kind: 'failed'; reason: LoginFailureReason | 'cancelled'; message: string }

export interface CliLoginDeps {
  start(onOutput: (text: string) => void): PtySession
  onCode(code: LoginCode): void
  onApproved(): void
  now?: () => number
  expiryGraceMs?: number
}

export interface CliLogin {
  readonly result: Promise<LoginResult>
  cancel(): void
}

const CODE_LIFETIME_SECONDS = 300
const EXPIRY_GRACE_MS = 15_000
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
