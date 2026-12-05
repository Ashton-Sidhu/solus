import type { SshAddResult } from '@solus/contracts/remote-machines'
import type { PairingPhase } from './pairing-bridge'


export type WslAddOutcome =
  | { kind: 'save-forwarded'; message: string }
  | { kind: 'forwarded-elsewhere'; message: string }
  | { kind: 'failed'; message: string }

export function wslAddOutcome(result: SshAddResult, isThisMachine: boolean, windowsHostName: string): WslAddOutcome {
  if (result.status !== 'forwarded') return { kind: 'failed', message: 'The host did not add the distro.' }
  return isThisMachine
    ? { kind: 'save-forwarded', message: `${result.host.label} is added. Pick it in Run on for work in its Linux files.` }
    : { kind: 'forwarded-elsewhere', message: `${result.host.label} is added. It is reachable only from ${windowsHostName}, which lists it.` }
}

export function wslBridgePhase(phase: 'running' | 'failed' | 'done'): PairingPhase {
  return phase === 'running' ? 'pairing' : phase === 'done' ? 'paired' : 'error'
}
