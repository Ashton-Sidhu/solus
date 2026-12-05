import type { TimelineStepState } from '../../ui/timeline'
import type { PairingView } from '../../servers/lib/host-onboarding'
import type { AgentHistoryProject } from '@solus/contracts/agent-history'


export type OnboardingFlow = 'desktop' | 'host' | 'cloud'

export type SetupChoice = 'account' | 'local'

export type OnboardingStep =
  | 'setup'
  | 'account'
  | 'host'
  | 'agents'
  | 'projects'
  | 'phone'
  | 'machine'
  | 'code'

export function stepsFor(flow: OnboardingFlow): OnboardingStep[] {
  if (flow === 'cloud') return ['machine', 'code', 'agents']
  if (flow === 'host') return ['account', 'host', 'agents', 'projects']
  return ['setup', 'agents', 'projects', 'phone']
}

export interface AlreadyDoneFacts {
  flow: OnboardingFlow
  isSignedIn: boolean
  hasEveryHostAgent: boolean
  hasMachineAgent: boolean
  history: readonly AgentHistoryProject[] | null
  now: number
  hasPageHost: boolean
  hasCloudProject: boolean
}

export function isAlreadyDone(step: OnboardingStep, facts: AlreadyDoneFacts): boolean {
  switch (step) {
    case 'setup':
      return facts.flow === 'desktop' && facts.isSignedIn
    case 'agents':
      return facts.flow === 'cloud' ? facts.hasMachineAgent : facts.hasEveryHostAgent
    case 'projects':
      return facts.history !== null
        && facts.history.some((project) => project.isProject)
        && defaultCheckedProjects(facts.history, facts.now).length === 0
    case 'host':
      return facts.hasPageHost
    case 'code':
      return facts.hasCloudProject
    case 'machine':
    case 'account':
    case 'phone':
      return false
  }
}

export function isOptional(step: OnboardingStep): boolean {
  return step === 'phone'
}

export function playsIntro(flow: OnboardingFlow, facts: { isReopened: boolean; prefersReducedMotion: boolean }): boolean {
  if (facts.isReopened || facts.prefersReducedMotion) return false
  return flow === 'desktop' || flow === 'cloud'
}

export function skipEffect(step: OnboardingStep): 'choose-local' | 'next' {
  if (step === 'setup' || step === 'account') return 'choose-local'
  return 'next'
}

export function nextOpenStep(steps: readonly OnboardingStep[], done: ReadonlySet<OnboardingStep>): OnboardingStep | null {
  return steps.find((step) => !done.has(step)) ?? null
}


export interface TimelineEntry extends TimelineStepState {
  step: OnboardingStep
}

export interface TimelineInput {
  steps: readonly OnboardingStep[]
  open: OnboardingStep | null
  done: ReadonlySet<OnboardingStep>
  working: ReadonlySet<OnboardingStep>
  failed: ReadonlySet<OnboardingStep>
  signingIn: boolean
}

export function timeline(input: TimelineInput): TimelineEntry[] {
  const { steps, open, done, working, failed, signingIn } = input
  return steps.map((step, index) => {
    const number = index + 1
    if (signingIn && step === 'setup') return { step, number, status: 'open', marker: 'spinner' }
    if (signingIn) return { step, number, status: 'waiting', marker: 'number' }
    if (step === open) return { step, number, status: 'open', marker: 'number' }
    if (done.has(step)) return { step, number, status: 'done', marker: failed.has(step) ? 'failed' : working.has(step) ? 'spinner' : 'check' }
    return { step, number, status: 'next', marker: working.has(step) ? 'spinner' : 'number' }
  })
}

export function progressLine(steps: readonly OnboardingStep[], open: OnboardingStep | null): string {
  if (!open) return 'is ready.'
  const index = steps.indexOf(open)
  if (index === steps.length - 1 && isOptional(open)) return 'Last step, and it’s optional.'
  return `Step ${index + 1} of ${steps.length}.`
}


export interface FooterFacts {
  choice: SetupChoice
  machineNoun: string
  signingIn: boolean
  signedIn: boolean
  readyAgents: number
  pendingAgent: string | null
  checkedProjects: number
  landingProject: string | null
  isAddingComputer: boolean
  hasUsableHosts: boolean
  chosenHostLabel: string | null
  cloudOffered: boolean
  hasCloudHost: boolean
  pageHost: { name: string; isConnected: boolean; pairing: PairingView | null; pairingName?: string | null; lookupError?: boolean }
  githubConnected: boolean
  repositoryName: string | null
  isBusy: boolean
}

export interface Footer {
  hint: string
  primaryLabel: string
  primaryEnabled: boolean
  secondary: 'skip' | 'cancel' | 'invite' | null
}

function startLabel(project: string | null): string {
  return project ? `Start in ${project}` : 'Start'
}

function setupFooter(facts: FooterFacts, ready: boolean): Footer {
  if (facts.signingIn) return { hint: 'Waiting for your browser…', primaryLabel: 'Continue', primaryEnabled: false, secondary: 'skip' }
  if (facts.choice === 'account' && !facts.signedIn) {
    return { hint: `Skip keeps everything on this ${facts.machineNoun}.`, primaryLabel: 'Sign in to Solus Cloud', primaryEnabled: ready, secondary: 'skip' }
  }
  return { hint: 'You can change this in Settings.', primaryLabel: 'Continue', primaryEnabled: ready, secondary: 'skip' }
}

