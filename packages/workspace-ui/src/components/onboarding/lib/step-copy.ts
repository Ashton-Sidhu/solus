import type { OnboardingFlow, OnboardingStep, SetupChoice } from './onboarding-model'
import type { TimelineStepStatus } from '../../ui/timeline'

/** What the timeline says about the world, for the words of each step. */
export interface StepCopyFacts {
  flow: OnboardingFlow
  choice: SetupChoice
  /** The signed-in account's email, when there is one. */
  email: string | null
  /** "Mac" on macOS, else "computer": the word for this machine in the copy. */
  machineNoun: string
  /** Agents ready to take a turn, by name, and the ones still to set up. */
  readyAgentNames: string[]
  laterAgentNames: string[]
  projectNames: string[]
  machine: { isWorking: boolean; summary: string }
  /** The host step: the page's host, by its name. */
  pageHostName: string
  /** The host step: whether the page's host is connected. */
  isPageHostConnected?: boolean
  /** The host step pairs a host now. */
  isPairingPageHost: boolean
  repository: string | null
  /** Steps that opened folded, because nothing was left to do in them. */
  folded: ReadonlySet<OnboardingStep>
}

export interface StepCopy {
  title: string
  detail: string
  /** The word on a folded step's action. */
  editLabel: 'Edit' | 'Change'
}

/**
 * The agents a folded step names. Their state is the step's check mark, never a word
 * such as "connected" or "ready".
 */
function agentsDetail(facts: StepCopyFacts): string {
  const ready = facts.readyAgentNames
  if (ready.length === 0) return 'Not set up yet'
  if (facts.flow === 'cloud') return andList(ready)
  const later = facts.laterAgentNames.length > 0 ? ` · ${andList(facts.laterAgentNames)} later` : ''
  return `${andList(ready)}${later}`
}

/** "A", "A and B", "A, B and C". */
function andList(names: readonly string[]): string {
  return names.length <= 2 ? names.join(' and ') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`
}

function namesLine(names: readonly string[], empty: string): string {
  if (names.length === 0) return empty
  if (names.length <= 3) return names.join(', ')
  return `${names.slice(0, 3).join(', ')} and ${names.length - 3} more`
}

type CopyOf = (status: TimelineStepStatus, facts: StepCopyFacts) => StepCopy

const setupCopy: CopyOf = (status, facts) => {
  const noun = facts.machineNoun
  if (status !== 'done') return { title: 'Where your setup lives', detail: 'Your settings and connections are kept here', editLabel: 'Change' }
  return facts.choice === 'account'
    ? { title: 'Solus Cloud account', detail: `${facts.email ?? 'Signed in'} · your setup syncs from here`, editLabel: 'Change' }
    : { title: `This ${noun} only`, detail: `Nothing leaves this ${noun} · sign in any time`, editLabel: 'Change' }
}

function openAgentsDetail(facts: StepCopyFacts): string {
  if (facts.flow === 'cloud') return 'Sign in on the host. Your login stays on it.'
  return 'One is enough to start'
}

const agentsCopy: CopyOf = (status, facts) => {
  if (status === 'done') return { title: 'Agents', detail: agentsDetail(facts), editLabel: 'Edit' }
  if (status === 'waiting') return { title: 'Your agents', detail: 'Opens after you sign in', editLabel: 'Edit' }
  if (status === 'open') return { title: 'Your agents', detail: openAgentsDetail(facts), editLabel: 'Edit' }
  const detail = facts.flow === 'cloud' ? 'Sign in to Claude Code or Codex on the host' : 'Claude Code and Codex'
  return { title: 'Your agents', detail, editLabel: 'Edit' }
}

const projectsCopy: CopyOf = (status, facts) => {
  if (status === 'done' && facts.folded.has('projects')) return { title: 'Projects', detail: 'Your recent folders are projects already', editLabel: 'Edit' }
  if (status === 'done') return { title: 'Projects', detail: namesLine(facts.projectNames, 'None added'), editLabel: 'Edit' }
  const detail = status === 'open' ? 'Found in your Claude Code and Codex history' : 'From your Claude Code and Codex history'
  return { title: 'Pick your projects', detail, editLabel: 'Edit' }
}

const phoneCopy: CopyOf = (status) => {
  if (status === 'done') return { title: 'Your phone', detail: 'Pair it any time in Settings', editLabel: 'Edit' }
  const detail = status === 'open' ? 'Optional. Pairs over your Wi-Fi, nothing goes through the cloud.' : 'Optional · pairs over your Wi-Fi'
  return { title: 'Your phone', detail, editLabel: 'Edit' }
}

const machineCopy: CopyOf = (status, facts) => {
  if (status !== 'done') return { title: 'Where your agents run', detail: 'Your agents run on the host you choose', editLabel: 'Edit' }
  return { title: 'Where your agents run', detail: facts.machine.summary, editLabel: facts.machine.isWorking ? 'Change' : 'Edit' }
}

const accountCopy: CopyOf = (status) => {
  if (status === 'done') return { title: 'No account', detail: 'Sign in any time in Settings', editLabel: 'Change' }
  return { title: 'Sign in to Solus Cloud', detail: 'Optional. Your account shows every host you can use.', editLabel: 'Change' }
}

const hostCopy: CopyOf = (status, facts) => {
  // A paired host is the step's check mark; one that is not yet says so, since the mark cannot.
  if (status === 'done') return { title: facts.pageHostName, detail: facts.isPageHostConnected === false ? 'Not paired yet' : '', editLabel: 'Edit' }
  if (status === 'open' && facts.isPairingPageHost) {
    return { title: `Pair with ${facts.pageHostName}`, detail: `Confirm this browser with ${facts.pageHostName} to continue.`, editLabel: 'Edit' }
  }
  return { title: 'Your host', detail: `${facts.pageHostName}, the server of this page`, editLabel: 'Edit' }
}

const linkCopy: CopyOf = (status) => {
  if (status === 'done') return { title: 'Linked', detail: 'This computer is in your account’s hosts', editLabel: 'Edit' }
  return { title: 'Link this computer', detail: 'A page of Solus Cloud opened Solus to link it to your account', editLabel: 'Edit' }
}

const codeCopy: CopyOf = (status, facts) => {
  if (status === 'done' && facts.folded.has('code') && !facts.repository) return { title: 'Your code', detail: 'Your projects are in Solus Cloud already', editLabel: 'Edit' }
  if (status === 'done') {
    return { title: 'Your code', detail: facts.repository ? `${facts.repository} cloned to the host` : 'An empty project', editLabel: 'Edit' }
  }
  const detail = status === 'open' ? 'Pick the repositories to clone onto the host' : 'Connect GitHub and pick your repositories'
  return { title: 'Your code', detail, editLabel: 'Edit' }
}

const COPY = {
  setup: setupCopy,
  agents: agentsCopy,
  projects: projectsCopy,
  phone: phoneCopy,
  machine: machineCopy,
  account: accountCopy,
  host: hostCopy,
  link: linkCopy,
  code: codeCopy,
} satisfies Record<OnboardingStep, CopyOf>

/** The title and the line under it, for a step in the given status. */
export function stepCopy(step: OnboardingStep, status: TimelineStepStatus, facts: StepCopyFacts): StepCopy {
  return COPY[step](status, facts)
}

/** The open step 1 while the browser sign-in runs (decision 3). */
export const SIGNING_IN_COPY = {
  title: 'Signing in to Solus Cloud',
  detail: 'Finish in your browser, then come back here. New to Solus? You can create an account there.',
} as const
