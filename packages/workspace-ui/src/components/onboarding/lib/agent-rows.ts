import type { SeatConnectStartResult } from '@solus/contracts/seats'
import type { SetupAgent } from '@solus/contracts/types'
import type { ProviderRow } from '../../servers/lib/host-onboarding'
import type { ProviderMarkId } from '../../insights/lib/provider'

/**
 * What the Agents step shows at the end of one provider's row: a status as an
 * icon alone, or the action that moves it on. A status's `text` is for a screen
 * reader only; the row never shows a word such as "Connected" or "Ready".
 * - `ready`: a check in the success tone.
 * - `waiting`: a clock; the browser or a code is awaited.
 * - `busy`: a spinner; an install, a check, or a sign-in runs.
 * - `action`: a button (`row.run`).
 */
export type AgentRowTrailing =
  | { kind: 'ready' | 'waiting' | 'busy'; text: string }
  | { kind: 'action'; text: string }

export interface AgentRowView {
  detail: string
  trailing: AgentRowTrailing
}

export interface AgentRowInput {
  row: ProviderRow
  /** The relayed login waiting on the browser, if any. */
  verification: SeatConnectStartResult | undefined
  machineNoun: string
}

/**
 * One provider's row in the Agents step: the host's own login (decision 7), on
 * a cloud machine too. A host that is not signed in offers its own sign-in.
 */
export function agentRow(input: AgentRowInput): AgentRowView {
  const { row, verification, machineNoun } = input
  if (verification) {
    return {
      detail: verification.requiresCodeInput ? 'Paste the code the sign-in page shows' : 'Finish signing in on the page that opened',
      trailing: { kind: 'waiting', text: verification.requiresCodeInput ? 'Waiting for your code' : 'Finish in your browser' },
    }
  }
  // The row's state is its icon or its button (Add, Sign in); the line under the name stays empty.
  if (row.state === 'busy') return { detail: '', trailing: { kind: 'busy', text: row.detail } }
  if (row.state !== 'done') return { detail: '', trailing: { kind: 'action', text: row.actionLabel ?? 'Sign in' } }
  return { detail: '', trailing: { kind: 'ready', text: `Signed in on this ${machineNoun}` } }
}

/**
 * Why the cloud flow's Agents step cannot sign in yet: an agent signs in on the
 * machine itself, so the step waits for it. Null when the machine is ready.
 */
export function agentsHostWait(host: { label: string; readiness: string } | null, hasFailed: boolean): string | null {
  if (!host) return 'Choose where your agents run first.'
  if (host.readiness === 'ready') return null
  return hasFailed ? `Solus cannot reach ${host.label}. Fix it in step 1.` : `Waiting for ${host.label} to start…`
}

/** The setup step names an agent by its command; its mark by its backend. */
const PROVIDER_MARKS = { claude: 'claude', codex: 'codex', agy: 'antigravity' } as const satisfies Record<SetupAgent, ProviderMarkId>

export function providerMarkFor(agent: SetupAgent): ProviderMarkId {
  return PROVIDER_MARKS[agent]
}