function machineFooter(facts: FooterFacts, ready: boolean): Footer {
  if (facts.hasUsableHosts) {
    return facts.chosenHostLabel
      ? { hint: 'You can add more hosts later.', primaryLabel: `Use ${facts.chosenHostLabel}`, primaryEnabled: ready, secondary: 'skip' }
      : { hint: 'Choose where your agents run.', primaryLabel: 'Continue', primaryEnabled: false, secondary: 'skip' }
  }
  if (!facts.cloudOffered) return { hint: 'Your organization has no cloud host. Add a computer.', primaryLabel: 'Continue', primaryEnabled: false, secondary: 'skip' }
  return { hint: 'It starts while you finish.', primaryLabel: facts.hasCloudHost ? 'Continue' : 'Create cloud host', primaryEnabled: ready, secondary: 'skip' }
}

function accountFooter(facts: FooterFacts, ready: boolean): Footer {
  return facts.choice === 'account'
    ? { hint: 'Your hosts are there.', primaryLabel: 'Continue to app.solus.sh', primaryEnabled: ready, secondary: 'skip' }
    : { hint: 'You can sign in later in Settings.', primaryLabel: 'Continue', primaryEnabled: ready, secondary: 'skip' }
}

function hostFooter(facts: FooterFacts, ready: boolean): Footer {
  const { name, isConnected, pairing, pairingName, lookupError } = facts.pageHost
  if (pairing) {
    const targetName = pairingName ?? name
    const secondary = isConnected ? 'cancel' : 'skip'
    switch (pairing) {
      case 'connecting':
        return { hint: `Connecting to ${targetName}…`, primaryLabel: 'Pair', primaryEnabled: false, secondary }
      case 'fallback':
        return { hint: `The code is on ${targetName}.`, primaryLabel: 'Pair', primaryEnabled: ready, secondary }
      case 'ssh-target':
      case 'ssh-password':
        return { hint: 'A password goes only over an encrypted connection.', primaryLabel: 'Connect over SSH', primaryEnabled: ready, secondary }
      case 'error':
        return { hint: `Check that ${targetName} is on.`, primaryLabel: 'Try again', primaryEnabled: ready, secondary }
    }
  }
  if (isConnected || facts.isAddingComputer) return { hint: 'You can add more hosts later.', primaryLabel: 'Continue', primaryEnabled: ready && isConnected, secondary: 'skip' }
  if (lookupError) return { hint: `Check that ${name} is on.`, primaryLabel: 'Try again', primaryEnabled: ready, secondary: 'skip' }
  return { hint: `Connecting to ${name}…`, primaryLabel: 'Pair', primaryEnabled: false, secondary: 'skip' }
}

function codeFooter(facts: FooterFacts, ready: boolean): Footer {
  const hint = 'Or start with an empty project.'
  if (!facts.githubConnected) return { hint, primaryLabel: 'Connect GitHub', primaryEnabled: ready, secondary: 'skip' }
  return { hint, primaryLabel: 'Clone and start', primaryEnabled: ready && !!facts.repositoryName, secondary: 'skip' }
}

export function footerFor(step: OnboardingStep | null, facts: FooterFacts): Footer {
  const ready = !facts.isBusy
  switch (step) {
    case null:
      return { hint: 'Your agents are waiting.', primaryLabel: startLabel(facts.repositoryName), primaryEnabled: ready, secondary: 'invite' }
    case 'setup':
      return setupFooter(facts, ready)
    case 'account':
      return accountFooter(facts, ready)
    case 'host':
      return hostFooter(facts, ready)
    case 'agents':
      return {
        hint: facts.pendingAgent ? `${facts.pendingAgent} can finish later.` : 'One agent is enough.',
        primaryLabel: 'Continue',
        primaryEnabled: ready && facts.readyAgents > 0,
        secondary: 'skip',
      }
    case 'projects':
      return {
        hint: 'You can add projects any time.',
        primaryLabel: facts.checkedProjects > 0
          ? `Add ${facts.checkedProjects} ${facts.checkedProjects === 1 ? 'project' : 'projects'}`
          : 'Continue',
        primaryEnabled: ready,
        secondary: 'skip',
      }
    case 'phone':
      return { hint: 'You can pair it any time in Settings.', primaryLabel: startLabel(facts.landingProject), primaryEnabled: ready, secondary: 'skip' }
    case 'machine':
      return machineFooter(facts, ready)
    case 'code':
      return codeFooter(facts, ready)
  }
}



export const RECENT_PROJECT_MS = 14 * 24 * 60 * 60 * 1000
export const DEFAULT_CHECKED_PROJECTS = 5
export const VISIBLE_PROJECT_ROWS = 4

export function historyRows(projects: readonly AgentHistoryProject[]): AgentHistoryProject[] {
  return projects.filter((project) => project.exists).sort((a, b) => b.lastUsedAt - a.lastUsedAt)
}

export function shownProjectRows<Row extends { path: string }>(rows: readonly Row[], checked: ReadonlySet<string>, showsAll: boolean): Row[] {
  if (showsAll) return [...rows]
  return rows.filter((row, index) => index < VISIBLE_PROJECT_ROWS || checked.has(row.path))
}

export function defaultCheckedProjects(projects: readonly AgentHistoryProject[], now: number): string[] {
  return historyRows(projects)
    .filter((project) => !project.isProject && now - project.lastUsedAt <= RECENT_PROJECT_MS)
    .slice(0, DEFAULT_CHECKED_PROJECTS)
    .map((project) => project.path)
}

export function ageLabel(lastUsedAt: number, now: number): string {
  const days = Math.floor(Math.max(0, now - lastUsedAt) / 86_400_000)
  if (days < 1) return 'today'
  if (days < 7) return `${days}d`
  if (days < 60) return `${Math.floor(days / 7)}w`
  return `${Math.floor(days / 30)}mo`
}
