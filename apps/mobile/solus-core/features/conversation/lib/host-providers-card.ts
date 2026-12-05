import type { HostProvidersAsk } from '@solus/contracts/add-machine'
import type { SeatConnectStartResult } from '@solus/contracts/seats'
import { SETUP_AGENT_LABELS, type SetupAgent } from '@solus/contracts/types'


export function cardTitle(ask: HostProvidersAsk): string {
  return `Sign in to ${SETUP_AGENT_LABELS[ask.provider]} on ${ask.hostName}`
}

export const PROVIDER_ICON_IDS = { claude: 'claudeAgent', codex: 'codex', agy: 'antigravity' } as const satisfies Record<SetupAgent, string>

export type SignInPhase =
  | { kind: 'idle' }
  | { kind: 'starting' }
  | { kind: 'browser'; verification: SeatConnectStartResult }
  | { kind: 'sending'; verification: SeatConnectStartResult }
  | { kind: 'finishing' }

export function pastePrompt(verification: SeatConnectStartResult): string | null {
  if (!verification.requiresCodeInput) return null
  return verification.input === 'redirect-url' ? 'Paste the address of the last page' : 'Paste the code from the sign-in page'
}
