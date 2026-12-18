import type { HostReadiness, SetupAgent } from '@solus/contracts/types'
import { SETUP_AGENT_SEAT_PROVIDERS, formatSignInEnd, seatLoginEndsSoon, type SeatProvider } from '@solus/contracts/seats'
import { hasGithubCliScopes } from '@solus/contracts/github-auth'

export type OnboardingStepId =
  | 'github'
  | 'credential-helper'
  | 'gh-cli'
  | 'gh-auth'
  | 'providers'

export interface OnboardingStep {
  id: OnboardingStepId
  label: string
  detail: string
  why: string
  automatic: boolean
  done: boolean
  blockedBy: OnboardingStepId | null
}


export function seatProviderFor(agent: SetupAgent): SeatProvider {
  return SETUP_AGENT_SEAT_PROVIDERS[agent]
}

export const SETUP_PROVIDERS: Array<{ id: SetupAgent; label: string }> = [
  { id: 'claude', label: 'Claude Code' },
  { id: 'codex', label: 'Codex' },
  { id: 'agy', label: 'Google Antigravity' },
]

export type ProviderSetupAction = 'install' | 'authenticate'

export function providerSetupActions(
  state: { installed: boolean; signedIn: boolean },
  opts?: { force?: boolean },
): ProviderSetupAction[] {
  if (!state.installed) return ['install', 'authenticate']
  if (state.signedIn && !opts?.force) return []
  return ['authenticate']
}

export type ProviderLogoId = 'github' | 'claude' | 'codex' | 'agy'

export interface ProviderRow {
  id: ProviderLogoId
  label: string
  detail: string
  state: 'busy' | 'done' | 'available'
  signInText?: string
  actionLabel?: string
  disabled?: boolean
  run?: () => void
  secondary?: { label: string; run: () => void }
  update?: { label: string; run: () => void; disabled?: boolean; confirmation?: string }
  installation?: {
    summary: string
    path: string | null
    change: { label: string; description: string; run: () => void; disabled?: boolean } | null
  }
}

export interface GitHostRowsInput {
  readiness: HostReadiness | null
  connecting: boolean
  busy: boolean
  connect: () => void
}

export function gitHostRows(input: GitHostRowsInput): ProviderRow[] {
  const { readiness, connecting, busy, connect } = input
  const github = readiness?.github
  const needsReconnect =
    !!github?.solusToken && !hasGithubCliScopes(github.solusScopes)
  return [
    {
      id: 'github',
      label: 'GitHub',
      detail: needsReconnect
        ? 'Reconnect to authorize the GitHub CLI'
        : github?.solusToken
        ? `Connected · ${github.solusLogin ?? 'this host'}`
        : connecting
          ? 'Waiting on your browser…'
          : 'github.com · repo and project access',
      state: needsReconnect
        ? 'available'
        : github?.solusToken
          ? 'done'
          : connecting
            ? 'busy'
            : 'available',
      actionLabel: needsReconnect ? 'Reconnect' : 'Connect',
      disabled: busy,
      run: connect,
    },
  ]
}

export interface CodingProviderRowsInput {
  readiness: HostReadiness | null
  stages: Record<SetupAgent, ProviderSetupAction | null>
  add: (agent: SetupAgent, opts?: { force?: boolean }) => void
  now?: number
}

export function codingProviderRows(input: CodingProviderRowsInput): ProviderRow[] {
  const { readiness, stages, add, now = Date.now() } = input
  return SETUP_PROVIDERS.map(({ id, label }) => {
    const stage = stages[id]
    if (stage)
      return {
        id,
        label,
        detail: stage === 'install' ? 'Installing…' : 'Waiting on your browser…',
        state: 'busy',
      }
    if (!readiness)
      return {
        id,
        label,
        detail: 'Checking the host…',
        state: 'busy',
      }
    const state = readiness.agents?.[id] ?? { installed: false, signedIn: false }
    const actions = providerSetupActions(state)
    if (actions.length === 0 && seatLoginEndsSoon({ state: 'connected', loginEndsAt: state.loginEndsAt }, now)) {
      const signInText = `Sign-in ends ${formatSignInEnd(state.loginEndsAt ?? now)}`
      return {
        id,
        label,
        detail: signInText,
        state: 'available',
        signInText,
        actionLabel: 'Sign in again',
        run: () => add(id, { force: true }),
      }
    }
    if (actions.length === 0)
      return {
        id,
        label,
        detail: state.loginEndsAt === undefined ? 'Installed and signed in' : `Signed in until ${formatSignInEnd(state.loginEndsAt)}`,
        state: 'done',
        secondary: { label: 'Switch account', run: () => add(id, { force: true }) },
      }
    return {
      id,
      label,
      detail: state.installed ? 'Installed · not signed in' : 'Not installed',
      state: 'available',
      signInText: 'Not signed in',
      actionLabel: actions.includes('install') ? 'Add' : id === 'codex' ? 'Sign in with ChatGPT' : 'Sign in',
      run: () => add(id),
    }
  })
}

