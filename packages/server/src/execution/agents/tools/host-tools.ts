import { z } from 'zod'
import { managedHostIdleTimeoutSchema, type DirectoryHost, type DirectoryResponse } from '@solus/contracts/uplink'
import type { ListedRemoteHost } from '../../orchestration/remote-hosts'
import {
  NOT_THIS_HOST,
  SIGN_IN,
  answered,
  changeOnCard,
  cloudPerson,
  type CloudPerson,
  cloudRequest,
  failed,
  hostField,
  isThisHost,
  machineFacts,
  namesThisHost,
  organizationsOf,
  packagesField,
  personAndHost,
  readDirectory,
  reasonField,
  setupScriptField,
  specChange,
  specProblem,
} from './cloud-machine-tools'
import type { DiscoveredServer, HostCapabilities } from '@solus/contracts/types'
import { HOST_CPU_PROFILE_MAX_SECONDS, type HostResources } from '@solus/contracts/host-resources'
import { asPerson, personCall } from './person-rpc'
import { mayPairHosts } from './host-pairing-tools'
import { connectRemoteHost, listedRemoteHosts, reachCallerOf, type ReachCaller } from './session-tools'
import type { AgentTool, AgentToolContext, AgentToolResult } from './agent-tool'
import { getHostId } from '../../../admission/auth'
import { environmentNameSchema } from '../../../host/environment-name'
import { HOST_LABEL_MAX_LENGTH } from '@solus/contracts/host-list'


type HostKind = DirectoryHost['kind'] | 'unknown'

let discoverNearby: (() => Promise<DiscoveredServer[]>) | null = null
export function setHostDiscovery(next: (() => Promise<DiscoveredServer[]>) | null): void { discoverNearby = next }

async function nearbyHosts(): Promise<{ name: string; hostId: string; url: string; os: string | null; network: DiscoveredServer['source'] }[] | null> {
  if (!discoverNearby || !mayPairHosts()) return null
  const found = await discoverNearby().catch(() => [])
  return found.map((server) => ({
    name: server.name,
    hostId: server.hostId,
    url: `http://${server.host}:${server.port}`,
    os: server.os ?? null,
    network: server.source,
  }))
}

function actionsFor(row: { kind: HostKind; hasManagedCompute: boolean; source: ListedRemoteHost['source'] | null; isThisHost: boolean }, isSignedIn: boolean): string[] {
  const actions = ['solus_host_check']
  actions.push(row.isThisHost ? 'solus_host_update name' : 'solus_host_update name release')
  if (row.source && row.source !== 'account') actions.push('solus_host_remove')
  if (!isSignedIn) return actions
  if (row.kind === 'cloud' && row.hasManagedCompute && !row.isThisHost) actions.push('solus_host_start', 'solus_host_stop', 'solus_host_restart', 'solus_host_update packages setup_script')
  if (row.kind === 'cloud' && !row.isThisHost) actions.push('solus_host_delete')
  return actions
}

function osName(platform: string): string {
  if (platform === 'darwin') return 'macOS'
  if (platform === 'win32') return 'Windows'
  if (platform === 'linux') return 'Linux'
  return platform
}

const MACHINE_READ_MS = 5_000

interface MachineReads {
  capabilities: () => Promise<HostCapabilities>
  resources: () => Promise<HostResources>
}

async function machineOf(reads: MachineReads): Promise<HostMachine | null> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('late')), MACHINE_READ_MS) })
  try {
    const [capabilities, resources] = await Promise.race([Promise.all([reads.capabilities(), reads.resources()]), late])
    const platform = capabilities.platform ?? null
    return {
      environmentName: capabilities.environmentName ?? null,
      os: platform ? osName(platform) : null,
      platform,
      solusVersion: capabilities.version ?? null,
      headless: capabilities.headless ?? null,
      agentClis: capabilities.agents ? Object.entries(capabilities.agents).filter(([, found]) => found).map(([agent]) => agent) : null,
      cpuCount: resources.cpuCount,
      totalMemoryBytes: resources.totalMemoryBytes,
      totalDiskBytes: resources.disk?.totalBytes ?? null,
    }
  } catch {
    return null
  } finally {
    clearTimeout(timer)
  }
}

async function remoteMachine(row: ListedRemoteHost, caller: ReachCaller): Promise<HostMachine | null> {
  if (row.status !== 'online') return null
  const remote = await connectRemoteHost(row.id, caller)
  if ('error' in remote) return null
  return machineOf({ capabilities: () => remote.api.serverGetCapabilities(), resources: () => remote.api.hostResources() })
}

