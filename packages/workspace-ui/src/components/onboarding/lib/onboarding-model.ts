import type { TimelineStepState } from '../../ui/timeline'
import type { PairingView } from '../../servers/lib/host-onboarding'
import type { AgentHistoryProject } from '@solus/contracts/agent-history'

/**
 * First-run onboarding as one page (docs/plans/one-page-onboarding.md §2): a
 * timeline of steps under one header, with one step open, the done steps
 * folded to a line, and the next steps dimmed. Everything here is pure, so the
 * store and the page read the same rules and tests can check them.
 */

/**
 * Which onboarding this client gets. The connection decides, not the device:
 * - `desktop`: the desktop app, whose shell can hold a Solus Cloud account, so
 *   step 1 asks where the setup lives (decisions 3 and 4).
 * - `host`: a browser that a host serves. Step 1 offers the account, which
 *   lives at Solus Cloud; step 2 is the page's host (decision 13).
 * - `cloud`: the web client signed in at a Solus Cloud origin (decision 5).
 * - `link`: the desktop app that a `solus://link` opened (decision 12): it asks
 *   before it links, then sets up the agents and projects of this computer.
 */
export type OnboardingFlow = 'desktop' | 'host' | 'cloud' | 'link'

/** Where the desktop setup lives: the person's Solus Cloud account, or this machine only. */
export type SetupChoice = 'account' | 'local'

export type OnboardingStep =
  /** Desktop step 1: where the setup lives. */
  | 'setup'
  /** Web client of a host, step 1: sign in at Solus Cloud, or go on without an account. */
  | 'account'
  /** Web client of a host, step 2: the page's host, paired here when it asks for a code. */
  | 'host'
  /** Desktop link page, step 1: link this computer to the account of the code. */
  | 'link'
  /** Claude Code and Codex: the logins on the host (in the cloud flow, the chosen machine). */
  | 'agents'
  /** Folders from the agents' history. */
  | 'projects'
  /** Pair the phone app over the local network. Optional. */
  | 'phone'
  /** Cloud step 1: where the agents run. */
  | 'machine'
  /** Cloud step 2: GitHub and the repository to clone, while the machine starts. */
  | 'code'

export function stepsFor(flow: OnboardingFlow, options: { alreadyOnboarded?: boolean } = {}): OnboardingStep[] {
  // WHY: an agent signs in on the machine itself (provider-terms-compliance.md §3.5), so
  // Agents waits for the machine; the code step comes first and runs while it starts.
  if (flow === 'cloud') return ['machine', 'code', 'agents']
  if (flow === 'host') return ['account', 'host', 'agents', 'projects']
  if (flow === 'link') return options.alreadyOnboarded ? ['link'] : ['link', 'agents', 'projects']
  // WHY: onboarding never links a machine (decision 4), so both setup choices end on the phone.
  return ['setup', 'agents', 'projects', 'phone']
}

/**
 * What is already true before a step opens. An unknown fact is false: a step
 * folds only on a known answer, never on a guess.
 */
export interface AlreadyDoneFacts {
  flow: OnboardingFlow
  /** Desktop: the shell is signed in to a Solus Cloud account. */
  isSignedIn: boolean
  /** Desktop and paired: every agent is signed in on the host. */
  hasEveryHostAgent: boolean
  /** Cloud: an agent is signed in on the chosen machine. */
  hasMachineAgent: boolean
  /** The host's agent history; null until it answers. */
  history: readonly AgentHistoryProject[] | null
  now: number
  /** Web client of a host: the page's host is connected, with no pairing or after it. */
  hasPageHost: boolean
  /** Cloud: GitHub is connected and the organization has a project. */
  hasCloudProject: boolean
}

/**
 * A step with nothing left to do opens folded as done (decision 10), so a
 * person who set things up on another device, or on this one before, does not
 * do them again. Edit opens it again. The phone step never folds: pairing is
 * this client's own fact, and it is optional.
 */
export function isAlreadyDone(step: OnboardingStep, facts: AlreadyDoneFacts): boolean {
  switch (step) {
    case 'setup':
      return facts.flow === 'desktop' && facts.isSignedIn
    case 'agents':
      return facts.flow === 'cloud' ? facts.hasMachineAgent : facts.hasEveryHostAgent
    case 'projects':
      // WHY: a person with no history still needs the step, to open a first folder.
      return facts.history !== null
        && facts.history.some((project) => project.isProject)
        && defaultCheckedProjects(facts.history, facts.now).length === 0
    case 'host':
      return facts.hasPageHost
    case 'code':
      return facts.hasCloudProject
    // WHY: step 1 of the cloud flow shows the hosts the account can use, so the person
    // sees and chooses them (decision 5); the account step and the link always ask.
    case 'machine':
    case 'account':
    case 'link':
    case 'phone':
      return false
  }
}

