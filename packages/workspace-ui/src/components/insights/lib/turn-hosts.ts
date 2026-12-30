import type { MetricsTurnHost } from '@solus/contracts/observability-types'
import { allHostsOption, type HostOption } from '../../servers/lib/host-options'
import type { HostRow } from '../../servers/lib/host-row'
import { shortId } from './format'




export interface KnownHost {
  id: string
  label: string
  uplink?: { hostId: string }
}

export function turnHostLabel(
  turn: { hostId: string | null; hostname: string | null },
  hosts: readonly KnownHost[],
  readHostId: string | null,
): string {
  if (turn.hostId === null) {
    return hosts.find((host) => host.id === readHostId)?.label ?? turn.hostname ?? 'This host'
  }
  return hosts.find((host) => host.uplink?.hostId === turn.hostId)?.label ?? turn.hostname ?? shortId(turn.hostId)
}

export function turnHostServerId(hostId: string, hosts: readonly KnownHost[]): string | null {
  return hosts.find((host) => host.uplink?.hostId === hostId)?.id ?? null
}

export interface TurnHostChoice {
  value: string
  hostId: string | null | undefined
  label: string
  row: HostRow | null
  count: number | null
}

const ALL_HOSTS = 'all'
const valueOf = (hostId: string | null): string => hostId === null ? 'this' : `host:${hostId}`

export function turnHostChoices(
  hosts: readonly MetricsTurnHost[],
  rowOf: (host: MetricsTurnHost) => HostRow,
): TurnHostChoice[] {
  return [
    { value: ALL_HOSTS, hostId: undefined, label: 'All hosts', row: null, count: null },
    ...hosts.map((host) => {
      const row = rowOf(host)
      return { value: valueOf(host.hostId), hostId: host.hostId, label: row.label, row, count: host.count }
    }),
  ]
}

export function turnHostValue(hostId: string | null | undefined): string {
  return hostId === undefined ? ALL_HOSTS : valueOf(hostId)
}

export function turnHostOptions(choices: readonly TurnHostChoice[]): HostOption[] {
  return choices.map((choice) => choice.row
    ? { id: choice.value, row: choice.row, count: choice.count }
    : allHostsOption(choice.value, choice.label))
}
