import { updateCheckError, type HostUpdateStatus } from '@solus/contracts/host-update-types'
import type { SetupAgent } from '@solus/contracts/types'

const SETUP_AGENT_LABELS = {
  claude: 'Claude Code',
  codex: 'Codex',
  agy: 'Google Antigravity',
} as const satisfies Record<SetupAgent, string>

export function setupAgentLabel(agent: SetupAgent): string {
  return SETUP_AGENT_LABELS[agent]
}

/** `target` is null when the whole host did not answer the check. */
export interface UpdateCheckFailure { target: string | null; message: string }

export function updateCheckFailures(status: Pick<HostUpdateStatus, 'check' | 'providers'>): UpdateCheckFailure[] {
  const checks = [
    { target: 'Solus', check: status.check },
    ...status.providers.map((provider) => ({ target: setupAgentLabel(provider.agent), check: provider.check })),
  ]
  return checks.flatMap(({ target, check }) => {
    const message = updateCheckError(check)
    return message === null ? [] : [{ target, message }]
  })
}

export function uncheckedUpdatesText(hosts: { host: string; failures: UpdateCheckFailure[] }[]): string | null {
  const names = hosts.flatMap(({ host, failures }) => {
    const targets = failures.flatMap(({ target }) => target ?? [])
    return failures.length ? [targets.length ? `${host} (${targets.join(', ')})` : host] : []
  })
  return names.length ? `Could not check for updates: ${names.join(', ')}` : null
}