/** A step the person may leave as it is; the footer and the header say so. */
export function isOptional(step: OnboardingStep): boolean {
  return step === 'phone'
}

/**
 * Whether the Draw intro plays when onboarding opens (decision 8): on the
 * desktop and at a Solus Cloud origin, not on a web client paired to a host,
 * not for a step reopened from "Get started", and never with reduced motion.
 */
export function playsIntro(flow: OnboardingFlow, facts: { isReopened: boolean; prefersReducedMotion: boolean }): boolean {
  if (facts.isReopened || facts.prefersReducedMotion) return false
  return flow === 'desktop' || flow === 'cloud'
}

/**
 * What Skip does on a step: on step 1 it keeps everything on this machine
 * (decision 3), or goes on without an account (decision 13). On the link page it
 * is Cancel: nothing links (decision 12).
 */
export function skipEffect(step: OnboardingStep): 'choose-local' | 'cancel' | 'next' {
  if (step === 'setup' || step === 'account') return 'choose-local'
  return step === 'link' ? 'cancel' : 'next'
}

/**
 * The step that opens after `done` changed: the first one not done yet. Null
 * means every step is done, and the flow ends (desktop) or shows its ready
 * state (cloud).
 */
export function nextOpenStep(steps: readonly OnboardingStep[], done: ReadonlySet<OnboardingStep>): OnboardingStep | null {
  return steps.find((step) => !done.has(step)) ?? null
}

// ── The timeline ──────────────────────────────────────────────────────────────

/** One onboarding step on the timeline. A waiting step waits for the browser sign-in to end. */
export interface TimelineEntry extends TimelineStepState {
  step: OnboardingStep
}