async function thisMachine(context: AgentToolContext): Promise<HostMachine | null> {
  const person = personCall('solus_host_list', context)
  if ('error' in person) return null
  return machineOf({ capabilities: () => person.call('serverGetCapabilities'), resources: () => person.call('hostResources') })
}

interface HostMachine {
  environmentName: string | null
  os: string | null
  platform: string | null
  solusVersion: string | null
  headless: boolean | null
  agentClis: string[] | null
  cpuCount: number
  totalMemoryBytes: number
  totalDiskBytes: number | null
}

function toolReachCaller(context: AgentToolContext): ReachCaller | null {
  return reachCallerOf({ sessionId: context.sessionId(), requesterKey: context.requesterKey?.() })
}

export const listHostsAgentTool: AgentTool<Record<string, never>> = {
  name: 'solus_host_list',
  description: 'List every host you reach: your own computers and the cloud machines of your organizations, with id, name (the label in your host list), kind, organizations, state, connection status, machine (for an online host: its environment name (null: it shows its machine name), OS, Solus version, headless, agent CLIs, CPU count, memory, and disk; null when it does not answer), and the actions that apply to each (not-paired: use solus_host_add). Also this host with its machine, your organizations, the sizes of a new cloud machine, and, for the local owner, nearby: Solus hosts on the LAN or tailnet here that are not added (use solus_host_add url). Use an id or name as host in the other host tools, list_agent_targets, or solus_session_start. No credentials are returned.',
  inputFields: {},
  requiresApproval: false,
  async execute(_input, context) {
    const caller = toolReachCaller(context)
    const reached = caller ? await listedRemoteHosts(caller) : null
    if (!reached) return failed('Only a person with host access can list their other hosts.')
    const person = await cloudPerson(context)
    const read = person ? await readDirectory(person) : null
    const directory = read?.ok ? read.value : null
    const isSignedIn = directory !== null
    const inDirectory = (row: ListedRemoteHost) => directory?.hosts.find((host) => host.hostId === row.id)
    const [machines, ownMachine, found] = await Promise.all([
      caller ? Promise.all(reached.map((row) => remoteMachine(row, caller))) : [],
      thisMachine(context),
      nearbyHosts(),
    ])
    const hosts = reached.map((row, index) => {
      const listed = inDirectory(row)
      const kind: HostKind = listed?.kind ?? 'unknown'
      const facts = { kind, hasManagedCompute: listed?.hasManagedCompute === true, source: row.source, isThisHost: false }
      return {
        id: row.id,
        name: row.name,
        kind: facts.kind,
        organizationIds: listed?.organizationIds ?? [],
        madeBySolus: facts.hasManagedCompute,
        state: row.managedState ?? listed?.managedState ?? null,
        status: row.status,
        machine: machines[index] ?? null,
        actions: actionsFor(facts, isSignedIn),
      }
    })
    for (const host of directory?.hosts ?? []) {
      if (host.kind !== 'cloud' || isThisHost(host) || hosts.some((row) => row.id === host.hostId)) continue
      const facts = machineFacts(host)
      hosts.push({ ...facts, kind: host.kind, status: 'unreachable', machine: null, actions: actionsFor({ kind: host.kind, hasManagedCompute: facts.madeBySolus, source: null, isThisHost: false }, true) })
    }
    const self = getHostId()
    const catalog = directory?.managedHostCatalog
    const known = new Set(hosts.map((row) => row.id))
    const nearby = found?.filter((server) => !known.has(server.hostId)).map((server) => ({ ...server, actions: ['solus_host_add url'] }))
    return answered({
      thisHost: { id: self, machine: ownMachine, actions: ['solus_host_check', 'solus_host_update name'], note: 'This host never stops, restarts, updates, or deletes itself. It can change its environment name.' },
      hosts,
      nearby,
      ...(directory ? {
        organizations: organizationsOf(directory),
        sizes: catalog?.sizes.map(({ id, label, detail }) => ({ id, label, detail, isDefault: id === catalog.defaultSize })) ?? [],
      } : { note: 'Sign in to Solus to see cloud machines and their actions.' }),
    })
  },
}

const NO_STORED_SETUP = 'This host has no stored setup. Install packages on it yourself, or start a session there.'

const updateFields = {
  host: hostField,
  name: z.string().max(HOST_LABEL_MAX_LENGTH).optional().describe('The environment name that the host reports to every client; "" resets it to the machine name. Any host, this host too. Needs host admin access there.'),
  release: z.boolean().optional().describe('true: install the newest Solus release. Any host.'),
  packages: packagesField.describe('The full list of apt packages; [] clears it. Only a cloud machine that Solus runs.'),
  setup_script: setupScriptField.describe('The full setup script; "" clears it. Only a cloud machine that Solus runs.'),
  idle_timeout_minutes: managedHostIdleTimeoutSchema.optional().describe('Minutes of inactivity before the machine sleeps (5-1440, or 0 for never). Only a cloud machine that Solus runs.'),
  reason: reasonField,
}

