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

/**
 * Where a cloud account's agents can run (docs/plans/cloud-onboarding.md §3.1):
 * the organization's cloud host, the machines this account linked, and machines
 * other members shared with the organization. The workspace service is none of
 * these; callers pass `serversStore.servers`, which never lists it.
 */

export interface ComputeHost {
  id: string
  label: string
  readiness: HostReadiness
  uplink?: KnownHostUplink
}

export interface ComputeChoices<T extends ComputeHost> {
  /** The active organization's cloud host; every member sees it. */
  cloudHost: T | null
  /** Machines this account linked. Visible to others only when shared. */
  ownMachines: T[]
  /** Machines another member shared with the organization. */
  sharedMachines: T[]
}

export function computeChoices<T extends ComputeHost>(
  servers: readonly T[],
  account: { userId: string; activeOrganizationId: string | null },
): ComputeChoices<T> {
  const cloudHost = servers.find((server) =>
    server.uplink?.kind === 'cloud' && hostInOrganization(server.uplink, account.activeOrganizationId)) ?? null
  const personal = servers.filter((server) => server.uplink?.kind !== 'cloud')
  // A machine with no owner on record was paired to this browser directly: it is this person's.
  const isOwn = (server: T) => !server.uplink?.ownerUserId || server.uplink.ownerUserId === account.userId
  return {
    cloudHost,
    ownMachines: personal.filter(isOwn),
    sharedMachines: personal.filter((server) => !isOwn(server)),
  }
}

/**
 * The host the flow starts with chosen: the organization's cloud host when this
 * client reaches it, or when it is still coming up (Continue starts it and waits);
 * else a machine this client reaches — the person's own first; else the cloud host
 * anyway, so an invitee still sees it chosen; else none, and the flow continues
 * without a machine. A cloud host Solus Cloud calls ready but this client cannot
 * reach does not win over a machine that answers.
 */
export function defaultComputeHost<T extends ComputeHost>(choices: ComputeChoices<T>): T | null {
  const online = (server: T) => server.readiness === 'ready'
  const { cloudHost } = choices
  if (cloudHost && (online(cloudHost) || awaitsManagedCompute(cloudHost.uplink))) return cloudHost
  return choices.ownMachines.find(online) ?? choices.sharedMachines.find(online) ?? cloudHost
}

/** One group of step 1's host list (decision 5), in the order the list shows them. */
export interface HostGroup<T extends ComputeHost> {
  id: 'organization' | 'own' | 'shared'
  label: string
  hosts: T[]
}

/** Step 1 shows this many hosts of a group before "Show n more". */
export const SHOWN_HOSTS_PER_GROUP = 3

/**
 * The hosts step 1 offers, by group. Only hosts that answer now: a host this client
 * cannot reach stays in Settings → Hosts and is not a choice here. The organization's
 * cloud host also shows while its compute is stopped or starting, because Continue
 * starts it (`reachHost`). A search keeps the hosts whose name has the text; an empty
 * group is left out.
 */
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

/** The second line of a host in step 1: what it is, and whose. */
export function hostChoiceDetail(host: ComputeHost & { os?: HostOperatingSystem }, group: HostGroup<ComputeHost>['id']): string {
  if (group === 'organization') return host.readiness === 'ready' ? 'Your organization’s cloud host' : 'Your organization’s cloud host · it starts when you continue'
  const system = host.os ? `${operatingSystemName(host.os)} · ` : ''
  if (group === 'own') return `${system}linked to your account`
  return host.uplink?.ownerName ? `${system}shared by ${host.uplink.ownerName}` : `${system}shared with your organization`
}

/** A host's state as `HostStateIcon` draws it: one icon, never a dot or a word. */
export function hostStateOf(host: ComputeHost): 'online' | 'starting' | 'stopped' | 'unreachable' {
  const managed = host.uplink?.managedState
  if (host.uplink?.hasManagedCompute && managed && managed !== 'ready') {
    if (managed === 'failed') return 'unreachable'
    return managed === 'stopped' || managed === 'stopping' ? 'stopped' : 'starting'
  }
  return host.readiness === 'ready' ? 'online' : 'unreachable'
}

/**
 * Whether agents can run there now. A cloud host that is not ready says its state;
 * past that, only this client's own connection answers: Solus Cloud knows the
 * machine runs, not whether this client reaches it. A host not reached yet is
 * still being dialed, not offline.
 */
export function reachability(server: ComputeHost): string {
  const state = managedHostStateLabel(server.uplink)
  if (state) return state
  if (server.readiness === 'ready') return 'Ready'
  return isWaitingForHost(server.readiness) ? 'Connecting…' : 'Can’t reach it'
}

