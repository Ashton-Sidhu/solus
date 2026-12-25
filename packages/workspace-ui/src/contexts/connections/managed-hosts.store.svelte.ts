import { startupAccountRead } from '@solus/client-core/cloud-account'
import { uplinkAccountSource } from '@solus/client-core/uplink-account'
import type { UplinkAccountSource } from '@solus/client-core/uplink-session'
import type { AccountResponse, ManagedHostCatalog, ManagedHostSpecChangeRequest, ManagedHostSpecRequest } from '@solus/contracts/uplink'
import { toasts } from '../../lib/toasts'
import { createHostFailureMessage } from '../../components/onboarding/lib/cloud-compute'
import { serversStore } from './servers.store.svelte'

export type ManagedHostAction = 'create' | 'start' | 'stop' | 'restart' | 'setup' | 'delete' | 'keep'

export interface ManagedHostsTiming {
  listingTimeoutMs: number
  listingPollMs: number
}

const DEFAULT_TIMING: ManagedHostsTiming = { listingTimeoutMs: 30_000, listingPollMs: 150 }

export class ManagedHostsStore {
  catalog = $state<ManagedHostCatalog | null>(null)
  busy = $state<{ serverId: string | null; action: ManagedHostAction } | null>(null)
  createdServerId = $state<string | null>(null)
  startingServerId = $state<string | null>(null)
  error = $state<string | null>(null)
  private accountOrganizationIds = $state<string[]>([])
  private hasReadAccount = false
  private accountRead: Promise<void> | null = null

  constructor(private readonly timing: ManagedHostsTiming = DEFAULT_TIMING) {}

  get organizationId(): string | null {
    if (serversStore.activeOrganizationId) return serversStore.activeOrganizationId
    const listed = serversStore.organizations.map((organization) => organization.organizationId)
    const known = listed.length > 0 ? listed : this.accountOrganizationIds
    return known.length === 1 ? known[0] : null
  }

  get canCreate(): boolean {
    return uplinkAccountSource() !== null && this.organizationId !== null
  }

  loadCatalog(): Promise<void> {
    this.accountRead ??= this.readAccount().finally(() => { this.accountRead = null })
    return this.accountRead
  }

  private async readAccount(): Promise<void> {
    const source = uplinkAccountSource()
    if (!source) return
    const startup = this.hasReadAccount ? null : startupAccountRead()
    this.hasReadAccount = true
    const account: AccountResponse | null = await (startup ?? source.readAccount())
    if (!account) return
    this.catalog = account.managedHostCatalog ?? null
    this.accountOrganizationIds = account.organizations.map((organization) => organization.organizationId)
  }

  async create(options: { label: string; spec?: ManagedHostSpecRequest }): Promise<string | null> {
    const source = uplinkAccountSource()
    const organizationId = this.organizationId
    if (this.busy) return null
    if (!source || !organizationId) {
      this.fail(source ? 'Choose an organization before you create a cloud machine.' : 'Sign in to Solus Cloud to create a cloud machine.')
      return null
    }
    this.busy = { serverId: null, action: 'create' }
    this.createdServerId = null
    this.error = null
    try {
      const outcome = await source.createManagedHost(organizationId, options)
      if (!outcome.ok) {
        await serversStore.refreshDirectory()
        this.fail(createHostFailureMessage(outcome.code, outcome.message))
        return null
      }
      const deadline = Date.now() + this.timing.listingTimeoutMs
      while (true) {
        await serversStore.refreshDirectory()
        const listed = serversStore.servers.find((server) => server.uplink?.hostId === outcome.hostId)
        if (listed) {
          this.createdServerId = listed.id
          if (listed.readiness !== 'ready') void serversStore.startManagedHost(listed.id)
          return listed.id
        }
        if (Date.now() >= deadline) break
        await new Promise((resolve) => setTimeout(resolve, this.timing.listingPollMs))
      }
      this.fail('Solus Cloud made the machine, but your host list does not show it yet. Refresh in a minute.')
      return null
    } finally {
      this.busy = null
    }
  }

  start(serverId: string): Promise<boolean> {
    this.startingServerId = serverId
    return this.run(serverId, 'start', async () => {
      return (await serversStore.startManagedHost(serverId)) || 'Solus Cloud did not start the machine, or it did not come up in time.'
    })
  }

  stop(serverId: string): Promise<boolean> {
    if (this.createdServerId === serverId) this.createdServerId = null
    if (this.startingServerId === serverId) this.startingServerId = null
    return this.run(serverId, 'stop', async (source, hostId) => {
      return (await source.stopManagedHost(hostId)) !== null || 'Solus Cloud did not stop the machine.'
    })
  }

  restart(serverId: string): Promise<boolean> {
    return this.run(serverId, 'restart', async (source, hostId) => {
      return (await source.restartManagedHost(hostId)) !== null || 'Solus Cloud did not restart the machine. Only a running machine restarts.'
    })
  }

  updateSetup(serverId: string, change: ManagedHostSpecChangeRequest): Promise<boolean> {
    return this.run(serverId, 'setup', async (source, hostId) => {
      return (await source.updateManagedHostSpec(hostId, change)) || 'Solus Cloud did not change the machine. Only an organization owner or admin can.'
    })
  }

  delete(serverId: string): Promise<boolean> {
    if (this.createdServerId === serverId) this.createdServerId = null
    if (this.startingServerId === serverId) this.startingServerId = null
    return this.run(serverId, 'delete', async (source, hostId) => {
      if (!(await source.removeHost(hostId))) return 'Solus Cloud did not remove the machine. Only an organization owner or admin can.'
      await serversStore.remove(serverId, { discardUnsent: true })
      return true
    })
  }

  keep(serverId: string): Promise<boolean> {
    return this.run(serverId, 'keep', async (source, hostId) => {
      return (await source.keepHost(hostId)) || 'Solus Cloud did not keep the machine. Only the person who started the service or an organization admin can.'
    })
  }

  private async run(
    serverId: string,
    action: Exclude<ManagedHostAction, 'create'>,
    call: (source: UplinkAccountSource, hostId: string) => Promise<true | string>,
  ): Promise<boolean> {
    if (this.busy) return false
    const uplink = serversStore.servers.find((server) => server.id === serverId)?.uplink
    const isTarget = action === 'delete' ? uplink?.kind === 'cloud'
      : action === 'keep' ? uplink?.serviceMachine?.canKeep === true
        : uplink?.hasManagedCompute === true
    const hostId = uplink && isTarget ? uplink.hostId : null
    const source = uplinkAccountSource()
    if (!hostId || !source) {
      this.fail(hostId ? 'Sign in to Solus Cloud to manage this machine.' : 'Solus Cloud does not run this machine.')
      return false
    }
    this.busy = { serverId, action }
    this.error = null
    try {
      const outcome = await call(source, hostId)
      await serversStore.refreshDirectory()
      if (outcome === true) return true
      this.fail(outcome)
      return false
    } finally {
      this.busy = null
    }
  }

  private fail(message: string): void {
    this.error = message
    toasts.error(message)
  }
}

export const managedHostsStore = new ManagedHostsStore()