async function updateRelease(named: string, context: AgentToolContext): Promise<AgentToolResult> {
  const remote = await connectRemoteHost(named, toolReachCaller(context))
  if ('error' in remote) return failed(remote.error)
  const status = await remote.call('the update check', () => remote.api.hostCheckForUpdates())
  if (status.serverUpdate && !status.serverUpdate.supported) return failed(`Solus on ${remote.label} cannot update itself${status.serverUpdate.reason ? `: ${status.serverUpdate.reason}` : ''}.${status.remediation ? ` ${status.remediation}` : ''}`)
  const { check } = status
  if (check.kind === 'up-to-date') return answered({ updated: false, host: remote.label, version: status.currentVersion, note: 'Solus on this host is up to date.' })
  if (check.kind === 'error') return failed(`${remote.label} could not check for an update: ${check.message}`)
  if (check.kind !== 'available') return failed(`${remote.label} cannot check for an update now${check.kind === 'idle' && check.reason ? `: ${check.reason}` : ''}. Try again in a minute.`)
  await remote.call('the update', () => remote.api.hostInstallUpdate())
  return answered({ updating: true, host: remote.label, from: status.currentVersion, to: check.latestVersion, note: 'The host restarts to take the update. It answers again in a minute or two.' })
}

const SAVED_LABEL_NOTE = 'Each client that connects to the host shows this name. A label that a person saved for the host in their host list (Settings → Hosts → Saved host label), and the label of an organization cloud host, keep priority on their devices: solus_host_list shows that saved label as name.'

async function updateName(named: string, value: string, context: AgentToolContext): Promise<AgentToolResult> {
  const reset = value.trim() === ''
  const parsed = reset ? null : environmentNameSchema.safeParse(value)
  if (parsed && !parsed.success) return failed(parsed.error.issues[0]?.message ?? 'Enter a single-line environment name.')
  const name = parsed?.data ?? null
  const result = (host: string, capabilities: HostCapabilities) => answered({
    host,
    environmentName: capabilities.environmentName ?? null,
    shownName: capabilities.environmentName || capabilities.name || null,
    note: SAVED_LABEL_NOTE,
  })
  if (namesThisHost(named)) {
    return asPerson('solus_host_update', context, async (call) => {
      await call('environmentNameSet', name)
      return result('this host', await call('serverGetCapabilities'))
    })
  }
  const remote = await connectRemoteHost(named, toolReachCaller(context))
  if ('error' in remote) return failed(remote.error)
  const before = await remote.call('the capabilities', () => remote.api.serverGetCapabilities())
  if (before.environmentName === undefined) return failed(`${remote.label} cannot change its environment name for you. It needs a newer Solus release (release: true), and you need host admin access there.`)
  await remote.call('the name change', () => remote.api.environmentNameSet(name))
  return result(remote.label, await remote.call('the capabilities', () => remote.api.serverGetCapabilities()))
}

const NAME_A_CHANGE = 'Name what to change: name sets the environment name, release: true installs the newest Solus release. packages and setup_script apply only to a cloud machine that Solus runs.'

async function isReachedHost(named: string, context: AgentToolContext): Promise<boolean> {
  const name = named.trim()
  const caller = toolReachCaller(context)
  const reached = caller ? await listedRemoteHosts(caller) ?? [] : []
  return reached.some((row) => row.id === name || row.name.toLowerCase() === name.toLowerCase())
}

async function updateSetup(input: z.output<z.ZodObject<typeof updateFields>>, context: AgentToolContext, found: { person: CloudPerson; host: DirectoryHost; directory: DirectoryResponse }): Promise<AgentToolResult> {
  const { person, host, directory } = found
  const problem = specProblem(input.packages, undefined)
  if (problem) return failed(problem)
  let change = specChange(input.packages, input.setup_script, input.idle_timeout_minutes)
  if (!change) {
    const onCard = await changeOnCard(context, person, host, directory, input.reason.trim())
    if ('ok' in onCard) return onCard
    change = specChange(onCard.packages, onCard.setupScript, onCard.idleTimeoutMinutes)
    if (!change) return answered({ changed: false, note: 'The person chose nothing to change.' })
  }
  const path = { hostId: host.hostId }
  const before = await cloudRequest(person, (cloud) => cloud.getHostSpec({ path }))
  if (!before.ok) return failed(before.text)
  const after = await cloudRequest(person, (cloud) => cloud.updateHostSpec({ path, body: change }))
  if (!after.ok) return failed(after.text)
  if (JSON.stringify(before.value) === JSON.stringify(after.value)) return answered({ changed: false, note: 'The machine has these already. Nothing changed.' })
  const running = host.managedState === 'ready' || host.managedState === 'starting'
  return answered({ changed: true, machine: machineFacts(host), note: running ? 'The machine restarts to take the change.' : 'The machine takes the change when it next starts.' })
}

