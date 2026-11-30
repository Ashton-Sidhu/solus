import type { HostApi } from '@solus/client-core/host-api'
import type { HostEventSubscriber } from '@solus/client-core/host-event-subscriber'
import { classifyPairSecret, normalizeServerUrl } from '@solus/client-core/pairing'
import { otherMachineWay, sshUnreachableReason, sshUserOf, withSshUser, type AddMachineCandidate, type ReachableMachine } from '@solus/client-core/add-machine-candidates'
import { formatCheckCode, type AddMachineAsk, type AddMachineOutcome, type AddMachineWay } from '@solus/contracts/add-machine'
import type { HostRoute } from '@solus/contracts/host-routes'
import type { HostOperatingSystem } from '@solus/contracts/types'
import type { SshAddProgress, SshAddRequest } from '@solus/contracts/remote-machines'
import { isMissingIdentityFile } from '../../hosts/lib/ssh-add'

/**
 * The rules of the phone's Add machine card (docs/plans/add-machine-card.md).
 * The card does the work with the session host's own RPCs (`hostsAddOverSsh`,
 * `hostsPair`), then answers the card with the outcome. A code or a password
 * goes only into the one RPC that uses it; nothing here keeps it.
 */

/** A host this phone knows, as the card reads it. */
export interface KnownMachine {
  hostId: string
  label: string
  routes: readonly HostRoute[]
  isConnected: boolean
  /** This phone holds `host.local.reach` there, so it may make a pairing code. */
  mayReach: boolean
  /** The operating system the host reported, for the row's mark. */
  os?: HostOperatingSystem
}

// A tunnel has no `/pair`, and only the machine that holds a forward dials it.
const PAIRABLE_ROUTES: ReadonlySet<HostRoute['kind']> = new Set(['lan', 'tailnet', 'vpn', 'public'])

/** The address the session host pairs with: the first direct route. */
export function pairAddressOf(routes: readonly HostRoute[]): string | undefined {
  return routes.find((route) => PAIRABLE_ROUTES.has(route.kind))?.url
}

/** The hosts this phone knows, without the session's own host. */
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

/** The way a row offers, as the row shows it. */
export function wayLabel(candidate: Pick<AddMachineCandidate, 'way' | 'minted' | 'sshTarget'>): string {
  if (candidate.minted) return 'From this device'
  if (candidate.way === 'ssh') return 'SSH'
  if (candidate.way === 'approve') return 'Needs approval'
  // The `code` way first joins with no code, then tries SSH where it can; a code only when neither works.
  return candidate.sshTarget ? '' : 'Code if it asks'
}

/** The sheet's row "Other machine…": an SSH target or a Solus address the person types (`otherMachineWay`). */
export const OTHER_MACHINE = 'other-machine'

/**
 * The row the sheet selects before the person picks one. An SSH target from the
 * agent selects the SSH config alias it names, else "Other machine…" with the
 * target filled in.
 */
export function initialChoice(ask: AddMachineAsk, candidates: readonly AddMachineCandidate[]): string {
  const target = ask.sshTarget?.trim()
  if (target) return candidates.find((row) => row.sshTarget === target)?.key ?? OTHER_MACHINE
  return candidates[0]?.key ?? OTHER_MACHINE
}

/** The step of a typed SSH target, or null while the target is empty. */
export function typedSshStep(target: string): AddMachineStep | null {
  const sshTarget = target.trim()
  return sshTarget ? { kind: 'ssh', sshTarget, name: sshTarget } : null
}

/** The step of "Other machine…": an SSH add for an SSH target, else the typed address's step. */
export function otherMachineStep(typed: string, options: { useCode: boolean; useApproval: boolean; mintRefused: ReadonlySet<string> }): AddMachineStep | null {
  return otherMachineWay(typed) === 'ssh' ? typedSshStep(typed) : stepFor(null, { ...options, address: typed })
}

/**
 * The SSH step after a refused join with no code, as a drop on the host map takes
 * it (docs/host-map.md): the row's SSH target, with the session host's own user
 * when the target names none. Null when the person typed or chose a code, when the
 * row has no SSH target, or when the join did not fail.
 */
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

/** On a row that joins first, the person chose SSH: the step is SSH to the row's target. */
export function chosenSshStep(step: AddMachineStep | null, candidate: AddMachineCandidate | null): AddMachineStep | null {
  if (step?.kind !== 'code' || !candidate?.sshTarget || candidate.minted) return step
  return { kind: 'ssh', sshTarget: candidate.sshTarget, name: step.name }
}

/**
 * Why the card falls back to a code: SSH did not connect at all, and the machine
 * has a Solus address. Null when SSH connected and failed later, or when there is
 * no address to fall back to.
 */
export function sshFallbackMessage(step: AddMachineStep | null, candidate: AddMachineCandidate | null, message: string): string | null {
  if (step?.kind !== 'ssh' || !candidate?.url) return null
  const reason = sshUnreachableReason(message)
  return reason ? `SSH could not reach ${withSshUser(step.sshTarget, '')}: ${reason}.` : null
}

/**
 * What one tap of Add does. `code` is a typed code, or with none, a join that
 * the target's network allows; `mint` makes the code on a host this phone reaches.
 */