export interface HostOnboardingInput {
  readiness: HostReadiness | null
}

export function hostOnboardingSteps(input: HostOnboardingInput): OnboardingStep[] {
  const { readiness } = input
  const hasToken = !!readiness?.github?.solusToken
  const hasCliToken =
    hasToken && hasGithubCliScopes(readiness?.github?.solusScopes)
  const hasGhCli = !!readiness?.github?.ghCli
  const agents = Object.values(readiness?.agents ?? {})
  const hasSignedInProvider = agents.some(
    (provider) => provider.installed && provider.signedIn,
  )

  return [
    {
      id: 'github',
      label: 'Connect GitHub',
      detail: 'A token of its own — nothing carries over from this machine.',
      why: 'So this server can clone, push and open pull requests as you.',
      automatic: false,
      done: hasCliToken,
      blockedBy: null,
    },
    {
      id: 'credential-helper',
      label: 'Teach git to use it',
      detail: 'So pushes from this host stop asking for a password.',
      why: 'Hands the GitHub token to git so pushes from this host stop asking for a password.',
      automatic: true,
      done: !!readiness?.git?.credentialHelper,
      blockedBy: hasToken ? null : 'github',
    },
    {
      id: 'gh-cli',
      label: 'Install the GitHub CLI',
      detail: 'The binary the next step signs in.',
      why: 'Installs the GitHub CLI, which is what the agent runs to open a pull request.',
      automatic: true,
      done: hasGhCli,
      blockedBy: null,
    },
    {
      id: 'gh-auth',
      label: 'Authorize the gh CLI',
      detail: 'What the agent uses to open a pull request.',
      why: 'Signs the gh CLI in with the same token, which is what the agent uses to open a pull request.',
      automatic: true,
      done: !!readiness?.github?.ghAuthenticated,
      blockedBy: !hasCliToken ? 'github' : !hasGhCli ? 'gh-cli' : null,
    },
    {
      id: 'providers',
      label: 'Add a coding provider',
      detail: 'Claude Code or Codex — the CLI a session runs through.',
      why: 'One is enough to start. Add the other whenever you like.',
      automatic: false,
      done: hasSignedInProvider,
      blockedBy: null,
    },
  ]
}

export interface HostReadinessSummary {
  ready: boolean
  remaining: number
}

export function hostReadinessSummary(steps: OnboardingStep[]): HostReadinessSummary {
  const remaining = steps.filter((step) => !step.done).length
  const blocking = steps.filter((step) => !step.done && BLOCKING_STEPS.has(step.id)).length
  return { ready: blocking === 0, remaining }
}

const BLOCKING_STEPS = new Set<OnboardingStepId>(['github', 'providers'])

export type PairingView = 'connecting' | 'ssh-target' | 'ssh-password' | 'fallback' | 'error'

export interface OnboardingHeading {
  title: string
  subtitle: string
}

export function onboardingHeading(input: { hostName: string; pairingView: PairingView }): OnboardingHeading {
  const { hostName, pairingView } = input
  switch (pairingView) {
    case 'connecting':
      return {
        title: `Reach ${hostName}`,
        subtitle: 'Solus signs in with your SSH keys. Nothing is installed until it joins.',
      }
    case 'ssh-target':
      return { title: `Reach ${hostName}`, subtitle: 'Enter the SSH address you use for it.' }
    case 'ssh-password':
      return { title: `Reach ${hostName}`, subtitle: 'It is used once and never stored.' }
    case 'fallback':
      return { title: 'Pair with a code', subtitle: `Enter the six-digit code ${hostName} shows.` }
    case 'error':
      return { title: `Couldn't reach ${hostName}`, subtitle: 'Check that it is on and reachable, then try again.' }
  }
}
