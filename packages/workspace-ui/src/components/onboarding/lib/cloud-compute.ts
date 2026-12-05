import { isWaitingForHost, type HostReadiness } from '@solus/client-core/host-readiness'
import { awaitsManagedCompute, hostInOrganization, type KnownHostUplink } from '@solus/client-core/known-host'
import { generateMachineName } from '@solus/contracts/machine-name'
import {
  type ManagedHostCatalog,
  type ManagedHostSize,
  type ManagedHostSpecRequest,
  type HostRules,
} from '@solus/contracts/uplink'
import { managedHostStateLabel } from '../../servers/lib/managed-host'
import { operatingSystemName } from '../../servers/lib/pairing-bridge'
import type { HostOperatingSystem } from '@solus/contracts/types'
import type { StepRailState } from '../../steps/lib/step-rail'


export interface ComputeHost {
  id: string
  label: string
  readiness: HostReadiness
  uplink?: KnownHostUplink
}

export interface ComputeChoices<T extends ComputeHost> {
  cloudHost: T | null
  ownMachines: T[]
  sharedMachines: T[]
}

export function computeChoices<T extends ComputeHost>(
  servers: readonly T[],
  account: { userId: string; activeOrganizationId: string | null },
): ComputeChoices<T> {
  const cloudHost = servers.find((server) =>
    server.uplink?.kind === 'cloud' && hostInOrganization(server.uplink, account.activeOrganizationId)) ?? null
  const personal = servers.filter((server) => server.uplink?.kind !== 'cloud')
  const isOwn = (server: T) => !server.uplink?.ownerUserId || server.uplink.ownerUserId === account.userId
  return {
    cloudHost,
    ownMachines: personal.filter(isOwn),
    sharedMachines: personal.filter((server) => !isOwn(server)),
  }
}

export function defaultComputeHost<T extends ComputeHost>(choices: ComputeChoices<T>): T | null {
  const online = (server: T) => server.readiness === 'ready'
  const { cloudHost } = choices
  if (cloudHost && (online(cloudHost) || awaitsManagedCompute(cloudHost.uplink))) return cloudHost
  return choices.ownMachines.find(online) ?? choices.sharedMachines.find(online) ?? cloudHost
}

export interface HostGroup<T extends ComputeHost> {
  id: 'organization' | 'own' | 'shared'
  label: string
  hosts: T[]
}

export const SHOWN_HOSTS_PER_GROUP = 3

export function usableHostGroups<T extends ComputeHost>(choices: ComputeChoices<T>, query = ''): HostGroup<T>[] {
  const text = query.trim().toLowerCase()
  const matches = (host: T) => !text || host.label.toLowerCase().includes(text)
  const answers = (host: T) => host.readiness === 'ready'
  const { cloudHost } = choices
  const groups: HostGroup<T>[] = [
    {
      id: 'organization',
      label: 'Your organization',
      hosts: cloudHost && (answers(cloudHost) || awaitsManagedCompute(cloudHost.uplink)) ? [cloudHost] : [],
    },
    { id: 'own', label: 'Your computers', hosts: choices.ownMachines.filter(answers) },
    { id: 'shared', label: 'Shared with you', hosts: choices.sharedMachines.filter(answers) },
  ]
  return groups
    .map((group) => ({ ...group, hosts: group.hosts.filter(matches) }))
    .filter((group) => group.hosts.length > 0)
}

export function hostChoiceDetail(host: ComputeHost & { os?: HostOperatingSystem }, group: HostGroup<ComputeHost>['id']): string {
  if (group === 'organization') return host.readiness === 'ready' ? 'Your organization’s cloud host' : 'Your organization’s cloud host · it starts when you continue'
  const system = host.os ? `${operatingSystemName(host.os)} · ` : ''
  if (group === 'own') return `${system}your computer`
  return host.uplink?.ownerName ? `${system}shared by ${host.uplink.ownerName}` : `${system}shared with your organization`
}

export function hostStateOf(host: ComputeHost): 'online' | 'starting' | 'stopped' | 'unreachable' {
  const managed = host.uplink?.managedState
  if (host.uplink?.hasManagedCompute && managed && managed !== 'ready') {
    if (managed === 'failed') return 'unreachable'
    return managed === 'stopped' || managed === 'stopping' ? 'stopped' : 'starting'
  }
  return host.readiness === 'ready' ? 'online' : 'unreachable'
}

export function reachability(server: ComputeHost): string {
  const state = managedHostStateLabel(server.uplink)
  if (state) return state
  if (server.readiness === 'ready') return 'Ready'
  return isWaitingForHost(server.readiness) ? 'Connecting…' : 'Can’t reach it'
}

