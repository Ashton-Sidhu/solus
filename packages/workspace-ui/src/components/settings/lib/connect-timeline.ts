import type { IntegrationAuth } from '@solus/contracts/integration-types'
import type { CliSetupStep, CliSetupStepKey } from '../atlassian-cli/lib/cli-setup-steps'
import type { ConnectStep } from './integration-labels'

export interface ConnectTimelineStep {
  key: 'server' | CliSetupStepKey | 'tools'
  title: string
  hint: string
  state: 'done' | 'current' | 'next' | 'warning' | 'failed'
}

export interface ConnectTimelineInput {
  step: ConnectStep
  isCommand: boolean
  isStarting: boolean
  server: { name: string; where: string }
  signedInText: string
  cliSteps?: CliSetupStep[]
}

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
