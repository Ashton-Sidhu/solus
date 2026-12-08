import type { SeatConnectStartResult, SeatProvider } from '@solus/contracts/seats'


export type SignInCodeFlow = 'paste' | 'enter' | 'paste-address' | 'browser'
export type SignInPhase = 'start' | 'code' | 'checking'

export interface SignInStep {
  title: string
  hint?: string
  state: 'done' | 'current' | 'next'
}

const CODE_FLOWS = {
  'claude-code': 'paste',
  codex: 'enter',
  antigravity: 'paste',
} as const satisfies Record<SeatProvider, SignInCodeFlow>

export function signInCodeFlow(provider: SeatProvider, browserOnHost = false): SignInCodeFlow {
  return provider !== 'antigravity' && browserOnHost ? 'browser' : CODE_FLOWS[provider]
}

export function signInCodeFlowOf(verification: SeatConnectStartResult): SignInCodeFlow {
  if (verification.finishesInBrowser) return 'browser'
  if (!verification.requiresCodeInput) return 'enter'
  return verification.input === 'redirect-url' ? 'paste-address' : 'paste'
}

export function signInLead(label: string, flow: SignInCodeFlow): string {
  switch (flow) {
    case 'paste': return `This takes about a minute. You'll sign in on ${label}'s website, then paste a short code here.`
    case 'paste-address': return `This takes about a minute. You'll sign in with Google, then paste the address of the page you end on here.`
    case 'enter': return `This takes about a minute. You'll sign in on ${label}'s website and enter a short code there.`
    case 'browser': return `This takes about a minute. You'll sign in on ${label}'s website, and Solus finishes on its own.`
  }
}

const PASTE_ADDRESS_STEP = { title: 'Paste the address of the page you end on', hint: "The page can say it can't be reached. Copy its whole address from the address bar." }

export function signInSteps(label: string, flow: SignInCodeFlow, phase: SignInPhase): [SignInStep, SignInStep] {
  if (phase === 'start') {
    return [
      { title: `Open ${label} and sign in`, hint: "We'll open it in your browser.", state: 'current' },
      flow === 'browser'
        ? { title: 'Approve the sign-in in your browser', hint: 'Solus finishes on its own.', state: 'next' }
        : flow === 'paste'
        ? { title: `Paste the code ${label} shows you`, hint: "It's a short line of letters and numbers.", state: 'next' }
        : flow === 'paste-address'
          ? { ...PASTE_ADDRESS_STEP, state: 'next' }
          : { title: `Enter a short code on ${label}'s page`, hint: "We'll show you the code here.", state: 'next' },
    ]
  }
  const opened: SignInStep = { title: `Open ${label} and sign in`, state: 'done' }
  if (flow === 'browser') {
    return [opened, { title: 'Approve the sign-in in your browser', hint: `Solus finishes on its own once ${label} confirms it.`, state: 'current' }]
  }
  if (flow === 'enter') {
    return [opened, { title: `Enter this code on ${label}'s page`, hint: `Solus finishes on its own once ${label} confirms it.`, state: 'current' }]
  }
  if (phase === 'checking') return [opened, { title: flow === 'paste-address' ? 'Finishing your sign-in…' : 'Checking your code…', hint: 'This usually takes a few seconds.', state: 'current' }]
  return flow === 'paste-address'
    ? [opened, { ...PASTE_ADDRESS_STEP, state: 'current' }]
    : [opened, { title: `Paste the code ${label} shows you`, hint: 'Copy it from the page, then paste it below.', state: 'current' }]
}