/**
 * Where the work of cloud step 1 is after the person moved on (docs/plans/
 * one-page-onboarding.md decision 1): a cloud host that is made or started,
 * or a computer that links. A host that failed is `failed`, never a spinner
 * with no end: the step must say that nothing runs.
 */
export function machineStepProgress(input: {
  host: ComputeHost | null
  isBusy: boolean
  hasError: boolean
  isLinking: boolean
}): 'working' | 'failed' | 'settled' {
  if (input.host?.readiness === 'ready') return 'settled'
  if (input.hasError || input.host?.uplink?.managedState === 'failed') return 'failed'
  if (input.isBusy || input.isLinking || input.host) return 'working'
  return 'settled'
}

/** One step of a cloud host that comes up, as a `StepRail` draws it. */
export interface HostStartStep {
  title: string
  state: StepRailState
}

/**
 * The steps folded step 1 shows while a cloud host comes up: make or start the
 * machine, start Solus on it, then connect this browser. Only what this client
 * knows moves them: the directory's `managedState` and its own connection. A
 * `failed` host fails at "Start Solus", where a boot that exits stops; the
 * folded line gives the reason. Null when there is nothing to watch: no cloud
 * host, a host this browser reaches, or one being deleted.
 */
export function cloudHostStartSteps(input: {
  host: ComputeHost | null
  /** Solus Cloud is making the host now. */
  isCreating: boolean
  /** This flow made the host, so its first step is "Create", not "Start". */
  wasCreated: boolean
  hasError: boolean
  /** Label for the final connection step; onboarding defaults to "Connect this browser". */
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

/**
 * The boot steps for a cloud host in Settings (`SolusCloudPage`, `AddCloudMachine`, `HostDetail`).
 * Unlike onboarding — where a stopped host shows steps because Continue starts it —
 * Settings shows the rail only while a machine is actively creating, starting, booting,
 * failed, or connecting right after creation or start.
 */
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

/**
 * What the machine step says when Solus Cloud did not create the cloud host. The
 * `/v1` code is kept in the text, so a report names the refusal.
 */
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

/** What the machine step needs of the active organization. */
export interface MachineOrganization {
  mayCreateManagedHost: boolean
  /** The organization's host rules (organization-scope §3.1); an older Solus Cloud sends none, which allows both. */
  hostRules?: Pick<HostRules, 'allowsCloudHosts' | 'allowsPersonalHosts'>
}

/** The choices of "Where your agents run" an organization offers. */
export interface MachineTargets {
  cloud: boolean
  own: boolean
}

/**
 * Which choices of "Where your agents run" the organization offers: its cloud
 * host (one there, or one this member may create and Solus Cloud can make),
 * and a computer of the person's own. The organization's owners may turn
 * either off; an older Solus Cloud says nothing, which allows both.
 */
export function machineTargets<T extends ComputeHost>(
  choices: ComputeChoices<T>,
  organization: MachineOrganization | null,
  catalog: ManagedHostCatalog | undefined,
): MachineTargets {
  const allowsCloud = organization?.hostRules?.allowsCloudHosts !== false
  const allowsOwn = organization?.hostRules?.allowsPersonalHosts !== false
  const canMake = !!organization?.mayCreateManagedHost && (catalog?.sizes.length ?? 0) > 0
  return { cloud: allowsCloud && (!!choices.cloudHost || canMake), own: allowsOwn }
}

/** What a size means, for the picker: "8 CPU · 32 GB", or its own words when the machine grows on its own. */
export function sizeSummary(size: ManagedHostSize): string {
  return size.cpus && size.memoryGb ? `${size.cpus} CPU · ${size.memoryGb} GB` : size.detail
}

/** The catalog's default size, else its first; null when Solus Cloud cannot make a host. */
export function defaultSize(catalog: ManagedHostCatalog | undefined): ManagedHostSize | null {
  if (!catalog) return null
  return catalog.sizes.find((size) => size.id === catalog.defaultSize) ?? catalog.sizes[0] ?? null
}

/** What the person typed for a new cloud host; empty fields are Solus Cloud's defaults. */
export interface NewCloudHostForm {
  name: string
  size: ManagedHostSize | null
  idleTimeoutMinutes?: number
}

export type NewCloudHostRequest =
  | { ok: true; label: string; spec: ManagedHostSpecRequest }
  | { ok: false; error: string }

/**
 * The create request the form asks for. An empty name gets a generated two-noun
 * machine name; an absent size uses Solus Cloud's default.
 */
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