export type AddMachineStep =
  | { kind: 'ssh'; sshTarget: string; name: string }
  | { kind: 'mint'; serverId: string; url: string; name: string }
  | { kind: 'approve'; url: string; name: string }
  | { kind: 'code'; url: string; name: string }

/**
 * The step for the selected row. `candidate` null is a typed address on
 * "Other machine…". `useCode` is the person's choice to type a code;
 * `useApproval` is their choice to ask the target's owner, the one way that
 * needs somebody at the target, so no row takes it alone. `mintRefused` names
 * the hosts that refused a code from this phone, so the row uses the code way there.
 */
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
    // An SSH row that shares a Solus address can still pair there with a code.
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

/** The way an added machine took, for the card's answer. */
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

/** Why a typed code cannot go to the host, or null when it can. Nothing is sent before this passes. */
export function typedCodeError(value: string): string | null {
  if (!value.trim()) return null
  return classifyPairSecret(value) ? null : 'Enter the 6-digit pairing code, or paste the pair link.'
}

/** The code as `hostsPair` takes it: 6 digits without spaces, or the pair link as pasted. Null when its shape is wrong. */
export function typedCodeValue(value: string): string | null {
  const secret = classifyPairSecret(value)
  if (!secret) return null
  return secret.kind === 'code' ? secret.code : value.trim()
}

/**
 * A fresh check code from a secure random source: the platform's on Hermes,
 * which has no Web Crypto, else Web Crypto. The alphabet has 32 letters, which
 * divide 256, so a byte modulo the alphabet has no bias.
 */
export function makeCheckCode(randomBytes?: (length: number) => Uint8Array): string {
  const bytes = randomBytes ? randomBytes(8) : globalThis.crypto.getRandomValues(new Uint8Array(8))
  let next = 0
  return formatCheckCode((n) => bytes[next++]! % n)
}

/** What the person does on the target while an approval request waits. */
export function approveInstructions(name: string, checkCode: string): string {
  return `Approve it in Solus on ${name}, or run \`solus host approve ${checkCode}\` there.`
}

/** The result of one tap of Add. A `failed` attempt keeps the card open. */
export type AddMachineAttempt =
  | { kind: 'added'; outcome: Extract<AddMachineOutcome, { status: 'added' }>; label: string }
  /** SSH refused the key: the card asks for a password or passphrase and tries again. */
  | { kind: 'needs-auth'; message: string }
  /** Other users can read the identity file, so SSH refuses it. Nothing was sent; the card offers Fix permissions. */
  | { kind: 'key-permissions'; identityFile: string; message: string }
  /**
   * `mintRefused`: the target refused a code from this phone; the row uses the code way next.
   * `field`: the message belongs under that field, such as a missing identity file.
   */
  | { kind: 'failed'; message: string; mintRefused?: string; field?: 'identityFile' }

export interface AddMachineDeps {
  /** The session's host: it runs SSH and pairs. */
  session: Pick<HostApi, 'hostsAddOverSsh' | 'hostsPair'>
  /** A host this phone reaches, to make a code there; null when it is not connected. */
  target: (serverId: string) => Pick<HostApi, 'connectionsGeneratePairToken'> | null
  /** Names the session host's device on a machine added over SSH. */
  deviceLabel: string
}

/** The values one attempt sends. They are given for this attempt only and not kept. */
export interface AddMachineInput {
  /** `ssh`: matches the progress events of this attempt. */
  requestId?: string
  /** `ssh`: a password or key passphrase after `needs-auth`. */
  authSecret?: string
  /** `ssh`: a private key on the session host, as with `ssh -i` (`chosenIdentityFile`). */
  identityFile?: string
  /** `ssh`: the person chose Fix permissions; the host fixes the key first, in the same request. */
  fixIdentityFilePermissions?: boolean
  /** `approve`: the check code the card already shows. */
  checkCode?: string
  /** `code`: the typed code, already checked with `typedCodeValue`. None: a join with no code. */
  code?: string
}

/** Runs one step on the session host. Every refusal becomes a message on the card. */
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
        // With no code, the session host joins where the target's network trusts it; a refusal says a code is needed.
        const listing = await deps.session.hostsPair(input.code ? { url: step.url, code: input.code } : { url: step.url })
        return added(listing.installationId, listing.label)
      }
    }
  } catch (error) {
    return failedWith(error instanceof Error ? error.message : String(error))
  }
}

/** The request of one SSH attempt: the key, its fix, and a secret only when this attempt has them. */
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

/**
 * Fix permissions after `key-permissions`: the same step again, in one request
 * that asks the session host to let only its owner read the key first (chmod 600).
 */
export async function fixKeyThenAdd(deps: AddMachineDeps, step: AddMachineStep, input: AddMachineInput): Promise<AddMachineAttempt> {
  if (step.kind !== 'ssh' || !input.identityFile) return { kind: 'failed', message: 'Choose the identity file again.', field: 'identityFile' }
  return attemptAddMachine(deps, step, { ...input, fixIdentityFilePermissions: true })
}

/** The steps of one SSH add, from the session host. */
export function watchSshProgress(events: HostEventSubscriber, requestId: string, listener: (progress: SshAddProgress) => void): () => void {
  return events.subscribe('host.sshProgress', (progress) => {
    if (progress.requestId === requestId) listener(progress)
  })
}
