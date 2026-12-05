import { SvelteMap, SvelteSet } from 'svelte/reactivity'
import { serverConnections } from '@solus/client-core/server-connections'
import type { AgentProfileCopy, AgentProfileSkip, AgentProfileStatus } from '@solus/contracts/agent-profile'
import type { HostIdentity } from '../sharing/shares.store.svelte'
import type { AgentProfileLocalStore } from './agent-profile-local.store.svelte'
import { mergeComputerProfile } from './lib/agent-profile-local'

export function profileAppliesTo(principal: HostIdentity['principal'] | null, serverId: string, localServerId: string | null): boolean {
  if (principal === 'org-member') return true
  return (principal === 'local-owner' || principal === 'remote-owner') && serverId !== localServerId
}

export class AgentProfileStore {
  readonly applies = new SvelteMap<string, boolean>()
  readonly statuses = new SvelteMap<string, AgentProfileStatus>()
  readonly errors = new SvelteMap<string, string>()
  readonly busy = new SvelteSet<string>()
  importing = $state(false)
  importError = $state<string | null>(null)
  private local: AgentProfileLocalStore | null = null
  private computerSkipped: AgentProfileSkip[] = []
  private readonly copiedThisRun = new Set<string>()
  private syncOn = false

  get canCopy(): boolean {
    return !!serverConnections.localServerId()
  }

  attachLocalCopy(local: AgentProfileLocalStore): void {
    this.local = local
  }

  setSync(on: boolean): void {
    this.syncOn = on
  }

  noteHost(serverId: string, principal: HostIdentity['principal'] | null): void {
    const applies = profileAppliesTo(principal, serverId, serverConnections.localServerId())
    this.applies.set(serverId, applies)
    if (applies) this.copyOnce(serverId)
  }

  private copyOnce(serverId: string): void {
    if (this.copiedThisRun.has(serverId)) return
    if (this.syncOn) {
      this.copiedThisRun.add(serverId)
      void this.pull(serverId)
      return
    }
    if (!this.canCopy || this.local?.entryCount === 0) return
    this.copiedThisRun.add(serverId)
    void this.copy(serverId)
  }

  async copy(serverId: string): Promise<void> {
    const localServerId = serverConnections.localServerId()
    if (!localServerId || localServerId === serverId) return
    await this.run(serverId, async () => {
      const copy = this.local ? this.localCopy() : await serverConnections.apiFor(localServerId).agentProfileRead()
      this.statuses.set(serverId, await serverConnections.apiFor(serverId).agentProfileApply(copy))
    })
  }

  private localCopy(): AgentProfileCopy {
    if (!this.local || this.local.entryCount === 0) {
      throw new Error('Your agent profile is empty. Import from this computer or add an entry in Settings → Agent profile first.')
    }
    return { profile: this.local.storedEntries, skipped: this.computerSkipped }
  }

  async importComputer(): Promise<void> {
    const localServerId = serverConnections.localServerId()
    if (!localServerId || !this.local || this.importing) return
    this.importing = true
    this.importError = null
    try {
      const computer = await serverConnections.apiFor(localServerId).agentProfileRead()
      this.computerSkipped = computer.skipped
      this.local.replaceAll(mergeComputerProfile(this.local.storedEntries, computer.profile))
    } catch (error) {
      this.importError = error instanceof Error ? error.message : String(error)
    } finally {
      this.importing = false
    }
  }

  async pull(serverId: string): Promise<void> {
    await this.run(serverId, async () => {
      const api = serverConnections.apiFor(serverId)
      try {
        this.statuses.set(serverId, await api.agentProfilePull())
      } catch (error) {
        if (!this.local || this.local.entryCount === 0) throw error
        this.statuses.set(serverId, await api.agentProfileApply({ profile: this.local.storedEntries, skipped: [] }))
      }
    })
  }

  pullEverywhere(): void {
    for (const [serverId, applies] of this.applies) if (applies) void this.pull(serverId)
  }

  private async run(serverId: string, task: () => Promise<void>): Promise<void> {
    if (this.busy.has(serverId)) return
    this.busy.add(serverId)
    this.errors.delete(serverId)
    try {
      await task()
    } catch (error) {
      this.errors.set(serverId, error instanceof Error ? error.message : String(error))
    } finally {
      this.busy.delete(serverId)
    }
  }
}

export const agentProfileStore = new AgentProfileStore()
