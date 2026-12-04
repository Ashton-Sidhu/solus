import { LINK_CODE_ENV } from '@solus/contracts/uplink'
import { describeReach, type CloudMachineRecord } from './cloud-machine'
import type { CloudMachineEnrollment } from './cloud-machine-enrollment'
import type { Prompter } from './prompts'

export type Provider = 'claude-code' | 'codex'

interface OnboardingOptions {
  dataDir: string
  cloudUrl?: string
  link?: string
  address?: string
}

export interface OnboardingDeps {
  prompter: Prompter | null
  log(line: string): void
  enroll(options: CloudMachineEnrollment): Promise<string | undefined>
  cloudMachine(dataDir: string): CloudMachineRecord | null
  pairLines(): Promise<string[]>
  setUpProvider(provider: Provider): Promise<boolean>
}

/** Reads and clears the code before setup starts a service process. */
export function takeSetupLinkCode(flag: string | undefined, env: NodeJS.ProcessEnv): string | undefined {
  const fromEnvironment = env[LINK_CODE_ENV]?.trim()
  delete env[LINK_CODE_ENV]
  return flag || fromEnvironment || undefined
}

export async function onboard(options: OnboardingOptions, deps: OnboardingDeps): Promise<void> {
  const { log } = deps
  let cloudMachine = deps.cloudMachine(options.dataDir)
  let linkError: string | undefined
  if (!cloudMachine && options.link) {
    linkError = await deps.enroll({ dataDir: options.dataDir, code: options.link, address: options.address, cloudUrl: options.cloudUrl })
    cloudMachine = deps.cloudMachine(options.dataDir)
  }
  if (cloudMachine) {
    for (const line of describeCloudMachine(cloudMachine, linkError)) log(line)
  } else {
    for (const line of await deps.pairLines()) log(line)
    log('To set up a cloud machine for an organization, use its enrollment code with `solus setup --link CODE`.')
    if (options.address) log('`--address` requires an organization enrollment code.')
  }
  await offerProviders(deps)
}

/** Offers each provider's own sign-in once; skipping is always an answer. Never runs without a terminal. */
async function offerProviders(deps: OnboardingDeps): Promise<void> {
  const prompter = deps.prompter
  if (!prompter) return
  const done = new Set<Provider>()
  for (;;) {
    const remaining = (['claude-code', 'codex'] as const).filter((provider) => !done.has(provider))
    if (remaining.length === 0) return
    const picked = await prompter.choose<Provider | 'skip'>('Set up an agent provider on this server?', [
      ...remaining.map((provider) => ({ value: provider, label: provider === 'claude-code' ? 'Claude Code (claude auth login)' : 'Codex (codex login --device-auth)' })),
      { value: 'skip' as const, label: 'Skip for now', hint: 'Sign in later with the same commands.' },
    ], 'skip')
    if (picked === 'skip') return
    done.add(picked)
    deps.log((await deps.setUpProvider(picked)) ? `✓ ${picked === 'claude-code' ? 'Claude Code' : 'Codex'} signed in` : `${picked === 'claude-code' ? 'Claude Code' : 'Codex'} was not signed in. Run its sign-in command again later.`)
  }
}

export function describeCloudMachine({ registration, tunnel, reach }: CloudMachineRecord, linkError?: string): string[] {
  const reachLine = tunnel
    ? describeReach(tunnel, reach, registration.hasManagedCompute === true)
    : `Reachable from the internet: not yet${linkError ? ` (${linkError})` : ''}. Restart the server so that it asks Solus cloud again.`
  return [
    `Solus: cloud host of organization ${registration.organizationId}`,
    `  Server: ${registration.hostId}`,
    `  Control plane: ${registration.directoryUrl}`,
    ...(registration.apiUrl ? [`  Solus API: ${registration.apiUrl}`] : []),
    `  ${reachLine}`,
    '  Members of the organization reach this server through Solus. It has no pairing code.',
    '  Live status is not available from the command line: a cloud host trusts no local connection. See the machine in the Solus console.',
  ]
}
