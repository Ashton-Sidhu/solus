import { describe, expect, test } from 'bun:test'
import { generateMachineName } from '@solus/contracts/machine-name'
import {
  activeCloudHostStartSteps,
  computeChoices,
  cloudHostStartSteps,
  createHostFailureMessage,
  defaultComputeHost,
  defaultSize,
  hostChoiceDetail,
  hostStateOf,
  machineStepProgress,
  machineTargets,
  newCloudHostRequest,
  reachability,
  sizeSummary,
  usableHostGroups,
  type ComputeHost,
} from '@solus/workspace-ui/components/onboarding/lib/cloud-compute'
import { managedHostNeedsStart } from '@solus/client-core/known-host'

// Where a cloud account's agents can run (docs/plans/cloud-onboarding.md §3.1, §7.4).
// The cloud host belongs to the organization; a linked machine is its owner's
// until the owner shares it.

const ACCOUNT = { userId: 'ada', activeOrganizationId: 'org_acme' }
const ORGANIZATION = { organizationId: 'org_acme', name: 'Acme' }

const cloudHost: ComputeHost = {
  id: 'cloud', label: 'Cloud · Acme', readiness: 'unreachable',
  uplink: { hostId: 'h_cloud', directoryUrl: 'https://app', kind: 'cloud', hasManagedCompute: true, organizationIds: ['org_acme'], managedState: 'stopped' },
}
const otherOrganizationHost: ComputeHost = {
  id: 'cloud-2', label: 'Cloud · Other', readiness: 'ready',
  uplink: { hostId: 'h_other', directoryUrl: 'https://app', kind: 'cloud', organizationIds: ['org_other'] },
}
const adaLaptop: ComputeHost = {
  id: 'laptop', label: 'Ada’s Mac', readiness: 'ready',
  uplink: { hostId: 'h_laptop', directoryUrl: 'https://app', ownerUserId: 'ada' },
}
const bobServer: ComputeHost = {
  id: 'bob', label: 'Bob’s server', readiness: 'ready',
  uplink: { hostId: 'h_bob', directoryUrl: 'https://app', ownerUserId: 'bob', ownerName: 'Bob', organizationIds: ['org_other', 'org_acme'] },
}

