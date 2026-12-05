import type { HostApi } from '@solus/client-core/host-api'
import type { HostEventSubscriber } from '@solus/client-core/host-event-subscriber'
import { classifyPairSecret, normalizeServerUrl } from '@solus/client-core/pairing'
import { otherMachineWay, sshUnreachableReason, sshUserOf, withSshUser, type AddMachineCandidate, type ReachableMachine } from '@solus/client-core/add-machine-candidates'
import { formatCheckCode, type AddMachineAsk, type AddMachineOutcome, type AddMachineWay } from '@solus/contracts/add-machine'
import type { HostRoute } from '@solus/contracts/host-routes'
import type { HostOperatingSystem } from '@solus/contracts/types'
import type { SshAddProgress, SshAddRequest } from '@solus/contracts/remote-machines'
import { isMissingIdentityFile } from '../../hosts/lib/ssh-add'


export interface KnownMachine {
  hostId: string
  label: string
  routes: readonly HostRoute[]
  isConnected: boolean
  mayReach: boolean
  os?: HostOperatingSystem
}

const PAIRABLE_ROUTES: ReadonlySet<HostRoute['kind']> = new Set(['lan', 'tailnet', 'vpn', 'public'])

export function pairAddressOf(routes: readonly HostRoute[]): string | undefined {
  return routes.find((route) => PAIRABLE_ROUTES.has(route.kind))?.url
}

export function reachableMachines(known: readonly KnownMachine[], sessionHostId: string): ReachableMachine[] {
  return known
    .filter((machine) => machine.hostId !== sessionHostId)
    .map((machine) => {
      const reachable: ReachableMachine = {
        serverId: machine.hostId,
        label: machine.label,
        url: pairAddressOf(machine.routes),
        canMint: machine.isConnected && machine.mayReach,
      }
      if (machine.os) reachable.os = machine.os
      return reachable
    })
}

export function wayLabel(candidate: Pick<AddMachineCandidate, 'way' | 'minted' | 'sshTarget'>): string {
  if (candidate.minted) return 'From this device'
  if (candidate.way === 'ssh') return 'SSH'
  if (candidate.way === 'approve') return 'Needs approval'
  return candidate.sshTarget ? '' : 'Code if it asks'
}

export const OTHER_MACHINE = 'other-machine'

export function initialChoice(ask: AddMachineAsk, candidates: readonly AddMachineCandidate[]): string {
  const target = ask.sshTarget?.trim()
  if (target) return candidates.find((row) => row.sshTarget === target)?.key ?? OTHER_MACHINE
  return candidates[0]?.key ?? OTHER_MACHINE
}

export function typedSshStep(target: string): AddMachineStep | null {
  const sshTarget = target.trim()
  return sshTarget ? { kind: 'ssh', sshTarget, name: sshTarget } : null
}

export function otherMachineStep(typed: string, options: { useCode: boolean; useApproval: boolean; mintRefused: ReadonlySet<string> }): AddMachineStep | null {
  return otherMachineWay(typed) === 'ssh' ? typedSshStep(typed) : stepFor(null, { ...options, address: typed })
}

export function sshAfterJoinStep(
  step: AddMachineStep,
  attempt: AddMachineAttempt,
  candidate: AddMachineCandidate | null,
  options: { typedCode: boolean; useCode: boolean; hostUser: string },
): AddMachineStep | null {
  if (step.kind !== 'code' || attempt.kind !== 'failed' || options.typedCode || options.useCode) return null
  const target = candidate && !candidate.minted ? candidate.sshTarget : undefined
  if (!target) return null
  return { kind: 'ssh', sshTarget: withSshUser(target, sshUserOf(target) || options.hostUser), name: step.name }
}

export function chosenSshStep(step: AddMachineStep | null, candidate: AddMachineCandidate | null): AddMachineStep | null {
  if (step?.kind !== 'code' || !candidate?.sshTarget || candidate.minted) return step
  return { kind: 'ssh', sshTarget: candidate.sshTarget, name: step.name }
}

export function sshFallbackMessage(step: AddMachineStep | null, candidate: AddMachineCandidate | null, message: string): string | null {
  if (step?.kind !== 'ssh' || !candidate?.url) return null
  const reason = sshUnreachableReason(message)
  return reason ? `SSH could not reach ${withSshUser(step.sshTarget, '')}: ${reason}.` : null
}

export type AddMachineStep =
  | { kind: 'ssh'; sshTarget: string; name: string }
  | { kind: 'mint'; serverId: string; url: string; name: string }
  | { kind: 'approve'; url: string; name: string }
  | { kind: 'code'; url: string; name: string }

export function stepFor(
  candidate: AddMachineCandidate | null,
  options: { address: string; useCode: boolean; useApproval: boolean; mintRefused: ReadonlySet<string> },
): AddMachineStep | null {
  if (!candidate) {
    const url = normalizeServerUrl(options.address)
    if (!url) return null
    const name = hostOf(url)
    return options.useApproval ? { kind: 'approve', url, name } : { kind: 'code', url, name }
  }
  const name = candidate.label
  if (candidate.way === 'ssh' && candidate.sshTarget) {
    return options.useCode && candidate.url ? { kind: 'code', url: candidate.url, name } : { kind: 'ssh', sshTarget: candidate.sshTarget, name }
  }
  if (!candidate.url) return null
  if (options.useApproval) return { kind: 'approve', url: candidate.url, name }
  if (options.useCode) return { kind: 'code', url: candidate.url, name }
  if (candidate.minted && candidate.serverId && !options.mintRefused.has(candidate.serverId)) {
    return { kind: 'mint', serverId: candidate.serverId, url: candidate.url, name }
  }
  return { kind: 'code', url: candidate.url, name }
}

