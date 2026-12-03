import type { IntegrationAuth } from '@solus/contracts/integration-types'
import type { CliSetupStep, CliSetupStepKey } from '../atlassian-cli/lib/cli-setup-steps'
import type { ConnectStep } from './integration-labels'

/** One step of the connect dialog's timeline, as `StepRail` draws it. */
export interface ConnectTimelineStep {
  key: 'server' | CliSetupStepKey | 'tools'
  title: string
  hint: string
  /** `warning` and `failed` are states of a step of the Atlassian CLI's setup. */
  state: 'done' | 'current' | 'next' | 'warning' | 'failed'
}

export interface ConnectTimelineInput {
  step: ConnectStep
  /** The server is a command the host starts: its second step is Start and test, not a sign-in. */
  isCommand: boolean
  /** Start and test runs now. */
  isStarting: boolean
  /** The server's name and where it is, once step 1 is done. */
  server: { name: string; where: string }
  /** What the sign-in step says once it is done, such as "Connected as Ada". */
  signedInText: string
  /**
   * The steps of the Atlassian CLI's setup (docs/plans/atlassian-cli-server.md
   * §13), when that is how the server connects: Install, Sign in, and Choose
   * site take the place of the one sign-in step.
   */
  cliSteps?: CliSetupStep[]
}

/**
 * The connect dialog as one timeline (docs/integrations.md): the server, then
 * its sign-in (or, for a command, Start and test), then the tools. A done step
 * folds to one line that says what was chosen, so the person sees what they
 * are signing in to. The Atlassian entry starts with its connection method
 * in place of the server.
 */
export function connectTimeline(input: ConnectTimelineInput): ConnectTimelineStep[] {
  const { step, isCommand, isStarting } = input
  const isServerOpen = (step === 'source' || step === 'address' || step === 'command' || step === 'method' || step === 'name') && !isStarting
  const isToolsOpen = step === 'tools'
  const server: ConnectTimelineStep = step === 'method'
    ? { key: 'server', title: 'How to connect', hint: '', state: 'current' }
    : step === 'name'
      ? { key: 'server', title: 'Name', hint: 'Optional. Agents read this name, so say which account it is.', state: 'current' }
    : isServerOpen
      ? { key: 'server', title: 'Server', hint: 'A URL, a command, or the JSON from a server’s setup page.', state: 'current' }
      : { key: 'server', title: input.server.name, hint: input.server.where, state: 'done' }
  const tools: ConnectTimelineStep = { key: 'tools', title: 'Choose tools', hint: 'Pick what agents may use.', state: isToolsOpen ? 'current' : 'next' }
  if (input.cliSteps) return [server, ...input.cliSteps, tools]
  return [
    server,
    isCommand
      ? { key: 'sign-in', title: 'Start and test', hint: isToolsOpen ? 'It started and listed its tools.' : 'Solus runs it once and lists its tools.', state: isToolsOpen ? 'done' : isStarting ? 'current' : 'next' }
      : {
          key: 'sign-in',
          title: 'Sign in',
          hint: isToolsOpen ? input.signedInText : 'Solus checks what the server needs, and asks only for that.',
          state: isToolsOpen ? 'done' : isServerOpen ? 'next' : 'current',
        },
    tools,
  ]
}

/** How a server signs in, in a few words, for its done step: "signs in with OAuth". Empty before the host checked it. */
export function signInWords(auth: IntegrationAuth | undefined): string {
  switch (auth?.kind) {
    case 'oauth': return 'signs in with OAuth'
    case 'bearer': return auth.scheme === 'basic' ? 'takes a user name and password' : 'takes an API key'
    case 'headers': return 'takes header values'
    case 'env': return 'takes values'
    case 'cli': return 'signs in with the browser'
    case 'none': return 'no sign-in'
    default: return ''
  }
}