describe('cloud onboarding: where agents run', () => {
  test('the organization’s cloud host is chosen first, even while it is stopped, so an invitee sees it chosen', () => {
    const choices = computeChoices([adaLaptop, cloudHost, bobServer], ACCOUNT)
    expect(choices.cloudHost?.id).toBe('cloud')
    expect(defaultComputeHost(choices)?.id).toBe('cloud')
  })

  test('a cloud host Solus Cloud calls ready but this client cannot reach gives way to a machine that answers', () => {
    const unreachable = { ...cloudHost, uplink: { ...cloudHost.uplink!, managedState: 'ready' as const } }
    expect(defaultComputeHost(computeChoices([unreachable, adaLaptop], ACCOUNT))?.id).toBe('laptop')
    expect(defaultComputeHost(computeChoices([unreachable, bobServer], ACCOUNT))?.id).toBe('bob')
    // Nothing else answers: the cloud host stays chosen, and Continue tries it again.
    expect(defaultComputeHost(computeChoices([unreachable], ACCOUNT))?.id).toBe('cloud')
  })

  test('a cloud host that its operator runs is the organization’s cloud host, and is not waited for while it is down', () => {
    // WHY: the kind says whose machine it is; only managed compute can be started. Choosing
    // an operator's machine that is down would make Continue wait for a start nobody can make.
    const operatorRun: ComputeHost = { id: 'operator', label: 'Build box', readiness: 'ready', uplink: { hostId: 'h_op', directoryUrl: 'https://app', kind: 'cloud', organizationIds: ['org_acme'] } }
    const choices = computeChoices([adaLaptop, operatorRun], ACCOUNT)
    expect(choices.cloudHost?.id).toBe('operator')
    expect(choices.ownMachines.map((server) => server.id)).toEqual(['laptop'])
    expect(defaultComputeHost(choices)?.id).toBe('operator')
    expect(reachability(operatorRun)).toBe('Ready')
    const down = { ...operatorRun, readiness: 'unreachable' as const }
    expect(defaultComputeHost(computeChoices([adaLaptop, down], ACCOUNT))?.id).toBe('laptop')
    expect(reachability(down)).toBe('Can’t reach it')
  })

  test('a row says whether this client reaches the machine, not only whether it runs', () => {
    const ready = { ...cloudHost, uplink: { ...cloudHost.uplink!, managedState: 'ready' as const } }
    expect(reachability({ ...ready, readiness: 'ready' })).toBe('Ready')
    // WHY: a host not reached yet is being dialed; "Offline" there read as a dead machine.
    expect(reachability({ ...ready, readiness: 'checking' })).toBe('Connecting…')
    expect(reachability({ ...ready, readiness: 'reconnecting' })).toBe('Connecting…')
    expect(reachability({ ...ready, readiness: 'unreachable' })).toBe('Can’t reach it')
    expect(reachability({ ...ready, readiness: 'refused' })).toBe('Can’t reach it')
    expect(reachability(cloudHost)).toBe('Stopped')
  })

  test('another organization’s cloud host is not this organization’s', () => {
    const choices = computeChoices([otherOrganizationHost, adaLaptop], ACCOUNT)
    expect(choices.cloudHost).toBeNull()
    expect(defaultComputeHost(choices)?.id).toBe('laptop')
  })

  test('machines are split by owner: your own, and those another member shared', () => {
    const choices = computeChoices([adaLaptop, bobServer, cloudHost], ACCOUNT)
    expect(choices.ownMachines.map((server) => server.id)).toEqual(['laptop'])
    expect(choices.sharedMachines.map((server) => server.id)).toEqual(['bob'])
  })

  test('a machine paired to this browser with no owner on record counts as your own', () => {
    const paired: ComputeHost = { id: 'paired', label: 'Studio', readiness: 'ready' }
    expect(computeChoices([paired], ACCOUNT).ownMachines.map((server) => server.id)).toEqual(['paired'])
  })

  test('with nothing up and no cloud host, no machine is chosen', () => {
    const offline: ComputeHost = { ...adaLaptop, readiness: 'unreachable' }
    expect(defaultComputeHost(computeChoices([offline], ACCOUNT))).toBeNull()
  })
})

describe('Continue on a cloud host', () => {
  test('asks Solus Cloud to start it only when it is stopped or failed, and otherwise only waits', () => {
    // WHY: a start on a host that is ready or still being set up runs a second
    // reconcile beside the first, and made the row say "Starting…" for a host that
    // was up and only not yet reached (2026-09-23).
    expect(managedHostNeedsStart('stopped')).toBe(true)
    expect(managedHostNeedsStart('stopping')).toBe(true)
    expect(managedHostNeedsStart('failed')).toBe(true)
    expect(managedHostNeedsStart('ready')).toBe(false)
    expect(managedHostNeedsStart('provisioning')).toBe(false)
    expect(managedHostNeedsStart('starting')).toBe(false)
    expect(managedHostNeedsStart(undefined)).toBe(false)
  })
})

describe('step 1 after the person moved on', () => {
  const idle = { host: null, isBusy: false, hasError: false, isLinking: false }
  const failedHost: ComputeHost = { ...cloudHost, uplink: { ...cloudHost.uplink!, managedState: 'failed' } }

  test('a cloud host that failed, or a start that ended in an error, is failed and does not spin', () => {
    // WHY: a host that did not start kept a spinner with no end, and the
    // person reached a workspace where no agent could run (2026-11-27).
    expect(machineStepProgress({ ...idle, host: failedHost })).toBe('failed')
    expect(machineStepProgress({ ...idle, host: cloudHost, hasError: true })).toBe('failed')
    expect(machineStepProgress({ ...idle, hasError: true })).toBe('failed')
  })

  test('a host still coming up, a create, or a computer that links is working', () => {
    expect(machineStepProgress({ ...idle, host: cloudHost })).toBe('working')
    expect(machineStepProgress({ ...idle, isBusy: true })).toBe('working')
    expect(machineStepProgress({ ...idle, isLinking: true })).toBe('working')
  })

  test('a ready host is settled, even after an older error; a skipped step is settled', () => {
    expect(machineStepProgress({ ...idle, host: adaLaptop, hasError: true })).toBe('settled')
    expect(machineStepProgress(idle)).toBe('settled')
  })
})