export function machineStepProgress(input: {
  host: ComputeHost | null
  isBusy: boolean
  hasError: boolean
}): 'working' | 'failed' | 'settled' {
  if (input.host?.readiness === 'ready') return 'settled'
  if (input.hasError || input.host?.uplink?.managedState === 'failed') return 'failed'
  if (input.isBusy || input.host) return 'working'
  return 'settled'
}

export interface HostStartStep {
  title: string
  state: StepRailState
}

export function cloudHostStartSteps(input: {
  host: ComputeHost | null
  isCreating: boolean
  wasCreated: boolean
  hasError: boolean
  connectLabel?: string
}): HostStartStep[] | null {
  const { host } = input
  if (!input.isCreating && (!host?.uplink?.hasManagedCompute || host.readiness === 'ready')) return null
  const state = host?.uplink?.managedState
  if (state === 'deleting') return null
  const isNew = input.isCreating || input.wasCreated
  const titles = [
    isNew ? 'Create the machine' : 'Start the machine',
    isNew ? 'Install and start Solus' : 'Start Solus',
    input.connectLabel ?? 'Connect this browser',
  ]
  const at = input.isCreating || !host ? 0
    : state === 'starting' || state === 'failed' ? 1
    : state === 'ready' || state === undefined ? 2
    : 0
  const failed = input.hasError || state === 'failed'
  return titles.map((title, index) => ({
    title,
    state: index < at ? 'done' : index > at ? 'next' : failed ? 'failed' : 'current',
  }))
}

export function activeCloudHostStartSteps(input: {
  host: ComputeHost | null
  isCreating: boolean
  isStarting: boolean
  wasCreated: boolean
  hasError: boolean
  connectLabel?: string
}): HostStartStep[] | null {
  const { host } = input
  if (input.isCreating) {
    return cloudHostStartSteps({
      host,
      isCreating: true,
      wasCreated: true,
      hasError: input.hasError,
      connectLabel: input.connectLabel,
    })
  }
  if (!host?.uplink?.hasManagedCompute || host.readiness === 'ready') return null
  const state = host.uplink.managedState
  if (state === 'deleting' || state === 'stopping') return null
  if (state === 'stopped' && !input.isStarting) return null
  if (state === 'ready' && !input.wasCreated && !input.isStarting) return null
  return cloudHostStartSteps({
    host,
    isCreating: false,
    wasCreated: input.wasCreated,
    hasError: input.hasError,
    connectLabel: input.connectLabel,
  })
}

export function createHostFailureMessage(code: string | null, message: string | null): string {
  switch (code) {
    case null:
      return 'Solus Cloud did not answer. Check your connection and try again.'
    case 'managed_hosts_not_configured':
      return 'Cloud hosts are not available for this organization yet.'
    case 'not_a_member':
    case 'organization_not_found':
      return 'You are not a member of this organization. Switch organization and try again.'
    case 'rate_limited':
      return 'Too many tries. Wait a minute and try again.'
    default:
      return `Solus Cloud did not create the host (${message ? `${code}: ${message}` : code}). Try again, or create it on the Hosts page.`
  }
}

export interface MachineOrganization {
  mayCreateManagedHost: boolean
  hostRules?: Pick<HostRules, 'allowsCloudHosts'>
}

export function offersCloudMachine<T extends ComputeHost>(
  choices: ComputeChoices<T>,
  organization: MachineOrganization | null,
  catalog: ManagedHostCatalog | undefined,
): boolean {
  const allowsCloud = organization?.hostRules?.allowsCloudHosts !== false
  const canMake = !!organization?.mayCreateManagedHost && (catalog?.sizes.length ?? 0) > 0
  return allowsCloud && (!!choices.cloudHost || canMake)
}

export function sizeSummary(size: ManagedHostSize): string {
  return size.cpus && size.memoryGb ? `${size.cpus} CPU · ${size.memoryGb} GB` : size.detail
}

export function defaultSize(catalog: ManagedHostCatalog | undefined): ManagedHostSize | null {
  if (!catalog) return null
  return catalog.sizes.find((size) => size.id === catalog.defaultSize) ?? catalog.sizes[0] ?? null
}

export interface NewCloudHostForm {
  name: string
  size: ManagedHostSize | null
  idleTimeoutMinutes?: number
}

export type NewCloudHostRequest =
  | { ok: true; label: string; spec: ManagedHostSpecRequest }
  | { ok: false; error: string }

export function newCloudHostRequest(
  form: NewCloudHostForm,
  options?: { defaultName?: string; avoid?: Iterable<string> },
): NewCloudHostRequest {
  const spec: ManagedHostSpecRequest = {}
  if (form.size) spec.size = form.size.id
  if (form.idleTimeoutMinutes !== undefined) spec.idleTimeoutMinutes = form.idleTimeoutMinutes
  const fallback = options?.defaultName?.trim() || generateMachineName({ avoid: options?.avoid })
  return { ok: true, label: form.name.trim() || fallback, spec }
}
