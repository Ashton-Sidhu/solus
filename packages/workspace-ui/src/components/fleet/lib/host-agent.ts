import { hostReferenceMarkdown, type HostReference } from '@solus/contracts/host-link'
import { attentionKindOf, hostKindLabel, type AttentionKind, type FleetMachine } from './fleet-model'


export type HostAsk = AttentionKind | 'stopped' | 'check'

export function hostAskOf(machine: FleetMachine): HostAsk {
  return attentionKindOf(machine) ?? (machine.state === 'stopped' ? 'stopped' : 'check')
}

export function hostToAskOn(machines: readonly FleetMachine[], deviceServerId: string | undefined): string | undefined {
  const [machine] = machines
  const answers = machine !== undefined && machines.length === 1 && (machine.state === 'running' || machine.state === 'idle')
  return answers ? machine.serverId : deviceServerId
}

export function hostReferenceOf(machine: FleetMachine): HostReference {
  const answers = machine.state === 'running' || machine.state === 'idle'
  return {
    serverId: machine.installationId ?? machine.serverId,
    label: machine.label,
    route: hostKindLabel(machine),
    system: machine.os,
    address: machine.address ?? undefined,
    state: answers ? 'online' : machine.state,
  }
}

export function hostAgentPrompt(machines: readonly FleetMachine[], ask: HostAsk): string {
  const chips = machines.map((machine) => hostReferenceMarkdown(hostReferenceOf(machine)))
  const names = chips.length === 1 ? `the host ${chips[0]}` : `these hosts: ${chips.join(', ')}`
  const request = {
    unreachable: `Solus cannot reach ${names}. Find out why, and restore the connection if you can. Tell me what you find before you change anything.`,
    reconnecting: `Solus loses its connection to ${names} again and again. Find out why, and make the connection stable if you can. Tell me what you find before you change anything.`,
    update: `Update Solus to the newest version on ${names}. Then confirm that Solus runs.`,
    stopped: `Solus shows ${names} as stopped. Find out why, and tell me how to start it again.`,
    check: `Check ${names}: the load, the disk, the Solus version, and anything that needs attention. Report what you find.`,
  } satisfies Record<HostAsk, string>
  return request[ask]
}