describe('the start steps of a cloud host (folded step 1)', () => {
  const idle = { host: null, isCreating: false, wasCreated: false, hasError: false }
  const withState = (managedState: NonNullable<ComputeHost['uplink']>['managedState'], readiness: ComputeHost['readiness'] = 'unreachable'): ComputeHost =>
    ({ ...cloudHost, readiness, uplink: { ...cloudHost.uplink!, managedState } })
  const rail = (input: Parameters<typeof cloudHostStartSteps>[0]) =>
    cloudHostStartSteps(input)?.map((step) => `${step.title}:${step.state}`) ?? null

  test('a new cloud host moves through create, install, and connect as Solus Cloud and the connection answer', () => {
    expect(rail({ ...idle, isCreating: true })).toEqual(['Create the machine:current', 'Install and start Solus:next', 'Connect this browser:next'])
    const created = { ...idle, wasCreated: true }
    expect(rail({ ...created, host: withState('provisioning') })).toEqual(['Create the machine:current', 'Install and start Solus:next', 'Connect this browser:next'])
    expect(rail({ ...created, host: withState('starting') })).toEqual(['Create the machine:done', 'Install and start Solus:current', 'Connect this browser:next'])
    // Solus Cloud says ready before this browser reaches it: only the connection is left.
    expect(rail({ ...created, host: withState('ready') })).toEqual(['Create the machine:done', 'Install and start Solus:done', 'Connect this browser:current'])
  })

  test('a stopped cloud host is started, not created', () => {
    expect(rail({ ...idle, host: withState('stopped') })).toEqual(['Start the machine:current', 'Start Solus:next', 'Connect this browser:next'])
    expect(rail({ ...idle, host: withState('starting') })?.[0]).toBe('Start the machine:done')
  })

  test('a failure marks the step it stopped at, never a spinner with no end', () => {
    expect(rail({ ...idle, host: withState('failed') })).toEqual(['Start the machine:done', 'Start Solus:failed', 'Connect this browser:next'])
    // The wait timed out while the browser could not reach a host Solus Cloud calls ready.
    expect(rail({ ...idle, host: withState('ready'), hasError: true })?.[2]).toBe('Connect this browser:failed')
  })

  test('no steps once this browser reaches the host, for a computer of the person’s own, or with nothing chosen', () => {
    expect(rail({ ...idle, host: withState('ready', 'ready') })).toBeNull()
    expect(rail({ ...idle, host: { ...adaLaptop, readiness: 'reconnecting' } })).toBeNull()
    expect(rail({ ...idle, host: withState('deleting') })).toBeNull()
    expect(rail(idle)).toBeNull()
  })
})

describe('reused boot steps for cloud hosts in Settings', () => {
  const idle = { host: null, isCreating: false, isStarting: false, wasCreated: false, hasError: false, connectLabel: 'Connect this device' }
  const withState = (managedState: NonNullable<ComputeHost['uplink']>['managedState'], readiness: ComputeHost['readiness'] = 'unreachable'): ComputeHost =>
    ({ ...cloudHost, readiness, uplink: { ...cloudHost.uplink!, managedState } })
  const rail = (input: Parameters<typeof activeCloudHostStartSteps>[0]) =>
    activeCloudHostStartSteps(input)?.map((step) => `${step.title}:${step.state}`) ?? null

  test('an idle stopped or unreachable older cloud host shows no boot rail', () => {
    expect(rail({ ...idle, host: withState('stopped') })).toBeNull()
    expect(rail({ ...idle, host: withState('stopping') })).toBeNull()
    expect(rail({ ...idle, host: withState('ready', 'unreachable') })).toBeNull()
  })

  test('creating a cloud host moves through create, install, and connect with the device label', () => {
    expect(rail({ ...idle, isCreating: true })).toEqual(['Create the machine:current', 'Install and start Solus:next', 'Connect this device:next'])
    expect(rail({ ...idle, wasCreated: true, host: withState('starting') })).toEqual(['Create the machine:done', 'Install and start Solus:current', 'Connect this device:next'])
    expect(rail({ ...idle, wasCreated: true, host: withState('ready', 'checking') })).toEqual(['Create the machine:done', 'Install and start Solus:done', 'Connect this device:current'])
    expect(rail({ ...idle, wasCreated: true, host: withState('ready', 'ready') })).toBeNull()
  })

  test('starting a stopped cloud host shows start steps until ready', () => {
    expect(rail({ ...idle, isStarting: true, host: withState('stopped') })).toEqual(['Start the machine:current', 'Start Solus:next', 'Connect this device:next'])
    expect(rail({ ...idle, isStarting: true, host: withState('ready', 'checking') })).toEqual(['Start the machine:done', 'Start Solus:done', 'Connect this device:current'])
  })
})

