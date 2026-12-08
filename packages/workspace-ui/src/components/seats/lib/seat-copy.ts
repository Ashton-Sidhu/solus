import { formatSignInEnd, seatLoginEndsSoon, type SeatProvider, type SeatStatus } from '@solus/contracts/seats'
import { AGENT_LABELS } from '@solus/contracts/types'


export function seatLabel(provider: SeatProvider): string {
  return AGENT_LABELS[provider]
}

export function seatDescription(status: SeatStatus | undefined, error: string | undefined, now = Date.now()): string {
  if (error && (!status || status.state === 'none')) return error
  if (!status || status.state === 'none') {
    return status?.hostLogin
      ? 'Not signed in yet. Sign in so Solus can work on this computer.'
      : 'Not connected yet. Connect your own account so Solus can work for you here.'
  }
  switch (status.state) {
    case 'connecting':
      return 'Finish signing in below.'
    case 'connected':
      if (status.providedByOrganization) return 'Your organization provides this agent on this machine. You do not need to sign in.'
      if (status.method === 'token') return 'Connected with a pasted token. The usage meter cannot read this seat.'
      if (status.loginEndsAt !== undefined && seatLoginEndsSoon(status, now)) return `Your sign-in ends ${formatSignInEnd(status.loginEndsAt)}. Sign in again to keep your turns and automations running.`
      if (status.loginEndsAt !== undefined) return `Connected until ${formatSignInEnd(status.loginEndsAt)}. Your turns here run on your own login.`
      return status.hostLogin
        ? "Signed in on this host. Your turns, automations, and guests you invite run on this login."
        : 'Connected. Your turns here run on your own login.'
    case 'expired':
      return `${status.error ?? 'The provider refused this login.'} Reconnect to continue.`
  }
}

export function seatTokenHint(provider: SeatProvider): string {
  return TOKEN_HINTS[provider]
}

const TOKEN_HINTS = {
  'claude-code': 'Run `claude setup-token` on your own machine and paste the token. It runs turns but cannot show usage.',
  codex: 'Paste the contents of your ~/.codex/auth.json from a machine where you are signed in.',
  antigravity: 'Paste a Gemini API key from Google AI Studio. Your turns here run on that key.',
} as const satisfies Record<SeatProvider, string>

export const SEAT_TOKEN_PLACEHOLDERS = {
  'claude-code': 'sk-ant-oat0…',
  codex: '{ "tokens": … }',
  antigravity: 'AIza…',
} as const satisfies Record<SeatProvider, string>

export function seatAction(status: SeatStatus | undefined): 'connect' | 'reconnect' | 'disconnect' | 'switch' | 'cancel' {
  switch (status?.state) {
    case 'connected':
      return status.hostLogin && status.method === 'login' ? 'switch' : 'disconnect'
    case 'connecting':
      return 'cancel'
    case 'expired':
      return 'reconnect'
    default:
      return 'connect'
  }
}

const SEAT_ACCOUNTS = {
  'claude-code': 'Claude',
  codex: 'ChatGPT',
  antigravity: 'Google',
} as const satisfies Record<SeatProvider, string>

const NAMED_MODELS = 4

export function seatAccount(provider: SeatProvider): string {
  return SEAT_ACCOUNTS[provider]
}

export interface ConnectPanelCopy {
  title: string
  detail: string
  signIn: string
}

export function connectPanelCopy(provider: SeatProvider, agentLabel: string, modelLabels: readonly string[]): ConnectPanelCopy {
  const label = agentLabel
  const account = SEAT_ACCOUNTS[provider]
  const families = modelLabels.map((model) => model.split(' ')[0] ?? model)
  const names = new Set(families).size === families.length ? families : [...modelLabels]
  const shown = names.slice(0, NAMED_MODELS)
  const rest = names.length - shown.length
  const what = shown.length === 0
    ? label
    : rest > 0
      ? `${shown.join(', ')} and ${rest} more`
      : shown.length === 1 ? shown[0] : `${shown.slice(0, -1).join(', ')} and ${shown.at(-1)}`
  return {
    title: `Connect ${label}`,
    detail: `Sign in with your ${account} account to use ${what}. Your draft stays as it is.`,
    signIn: `Sign in with ${account}`,
  }
}
