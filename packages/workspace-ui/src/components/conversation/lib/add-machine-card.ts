import type { AddMachineWay } from '@solus/contracts/add-machine'
import type { HostPairRequest } from '@solus/contracts/host-pairing'
import type { HostRoute } from '@solus/contracts/host-routes'
import type { SshAddResult } from '@solus/contracts/remote-machines'
import { otherMachineWay, type AddMachineCandidate, type ReachableMachine } from '@solus/client-core/add-machine-candidates'
import { classifyPairSecret, normalizeServerUrl, urlHost } from '@solus/client-core/pairing'
import type { HostOperatingSystem } from '@solus/contracts/types'
import { isMissingIdentityFile } from '../../servers/lib/add-over-ssh'


export const OTHER_MACHINE_KEY = 'other-machine'

export function wayLabel(candidate: Pick<AddMachineCandidate, 'way' | 'minted' | 'sshTarget'>): string {
  if (candidate.minted) return 'From this device'
  switch (candidate.way) {
    case 'ssh': return 'SSH'
    case 'approve': return 'Needs approval'
    case 'code': return candidate.sshTarget ? '' : 'Code if it asks'
  }
}

export type CardField = 'code' | 'password' | 'address' | 'target' | 'identity' | 'general'

export type CardAttempt =
  | { way: 'ssh'; sshTarget: string; identityFile?: string }
  | { way: 'approve'; url: string }
  | { way: 'minted'; url: string; serverId: string }
  | { way: 'code'; url: string; code: string }
  | { way: 'network'; url: string }

export type AttemptBuild = { attempt: CardAttempt } | { error: string; field: CardField }

const NOT_A_CODE = 'Enter the 6-digit code, or paste the pair link. A password does not go here.'
const NO_ADDRESS = 'Enter the address of the machine.'
const NO_SSH_TARGET = 'Enter the SSH target, such as ubuntu@3.91.20.4.'
const NO_OTHER_MACHINE = 'Enter an SSH target, such as ubuntu@3.91.20.4, or an address, such as http://10.10.1.10:4317.'

export function typedAddressUrl(address: string): string {
  const secret = classifyPairSecret(address)
  return secret?.kind === 'link' ? secret.url : normalizeServerUrl(address)
}

export function typedCodeAttempt(url: string | undefined, code: string): AttemptBuild {
  const secret = classifyPairSecret(code)
  if (!secret) return { error: NOT_A_CODE, field: 'code' }
  if (secret.kind === 'link') return { attempt: { way: 'code', url: secret.url, code: code.trim() } }
  if (!url) return { error: NO_ADDRESS, field: 'address' }
  return { attempt: { way: 'code', url, code: secret.code } }
}

function codeOrNetworkAttempt(url: string | undefined, code: string): AttemptBuild {
  if (!code.trim() && url) return { attempt: { way: 'network', url } }
  return typedCodeAttempt(url, code)
}

export function sshTargetAttempt(sshTarget: string, identityFile: string): AttemptBuild {
  const target = sshTarget.trim()
  if (!target) return { error: NO_SSH_TARGET, field: 'target' }
  const key = identityFile.trim()
  return { attempt: key ? { way: 'ssh', sshTarget: target, identityFile: key } : { way: 'ssh', sshTarget: target } }
}

export function candidateAttempt(candidate: AddMachineCandidate, code: string, useCode: boolean, identityFile = '', useApproval = false): AttemptBuild {
  if (useApproval && candidate.url) return { attempt: { way: 'approve', url: candidate.url } }
  if (useCode || (candidate.way === 'code' && !candidate.minted)) return codeOrNetworkAttempt(candidate.url, code)
  if (candidate.way === 'ssh') {
    return candidate.sshTarget ? sshTargetAttempt(candidate.sshTarget, identityFile) : { error: 'This machine has no SSH target.', field: 'general' }
  }
  if (!candidate.url) return { error: NO_ADDRESS, field: 'address' }
  if (candidate.minted && candidate.serverId) return { attempt: { way: 'minted', url: candidate.url, serverId: candidate.serverId } }
  return codeOrNetworkAttempt(candidate.url, code)
}