describe('a create Solus Cloud refused', () => {
  test('names the refusal, so a report says which one it was', () => {
    expect(createHostFailureMessage('managed_provisioning_failed', 'machine: bad request'))
      .toContain('managed_provisioning_failed: machine: bad request')
    expect(createHostFailureMessage('http_502', null)).toContain('http_502')
  })

  test('says "no answer" apart from a refusal, since no answer does not prove no host was made', () => {
    expect(createHostFailureMessage(null, null)).toBe('Solus Cloud did not answer. Check your connection and try again.')
  })
})

describe('cloud onboarding: the choices of "Where your agents run"', () => {
  const catalog = {
    sizes: [{ id: 'standard', label: 'Standard', detail: '8 vCPUs; memory grows as the work needs it.' }],
    defaultSize: 'standard',
    supportsPackages: true,
    supportsSetupScript: true,
  }
  const mayCreate = { mayCreateManagedHost: true }
  const mayNot = { mayCreateManagedHost: false }

  test('an invitee is offered the organization’s cloud host, and can still use a computer of their own', () => {
    const choices = computeChoices([adaLaptop, { ...cloudHost, label: 'Acme' }, bobServer], ACCOUNT)
    expect(machineTargets(choices, mayNot, catalog)).toEqual({ cloud: true, own: true })
  })

  test('a new organization may create its cloud host of the default size with a two-noun name', () => {
    expect(machineTargets(computeChoices([], ACCOUNT), mayCreate, catalog)).toEqual({ cloud: true, own: true })
    // WHY: onboarding assigns a readable two-noun name instead of a generic label.
    const generated = generateMachineName({ random: () => 0 })
    expect(generated.split(' ')).toHaveLength(2)
    expect(defaultSize(catalog)?.id).toBe('standard')
    expect(sizeSummary(catalog.sizes[0])).toBe('8 vCPUs; memory grows as the work needs it.')
    expect(sizeSummary({ id: 'l', label: 'Large', detail: '', cpus: 8, memoryGb: 32 })).toBe('8 CPU · 32 GB')
  })

  test('with no cloud host to use or make, only a computer of their own is offered', () => {
    const choices = computeChoices([], ACCOUNT)
    // WHY: an older Solus Cloud sends no catalog, and one that cannot make hosts sends no sizes.
    for (const [organization, offered] of [[mayNot, catalog], [mayCreate, undefined], [mayCreate, { sizes: [], defaultSize: null, supportsPackages: false, supportsSetupScript: false }]] as const) {
      expect(machineTargets(choices, organization, offered)).toEqual({ cloud: false, own: true })
    }
  })

  test('the organization’s host rules remove what its owners turned off', () => {
    const choices = computeChoices([adaLaptop, { ...cloudHost, label: 'Acme' }, bobServer], ACCOUNT)
    // WHY: an invitee must not be offered a computer the organization will refuse to share.
    const cloudOnly = { ...mayNot, hostRules: { allowsCloudHosts: true, allowsPersonalHosts: false } }
    expect(machineTargets(choices, cloudOnly, catalog)).toEqual({ cloud: true, own: false })
    const ownOnly = { ...mayNot, hostRules: { allowsCloudHosts: false, allowsPersonalHosts: true } }
    expect(machineTargets(choices, ownOnly, catalog)).toEqual({ cloud: false, own: true })
    // Cloud only, and no cloud host yet that this member may make: nothing to choose.
    expect(machineTargets(computeChoices([], ACCOUNT), cloudOnly, catalog)).toEqual({ cloud: false, own: false })
  })
})

