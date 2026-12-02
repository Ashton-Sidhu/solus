import type { SeatConnectStartResult } from '@solus/contracts/seats'
import type { SetupAgent } from '@solus/contracts/types'
import type { ProviderRow } from '../../servers/lib/host-onboarding'
import type { ProviderMarkId } from '../../insights/lib/provider'
import type { CloudSeatSignIn } from '../../../contexts/seats/cloud-agent-seats.store.svelte'

/**
 * What the Agents step shows at the end of one provider's row: a quiet status,
 * or the action that moves it on.
 * - `ready`, `synced`: a check in the success tone (`synced`: the account's
 *   login, in the cloud flow).
 * - `waiting`: a clock; the browser or a code is awaited.
 * - `busy`: an install or a check runs.
 * - `action`: a button (`row.run`).
 */
export type AgentRowTrailing =
  /** `iconOnly`: the row shows the mark alone, and the text only to a screen reader. */
  | { kind: 'ready' | 'synced' | 'waiting' | 'busy'; text: string; iconOnly?: boolean }
  | { kind: 'action'; text: string }

/**
 * One agent's row in the cloud flow, where it signs in on this page: a spinner while
 * it checks or signs in, a check once the account has the login, and no words for
 * either (the person watches the row change in place).
 */
export function cloudAgentTrailing(connected: boolean | null, signIn: CloudSeatSignIn | undefined): AgentRowTrailing {
  if (signIn?.step === 'starting' || signIn?.step === 'waiting') return { kind: 'busy', text: 'Signing in', iconOnly: true }
  if (connected === null) return { kind: 'busy', text: 'Checking', iconOnly: true }
  if (connected) return { kind: 'synced', text: 'Connected', iconOnly: true }
  return { kind: 'action', text: signIn?.step === 'failed' ? 'Try again' : 'Sign in' }
}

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
 * One provider's row in the desktop and paired Agents step: the host's own
 * login (decision 7). A host that is not signed in offers its own sign-in.
 */
export function agentRow(input: AgentRowInput): AgentRowView {
  const { row, verification, machineNoun } = input
  if (verification) {
    return {
      detail: verification.requiresCodeInput ? 'Paste the code the sign-in page shows' : 'Finish signing in on the page that opened',
      trailing: { kind: 'waiting', text: verification.requiresCodeInput ? 'Waiting for your code' : 'Finish in your browser' },
    }
  }
  if (row.state === 'busy') return { detail: row.detail, trailing: { kind: 'busy', text: row.detail } }
  if (row.state !== 'done') {
    return { detail: row.detail, trailing: { kind: 'action', text: row.actionLabel ?? 'Sign in' } }
  }
  return { detail: `Signed in on this ${machineNoun}`, trailing: { kind: 'ready', text: 'Ready' } }
}

/** The setup step names an agent by its command; its mark by its backend. */
const PROVIDER_MARKS = { claude: 'claude', codex: 'codex', agy: 'antigravity' } as const satisfies Record<SetupAgent, ProviderMarkId>

export function providerMarkFor(agent: SetupAgent): ProviderMarkId {
  return PROVIDER_MARKS[agent]
}