export function addressAttempt(address: string, code: string, useCode: boolean, useApproval = false): AttemptBuild {
  const trimmed = address.trim()
  const secret = classifyPairSecret(trimmed)
  if (secret?.kind === 'link') return typedCodeAttempt(secret.url, trimmed)
  if (useCode && code.trim()) return typedCodeAttempt(trimmed ? normalizeServerUrl(trimmed) : undefined, code)
  if (!trimmed) return { error: NO_ADDRESS, field: 'address' }
  if (useApproval) return { attempt: { way: 'approve', url: normalizeServerUrl(trimmed) } }
  return codeOrNetworkAttempt(normalizeServerUrl(trimmed), code)
}

export function otherMachineAttempt(typed: string, code: string, useCode: boolean, identityFile: string, useApproval = false): AttemptBuild {
  if (!typed.trim()) return { error: NO_OTHER_MACHINE, field: 'target' }
  return otherMachineWay(typed) === 'ssh' ? sshTargetAttempt(typed, identityFile) : addressAttempt(typed, code, useCode, useApproval)
}

export function attemptField(attempt: CardAttempt, isAddressRow: boolean, hasPassword: boolean, message = ''): CardField {
  if (attempt.way === 'code' || attempt.way === 'network') return 'code'
  if (attempt.way === 'ssh') {
    if (attempt.identityFile && isMissingIdentityFile(message)) return 'identity'
    return hasPassword ? 'password' : 'general'
  }
  return isAddressRow ? 'address' : 'general'
}

export function outcomeWay(attempt: CardAttempt): AddMachineWay {
  return attempt.way === 'minted' || attempt.way === 'network' ? 'code' : attempt.way
}

export function pairRequest(attempt: Extract<CardAttempt, { way: 'approve' | 'code' | 'network' }>, checkCode: string): HostPairRequest {
  switch (attempt.way) {
    case 'approve': return { url: attempt.url, checkCode }
    case 'code': return { url: attempt.url, code: attempt.code }
    case 'network': return { url: attempt.url }
  }
}

export type SshCardOutcome =
  | { kind: 'added'; installationId: string; label: string }
  | { kind: 'ask-password'; message: string }
  | { kind: 'key-permissions'; identityFile: string; message: string }
  | { kind: 'failed'; message: string }

export function sshCardOutcome(result: SshAddResult): SshCardOutcome {
  switch (result.status) {
    case 'forwarded':
      return { kind: 'added', installationId: result.host.installationId, label: result.host.label }
    case 'session':
      return { kind: 'added', installationId: result.installationId, label: result.label }
    case 'needs-auth':
      return { kind: 'ask-password', message: `${result.message} Enter the password for ${result.sshTarget}.` }
    case 'key-permissions':
      return { kind: 'key-permissions', identityFile: result.identityFile, message: result.message }
    case 'needs-target':
      return { kind: 'failed', message: result.message }
  }
}

const LOOPBACK = /^(127\.|localhost$|\[?::1\]?$)/i

export function sessionHostDialUrl(routes: readonly HostRoute[], sessionHostId: string): string | undefined {
  for (const route of routes) {
    if (route.kind === 'forwarded') {
      if (route.viaHostId === sessionHostId) return route.url
      continue
    }
    try {
      if (!LOOPBACK.test(new URL(route.url).hostname)) return route.url
    } catch {
      continue
    }
  }
  return undefined
}

export interface KnownMachine {
  id: string
  label: string
  routes: readonly HostRoute[]
  principal?: string
  os?: HostOperatingSystem
}

export function reachableMachines(machines: readonly KnownMachine[], sessionHostId: string): ReachableMachine[] {
  return machines
    .filter((machine) => machine.id !== sessionHostId)
    .map((machine) => {
      const reachable: ReachableMachine = {
        serverId: machine.id,
        label: machine.label,
        url: sessionHostDialUrl(machine.routes, sessionHostId),
        canMint: machine.principal === 'local-owner' || machine.principal === 'remote-owner',
      }
      if (machine.os) reachable.os = machine.os
      return reachable
    })
}

export function approveSteps(targetName: string, checkCode: string): string {
  return `Approve it in Solus on ${targetName}, or run \`solus host approve ${checkCode}\` there.`
}

export function targetName(candidate: Pick<AddMachineCandidate, 'label'> | null, address: string): string {
  if (candidate) return candidate.label
  const url = typedAddressUrl(address)
  return url ? urlHost(url) : 'the other machine'
}

export function nextIndex(current: number, count: number, key: 'ArrowUp' | 'ArrowDown'): number {
  if (count === 0) return 0
  return key === 'ArrowDown' ? (current + 1) % count : (current - 1 + count) % count
}
