import type { FoundHost } from '@solus/client-core/host-join'

export interface CloudCopyMachine {
  id: string
  name: string
}

export interface CloudMachine extends CloudCopyMachine {
  organizationId: string
  organizationName: string
  isReady: boolean
  ownsSession: boolean
}

export interface CloudMachineCandidate {
  id: string
  name: string
  isReady: boolean
  canStart: boolean
  organizations: readonly { id: string; name: string; isReachable: boolean }[]
}

export type CloudCopyOffer =
  | { kind: 'connect'; hostId: string; name: string }
  | { kind: 'not-shared'; name: string }
  | { kind: 'continue'; machine: CloudCopyMachine }
  | { kind: 'move'; machine: CloudMachine }
  | { kind: 'add-machine' }

export function cloudCopyOffer(found: FoundHost | null, readyMachine: CloudCopyMachine | null, cloudMachine: CloudMachine | null): CloudCopyOffer {
  if (found?.isReachable) return { kind: 'connect', hostId: found.hostId, name: found.label }
  if (readyMachine) return { kind: 'continue', machine: readyMachine }
  if (cloudMachine) return { kind: 'move', machine: cloudMachine }
  if (found) return { kind: 'not-shared', name: found.label }
  return { kind: 'add-machine' }
}

export function cloudCopyMessage(offer: CloudCopyOffer): string {
  switch (offer.kind) {
    case 'connect': return `This session ran on ${offer.name}. Connect it to continue.`
    case 'not-shared': return `This session ran on ${offer.name}. To continue here, open Settings → Sharing & access on that computer and turn on Share this computer's address.`
    case 'continue': return `Continue this session on ${offer.machine.name}.`
    case 'move': return offer.machine.ownsSession
      ? `Continue this session on ${offer.machine.name}.`
      : `Move this session to ${offer.machine.organizationName} to continue it on ${offer.machine.name}.`
    case 'add-machine': return 'Connect a machine to continue this session.'
  }
}

export function cloudMachineFor(
  candidates: readonly CloudMachineCandidate[],
  sessionOrganizationId: string | null,
  activeOrganizationId: string | null,
): CloudMachine | null {
  let best: { machine: CloudMachine; rank: number } | null = null
  for (const candidate of candidates) {
    if (!candidate.isReady && !candidate.canStart) continue
    for (const organization of candidate.organizations) {
      const ownsSession = organization.id === sessionOrganizationId
      if (!organization.isReachable || (sessionOrganizationId && !ownsSession)) continue
      const rank = (organization.id === activeOrganizationId ? 2 : 0) + (candidate.isReady ? 1 : 0)
      if (best && best.rank >= rank) continue
      best = {
        rank,
        machine: {
          id: candidate.id,
          name: candidate.name,
          organizationId: organization.id,
          organizationName: organization.name,
          isReady: candidate.isReady,
          ownsSession,
        },
      }
    }
  }
  return best?.machine ?? null
}

export function cloudMachineActionLabel(machine: CloudMachine): string {
  return machine.isReady ? 'Continue' : 'Start and continue'
}

export function cloudMoveDescription(machine: CloudMachine): string {
  const { name, organizationName } = machine
  return `${name} belongs to ${organizationName}. After the move, ${organizationName} owns this session and its rules apply. The session stays private to you until you share it. You cannot move it back.`
}