function wayOf(step: AddMachineStep): AddMachineWay {
  return step.kind === 'ssh' ? 'ssh' : step.kind === 'approve' ? 'approve' : 'code'
}

function hostOf(url: string): string {
  try {
    return new URL(url).host
  } catch {
    return url
  }
}

export function typedCodeError(value: string): string | null {
  if (!value.trim()) return null
  return classifyPairSecret(value) ? null : 'Enter the 6-digit pairing code, or paste the pair link.'
}

export function typedCodeValue(value: string): string | null {
  const secret = classifyPairSecret(value)
  if (!secret) return null
  return secret.kind === 'code' ? secret.code : value.trim()
}

export function makeCheckCode(randomBytes?: (length: number) => Uint8Array): string {
  const bytes = randomBytes ? randomBytes(8) : globalThis.crypto.getRandomValues(new Uint8Array(8))
  let next = 0
  return formatCheckCode((n) => bytes[next++]! % n)
}

export function approveInstructions(name: string, checkCode: string): string {
  return `Approve it in Solus on ${name}, or run \`solus host approve ${checkCode}\` there.`
}

export type AddMachineAttempt =
  | { kind: 'added'; outcome: Extract<AddMachineOutcome, { status: 'added' }>; label: string }
  | { kind: 'needs-auth'; message: string }
  | { kind: 'key-permissions'; identityFile: string; message: string }
  | { kind: 'failed'; message: string; mintRefused?: string; field?: 'identityFile' }

export interface AddMachineDeps {
  session: Pick<HostApi, 'hostsAddOverSsh' | 'hostsPair'>
  target: (serverId: string) => Pick<HostApi, 'connectionsGeneratePairToken'> | null
  deviceLabel: string
}

export interface AddMachineInput {
  requestId?: string
  authSecret?: string
  identityFile?: string
  fixIdentityFilePermissions?: boolean
  checkCode?: string
  code?: string
}

export async function attemptAddMachine(deps: AddMachineDeps, step: AddMachineStep, input: AddMachineInput): Promise<AddMachineAttempt> {
  const added = (installationId: string, label: string): AddMachineAttempt => ({
    kind: 'added',
    outcome: { status: 'added', installationId, way: wayOf(step) },
    label,
  })
  try {
    switch (step.kind) {
      case 'ssh': {
        if (!input.requestId) return { kind: 'failed', message: 'The SSH add has no request id.' }
        const result = await deps.session.hostsAddOverSsh(sshRequestOf(step.sshTarget, input.requestId, deps.deviceLabel, input))
        if (result.status === 'needs-auth') return { kind: 'needs-auth', message: result.message }
        if (result.status === 'key-permissions') return { kind: 'key-permissions', identityFile: result.identityFile, message: result.message }
        if (result.status === 'needs-target') return { kind: 'failed', message: result.message }
        if (result.status === 'forwarded') return added(result.host.installationId, result.host.label)
        return added(result.installationId, result.label)
      }
      case 'mint': {
        const target = deps.target(step.serverId)
        if (!target) return { kind: 'failed', message: `This device cannot reach ${step.name} now. Add again to join with no code, or enter its code.`, mintRefused: step.serverId }
        let code: string
        try {
          code = (await target.connectionsGeneratePairToken()).code
        } catch (error) {
          const reason = error instanceof Error ? error.message : String(error)
          return { kind: 'failed', message: `${step.name} did not make a code for this device: ${reason}. Add again to join with no code, or enter its code.`, mintRefused: step.serverId }
        }
        const listing = await deps.session.hostsPair({ url: step.url, code })
        return added(listing.installationId, listing.label)
      }
      case 'approve': {
        if (!input.checkCode) return { kind: 'failed', message: 'The approval request has no check code.' }
        const listing = await deps.session.hostsPair({ url: step.url, checkCode: input.checkCode })
        return added(listing.installationId, listing.label)
      }
      case 'code': {
        const listing = await deps.session.hostsPair(input.code ? { url: step.url, code: input.code } : { url: step.url })
        return added(listing.installationId, listing.label)
      }
    }
  } catch (error) {
    return failedWith(error instanceof Error ? error.message : String(error))
  }
}

function sshRequestOf(sshTarget: string, requestId: string, deviceLabel: string, input: AddMachineInput): SshAddRequest {
  const request: SshAddRequest = { sshTarget, requestId, deviceLabel }
  if (input.identityFile) request.identityFile = input.identityFile
  if (input.identityFile && input.fixIdentityFilePermissions) request.fixIdentityFilePermissions = true
  if (input.authSecret) request.authSecret = input.authSecret
  return request
}

function failedWith(message: string): Extract<AddMachineAttempt, { kind: 'failed' }> {
  return isMissingIdentityFile(message) ? { kind: 'failed', message, field: 'identityFile' } : { kind: 'failed', message }
}

export async function fixKeyThenAdd(deps: AddMachineDeps, step: AddMachineStep, input: AddMachineInput): Promise<AddMachineAttempt> {
  if (step.kind !== 'ssh' || !input.identityFile) return { kind: 'failed', message: 'Choose the identity file again.', field: 'identityFile' }
  return attemptAddMachine(deps, step, { ...input, fixIdentityFilePermissions: true })
}

export function watchSshProgress(events: HostEventSubscriber, requestId: string, listener: (progress: SshAddProgress) => void): () => void {
  return events.subscribe('host.sshProgress', (progress) => {
    if (progress.requestId === requestId) listener(progress)
  })
}
