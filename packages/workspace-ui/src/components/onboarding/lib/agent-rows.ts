import type { SeatConnectStartResult } from '@solus/contracts/seats'
import type { SetupAgent } from '@solus/contracts/types'
import type { ProviderRow } from '../../servers/lib/host-onboarding'
import type { ProviderMarkId } from '../../insights/lib/provider'

export type AgentRowTrailing =
  | { kind: 'ready' | 'waiting' | 'busy'; text: string }
  | { kind: 'action'; text: string }

export interface AgentRowView {
  detail: string
  trailing: AgentRowTrailing
}

export interface AgentRowInput {
  row: ProviderRow
  verification: SeatConnectStartResult | undefined
  machineNoun: string
}

export function agentRow(input: AgentRowInput): AgentRowView {
  const { row, verification, machineNoun } = input
  if (verification) {
    return {
      detail: verification.requiresCodeInput ? 'Paste the code the sign-in page shows' : 'Finish signing in on the page that opened',
      trailing: { kind: 'waiting', text: verification.requiresCodeInput ? 'Waiting for your code' : 'Finish in your browser' },
    }
  }
  if (row.state === 'busy') return { detail: '', trailing: { kind: 'busy', text: row.detail } }
  if (row.state !== 'done') return { detail: '', trailing: { kind: 'action', text: row.actionLabel ?? 'Sign in' } }
  return { detail: '', trailing: { kind: 'ready', text: `Signed in on this ${machineNoun}` } }
}

export function agentsHostWait(host: { label: string; readiness: string } | null, hasFailed: boolean): string | null {
  if (!host) return 'Choose where your agents run first.'
  if (host.readiness === 'ready') return null
  return hasFailed ? `Solus cannot reach ${host.label}. Fix it in step 1.` : `Waiting for ${host.label} to start…`
}

const PROVIDER_MARKS = { claude: 'claude', codex: 'codex', agy: 'antigravity' } as const satisfies Record<SetupAgent, ProviderMarkId>

export function providerMarkFor(agent: SetupAgent): ProviderMarkId {
  return PROVIDER_MARKS[agent]
}
