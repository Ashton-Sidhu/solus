import type { SeatConnectStartResult } from '@solus/contracts/seats'
import type { SetupAgent } from '@solus/contracts/types'
import type { ProviderRow } from '../../servers/lib/host-onboarding'
import type { ProviderMarkId } from '../../insights/lib/provider'
import type { CloudSeatSignIn } from '../../../contexts/seats/cloud-agent-seats.store.svelte'

/**
 * What the Agents step shows at the end of one provider's row: a status as an
 * icon alone, or the action that moves it on. A status's `text` is for a screen
 * reader only; the row never shows a word such as "Connected" or "Ready".
 * - `ready`, `synced`: a check in the success tone (`synced`: the account's
 *   login, in the cloud flow).
 * - `waiting`: a clock; the browser or a code is awaited.
 * - `busy`: a spinner; an install, a check, or a sign-in runs.
 * - `action`: a button (`row.run`).
 */
export type AgentRowTrailing =
  | { kind: 'ready' | 'synced' | 'waiting' | 'busy'; text: string }
  | { kind: 'action'; text: string }

/**
 * One agent's row in the cloud flow, where it signs in on this page: a spinner while
 * it checks or signs in, a check once the account has the login, and no words for
 * either (the person watches the row change in place).
 */
export function cloudAgentTrailing(connected: boolean | null, signIn: CloudSeatSignIn | undefined): AgentRowTrailing {
  if (signIn?.step === 'starting' || signIn?.step === 'waiting') return { kind: 'busy', text: 'Signing in' }
  if (connected === null) return { kind: 'busy', text: 'Checking' }
  if (connected) return { kind: 'synced', text: 'Connected' }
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
  // The row's state is its icon or its button (Add, Sign in); the line under the name stays empty.
  if (row.state === 'busy') return { detail: '', trailing: { kind: 'busy', text: row.detail } }
  if (row.state !== 'done') return { detail: '', trailing: { kind: 'action', text: row.actionLabel ?? 'Sign in' } }
  return { detail: '', trailing: { kind: 'ready', text: `Signed in on this ${machineNoun}` } }
}

/** The setup step names an agent by its command; its mark by its backend. */
const PROVIDER_MARKS = { claude: 'claude', codex: 'codex', agy: 'antigravity' } as const satisfies Record<SetupAgent, ProviderMarkId>

export function providerMarkFor(agent: SetupAgent): ProviderMarkId {
  return PROVIDER_MARKS[agent]
}