export interface TimelineInput {
  steps: readonly OnboardingStep[]
  open: OnboardingStep | null
  done: ReadonlySet<OnboardingStep>
  /** Steps whose work goes on in the background (a cloud host starting, a machine linking). */
  working: ReadonlySet<OnboardingStep>
  /** Steps whose background work failed (a cloud host that did not start). */
  failed: ReadonlySet<OnboardingStep>
  /** The desktop browser sign-in is open: step 1 waits on it and blocks the rest. */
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

/** The end of the header line: where the person is, in their words. */
export function progressLine(steps: readonly OnboardingStep[], open: OnboardingStep | null): string {
  if (!open) return 'is ready.'
  const index = steps.indexOf(open)
  if (index === steps.length - 1 && isOptional(open)) return 'Last step, and it’s optional.'
  return `Step ${index + 1} of ${steps.length}.`
}

// ── The footer ────────────────────────────────────────────────────────────────

/** What the page knows that changes the footer's words. */
export interface FooterFacts {
  choice: SetupChoice
  machineNoun: string
  signingIn: boolean
  signedIn: boolean
  /** Agents signed in on the host. */
  readyAgents: number
  /** An agent sign-in is waiting on the browser; its name, for "<name> can finish later." */
  pendingAgent: string | null
  checkedProjects: number
  /** The first checked project, which the workspace opens in. */
  landingProject: string | null
  /** Cloud step 1 and the host step show "Add a computer" (decision 11). */
  isAddingComputer: boolean
  /** Cloud step 1: name of the computer that finished linking while Add a computer is open. */
  linkedHostLabel?: string | null
  /** Cloud step 1 lists hosts the account can use now. */
  hasUsableHosts: boolean
  /** The host chosen in that list, by its name. */
  chosenHostLabel: string | null
  /** The organization offers a cloud host (its host rules, and who may create one). */
  cloudOffered: boolean
  hasCloudHost: boolean
  /** The host step: the page's host, and where its pairing (or a nearby host's pairing) is. */
  pageHost: { name: string; isConnected: boolean; pairing: PairingView | null; pairingName?: string | null; lookupError?: boolean }
  /** The link page: checking the code, waiting for the person, linking, failed, expired, or already used. */
  linkPhase: 'checking' | 'confirm' | 'linking' | 'failed' | 'expired' | 'used'
  githubConnected: boolean
  /** The repository chosen in the code step, by its short name. */
  repositoryName: string | null
  /** A step is doing its primary action now. */
  isBusy: boolean
}

export interface Footer {
  hint: string
  primaryLabel: string
  primaryEnabled: boolean
  /** The quiet action beside the primary: Skip, Cancel on the link page, or on the cloud ready state, Invite your team; null shows none. */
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
  if (facts.isAddingComputer) {
    return facts.linkedHostLabel
      ? { hint: 'Linked and ready.', primaryLabel: `Use ${facts.linkedHostLabel}`, primaryEnabled: ready, secondary: 'skip' }
      : { hint: 'You can continue while it installs.', primaryLabel: 'Continue', primaryEnabled: ready, secondary: 'skip' }
  }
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

/** The host step follows the pairing views of `hostOnboardingStore`, in the order of everywhere else. */
function hostFooter(facts: FooterFacts, ready: boolean): Footer {
  const { name, isConnected, pairing, pairingName, lookupError } = facts.pageHost
  // An active pairing panel owns the footer even when the page's own host is already connected (pairing a nearby computer).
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

function linkFooter(facts: FooterFacts, ready: boolean): Footer {
  if (facts.linkPhase === 'checking') return { hint: 'Checking the link code…', primaryLabel: 'Link this computer', primaryEnabled: false, secondary: 'cancel' }
  if (facts.linkPhase === 'linking') return { hint: 'Linking this computer…', primaryLabel: 'Link this computer', primaryEnabled: false, secondary: null }
  if (facts.linkPhase === 'expired') return { hint: 'Get a new code on Solus Cloud.', primaryLabel: 'Link this computer', primaryEnabled: false, secondary: 'cancel' }
  if (facts.linkPhase === 'used') return { hint: 'This link code was already used.', primaryLabel: 'Link this computer', primaryEnabled: false, secondary: 'cancel' }
  if (facts.linkPhase === 'failed') return { hint: 'Nothing was linked.', primaryLabel: 'Try again', primaryEnabled: ready, secondary: 'cancel' }
  return { hint: 'Solus links only when you click Link.', primaryLabel: 'Link this computer', primaryEnabled: ready, secondary: 'cancel' }
}

function codeFooter(facts: FooterFacts, ready: boolean): Footer {
  const hint = 'Or start with an empty project.'
  if (!facts.githubConnected) return { hint, primaryLabel: 'Connect GitHub', primaryEnabled: ready, secondary: 'skip' }
  return { hint, primaryLabel: 'Clone and start', primaryEnabled: ready && !!facts.repositoryName, secondary: 'skip' }
}

/** The footer of the open step; null is the cloud flow's ready state. */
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
    case 'link':
      return linkFooter(facts, ready)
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


// ── Projects from agent history ───────────────────────────────────────────────

/** How long ago a folder may have been used and still be checked by default. */
export const RECENT_PROJECT_MS = 14 * 24 * 60 * 60 * 1000
/** At most this many folders are checked by default. */
export const DEFAULT_CHECKED_PROJECTS = 5
/** Rows shown before "Show n more". */
export const VISIBLE_PROJECT_ROWS = 4

/** The folders worth offering: still on disk, newest first. */
export function historyRows(projects: readonly AgentHistoryProject[]): AgentHistoryProject[] {
  return projects.filter((project) => project.exists).sort((a, b) => b.lastUsedAt - a.lastUsedAt)
}

/**
 * The rows on screen: the first few, and every checked one below them, so each
 * folder the button counts has its check in view. "Show n more" shows the rest.
 */
export function shownProjectRows<Row extends { path: string }>(rows: readonly Row[], checked: ReadonlySet<string>, showsAll: boolean): Row[] {
  if (showsAll) return [...rows]
  return rows.filter((row, index) => index < VISIBLE_PROJECT_ROWS || checked.has(row.path))
}

/** The recent folders are checked (decision 6); a folder that is a project already needs nothing. */
export function defaultCheckedProjects(projects: readonly AgentHistoryProject[], now: number): string[] {
  return historyRows(projects)
    .filter((project) => !project.isProject && now - project.lastUsedAt <= RECENT_PROJECT_MS)
    .slice(0, DEFAULT_CHECKED_PROJECTS)
    .map((project) => project.path)
}

/** "today", "3d", "2w", "4mo": short enough for the row's trailing lane. */
export function ageLabel(lastUsedAt: number, now: number): string {
  const days = Math.floor(Math.max(0, now - lastUsedAt) / 86_400_000)
  if (days < 1) return 'today'
  if (days < 7) return `${days}d`
  if (days < 60) return `${Math.floor(days / 7)}w`
  return `${Math.floor(days / 30)}mo`
}