export const updateHostAgentTool: AgentTool<typeof updateFields> = {
  name: 'solus_host_update',
  description: 'Update a host. name sets the environment name that the host reports to every client, on any host and this host too; "" resets it to the machine name; it does not change a label saved in a host list, and it does not restart the host. release: true installs the newest Solus release, on any host. packages and setup_script change the stored setup of a cloud machine that Solus runs; with none of them on such a machine, a card shows the current setup so the person can edit it. Each of those changes restarts the host, so never on this host.',
  inputFields: updateFields,
  requiresApproval: false,
  async execute(input, context) {
    const changesSetup = input.packages !== undefined || input.setup_script !== undefined || input.idle_timeout_minutes !== undefined
    if (input.name !== undefined) {
      if (input.release || changesSetup) return failed('Give name alone: release, packages, and setup_script restart the host. Change the name in its own call.')
      return updateName(input.host, input.name, context)
    }
    if (namesThisHost(input.host)) return failed(NOT_THIS_HOST)
    if (input.release && changesSetup) return failed('Give release, or packages and setup_script, in one call: each change restarts the host.')
    if (input.release) return updateRelease(input.host, context)
    const person = await cloudPerson(context)
    if (!person) return failed(changesSetup ? SIGN_IN : NAME_A_CHANGE)
    const found = await personAndHost(context, input.host, { mayBeThisHost: false })
    if ('ok' in found) {
      if (found.text === NOT_THIS_HOST) return found
      if (!changesSetup) return failed(NAME_A_CHANGE)
      return await isReachedHost(input.host, context) ? failed(NO_STORED_SETUP) : found
    }
    if (found.host.kind !== 'cloud' || !found.host.hasManagedCompute) return failed(changesSetup ? NO_STORED_SETUP : NAME_A_CHANGE)
    return updateSetup(input, context, found)
  },
}

const checkFields = {
  host: z.string().max(200).optional().describe('The host: its id or exact name from solus_host_list. This host when absent.'),
  diagnostics: z.boolean().optional().describe('Also read the Solus server process: how busy its main thread is, its heap and garbage collection, and its recent freezes with the code behind each one. Needs a host admin.'),
  cpu_profile_seconds: z.number().int().min(1).max(HOST_CPU_PROFILE_MAX_SECONDS).optional().describe('Also record a CPU profile of the Solus server for this time. Returns the functions that used the most time and the profile file on the host.'),
}

export const checkHostAgentTool: AgentTool<typeof checkFields> = {
  name: 'solus_host_check',
  description: 'Check the health of a host: its self test (can people and other hosts reach it) and its CPU, memory, and disk space now. To find why Solus is slow, add diagnostics or cpu_profile_seconds. This host when host is absent.',
  inputFields: checkFields,
  requiresApproval: false,
  async execute(input, context) {
    const named = input.host?.trim()
    if (!named || namesThisHost(named)) {
      return asPerson('solus_host_check', context, async (call) => {
        const [selfTest, resources, diagnostics, cpuProfile] = await Promise.all([
          call('hostSelfTest'),
          call('hostResources'),
          input.diagnostics ? call('hostDiagnostics') : undefined,
          input.cpu_profile_seconds ? call('hostCpuProfile', input.cpu_profile_seconds) : undefined,
        ])
        return answered({ host: 'this host', selfTest, resources, diagnostics, cpuProfile })
      })
    }
    const remote = await connectRemoteHost(named, toolReachCaller(context))
    if ('error' in remote) return failed(remote.error)
    const { diagnostics: wantsDiagnostics, cpu_profile_seconds: profileSeconds } = input
    const [selfTest, resources, diagnostics, cpuProfile] = await Promise.all([
      remote.call('the self test', () => remote.api.hostSelfTest()),
      remote.call('the resources', () => remote.api.hostResources()),
      wantsDiagnostics ? remote.call('the diagnostics', () => remote.api.hostDiagnostics()) : undefined,
      profileSeconds ? remote.call('the CPU profile', () => remote.api.hostCpuProfile(profileSeconds)) : undefined,
    ])
    return answered({ host: remote.label, selfTest, resources, diagnostics, cpuProfile })
  },
}