describe('the create request for a new cloud host', () => {
  const size = { id: 'standard', label: 'Standard', detail: '', cpus: 4, memoryGb: 16 }
  const form = { name: '', size }

  test('an empty name uses the generated two-noun default name and chosen size', () => {
    expect(newCloudHostRequest(form, { defaultName: 'Cedar Harbor' })).toEqual({
      ok: true,
      label: 'Cedar Harbor',
      spec: { size: 'standard' },
    })
  })

  test('a typed name trims whitespace and sends only the chosen size', () => {
    expect(newCloudHostRequest({ name: '  Build box ', size }, { defaultName: 'Cedar Harbor' })).toEqual({
      ok: true,
      label: 'Build box',
      spec: { size: 'standard' },
    })
  })

  test('an empty form with no explicit default generates a two-noun name avoiding existing hosts', () => {
    const request = newCloudHostRequest(form, { avoid: ['Alder Anchor'] })
    expect(request.ok).toBe(true)
    if (!request.ok) return
    expect(request.label).not.toBe('Alder Anchor')
    expect(request.label.split(' ')).toHaveLength(2)
    expect(request.spec).toEqual({ size: 'standard' })
  })
})

describe('step 1 lists the hosts the account can use now (one-page-onboarding decision 5)', () => {
  const asleep: ComputeHost = { id: 'nas', label: 'home-nas', readiness: 'unreachable', uplink: { hostId: 'h_nas', directoryUrl: 'https://app', ownerUserId: 'ada' } }
  const runningCloud: ComputeHost = { ...cloudHost, readiness: 'ready', uplink: { ...cloudHost.uplink!, managedState: 'ready' } }

  test('the groups are the organization, your computers, and shared with you, in that order', () => {
    const groups = usableHostGroups(computeChoices([bobServer, adaLaptop, runningCloud], ACCOUNT))
    expect(groups.map((group) => [group.label, group.hosts.map((host) => host.id)])).toEqual([
      ['Your organization', ['cloud']],
      ['Your computers', ['laptop']],
      ['Shared with you', ['bob']],
    ])
  })

  test('a host that does not answer is not a choice; Settings keeps it', () => {
    // WHY: choosing a machine that is off made the first turn wait on a host nobody can reach.
    const groups = usableHostGroups(computeChoices([adaLaptop, asleep], ACCOUNT))
    expect(groups.flatMap((group) => group.hosts.map((host) => host.id))).toEqual(['laptop'])
  })

  test('the organization’s stopped cloud host stays, because Continue starts it', () => {
    expect(usableHostGroups(computeChoices([cloudHost], ACCOUNT))[0]?.hosts.map((host) => host.id)).toEqual(['cloud'])
  })

  test('a search keeps the hosts whose name has the text, and drops empty groups', () => {
    const groups = usableHostGroups(computeChoices([bobServer, adaLaptop, runningCloud], ACCOUNT), 'BOB')
    expect(groups.map((group) => group.id)).toEqual(['shared'])
  })

  test('the state is one icon: online, starting, stopped, or unreachable, never a word on the row', () => {
    expect(hostStateOf(adaLaptop)).toBe('online')
    expect(hostStateOf(cloudHost)).toBe('stopped')
    expect(hostStateOf({ ...cloudHost, uplink: { ...cloudHost.uplink!, managedState: 'starting' } })).toBe('starting')
    expect(hostStateOf({ ...cloudHost, uplink: { ...cloudHost.uplink!, managedState: 'failed' } })).toBe('unreachable')
  })

  test('the second line names the system and whose host it is', () => {
    expect(hostChoiceDetail({ ...adaLaptop, os: 'macos' }, 'own')).toBe('macOS · linked to your account')
    expect(hostChoiceDetail({ ...bobServer, os: 'linux' }, 'shared')).toBe('Linux · shared by Bob')
    expect(hostChoiceDetail(cloudHost, 'organization')).toBe('Your organization’s cloud host · it starts when you continue')
  })
})
