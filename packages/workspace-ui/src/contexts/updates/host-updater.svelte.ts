import { isServerUpdateActive, type ServerUpdateOperation } from '@solus/contracts/server-update'
import type { SetupAgent } from '@solus/contracts/types'
import type { ProviderUpdateOperation } from '@solus/contracts/host-update-types'
import { hostSetupStore } from '../../components/servers/host-setup.store.svelte'
import { hostUpdatesStore, type HostUpdateItem } from './host-updates.store.svelte'

export interface HostUpdateRunItem extends HostUpdateItem {
  state: 'queued' | 'running' | 'started' | 'succeeded' | 'failed'
  error: string | null
  operationId: string | null
  providerUpdate?: ProviderUpdateOperation
}
export type HostUpdateOutcome = { phase: 'running'; operation: ServerUpdateOperation | null } | { phase: 'succeeded' } | { phase: 'failed'; error: string }

interface HostUpdateInstallers {
  installProvider(serverId: string, agent: SetupAgent, installation?: 'native'): Promise<string | ProviderUpdateOperation | null>
  installSolus(serverId: string): Promise<string | null>
  cancelSolus(serverId: string): Promise<string | null>
  operationFor(serverId: string): ServerUpdateOperation | undefined
  providerOperationFor?(serverId: string, agent: SetupAgent): ProviderUpdateOperation | undefined
}

const hostInstallers: HostUpdateInstallers = {
  installProvider: (serverId, agent, installation) => hostSetupStore.sessionFor(serverId).installProviderUpdate(agent, installation),
  installSolus: (serverId) => hostUpdatesStore.install(serverId),
  cancelSolus: (serverId) => hostUpdatesStore.cancelUpdate(serverId),
  operationFor: (serverId) => hostUpdatesStore.operations.get(serverId),
  providerOperationFor: (serverId, agent) => hostUpdatesStore.providerUpdatesFor(serverId).find((provider) => provider.agent === agent)?.update,
}

export class HostUpdater {
  constructor(private readonly installers: HostUpdateInstallers = hostInstallers) {}
  readonly items = $state<HostUpdateRunItem[]>([])
  private readonly hostLocks = new Map<string, Promise<void>>()

  get isRunning(): boolean { return this.items.some((item) => this.outcomeOf(item).phase === 'running') }
  get isSettled(): boolean { return this.items.length > 0 && !this.isRunning }

  isUpdating(serverId: string, target: HostUpdateItem['target']): boolean {
    return this.items.some((item) => item.serverId === serverId && item.target === target && this.outcomeOf(item).phase === 'running')
  }

  outcomeOf(item: HostUpdateRunItem): HostUpdateOutcome {
    if (item.state === 'succeeded') return { phase: 'succeeded' }
    if (item.state === 'failed') return { phase: 'failed', error: item.error ?? 'The update failed.' }
    if (item.target !== 'solus' && item.providerUpdate) {
      const latest = this.installers.providerOperationFor?.(item.serverId, item.target)
      const operation = latest && latest.operationId === item.providerUpdate.operationId ? latest : item.providerUpdate
      if (operation.phase === 'succeeded') return { phase: 'succeeded' }
      if (operation.phase === 'failed') return { phase: 'failed', error: operation.message ?? 'The update failed.' }
      return { phase: 'running', operation: null }
    }
    if (item.state !== 'started') return { phase: 'running', operation: null }
    const operation = this.installers.operationFor(item.serverId)
    if (operation?.operationId !== item.operationId) return { phase: 'running', operation: null }
    if (isServerUpdateActive(operation)) return { phase: 'running', operation }
    if (operation.phase === 'succeeded') return { phase: 'succeeded' }
    return { phase: 'failed', error: operation.phase === 'cancelled' ? 'Cancelled.' : operation.message ?? 'The update failed.' }
  }

  update(updates: HostUpdateItem[]): Promise<void> {
    const hosts = new Map<string, HostUpdateRunItem[]>()
    const restartingHosts = new Set(updates.filter((update) => this.isUpdating(update.serverId, 'solus')
      || isServerUpdateActive(this.installers.operationFor(update.serverId))).map((update) => update.serverId))
    for (const update of updates) {
      if (restartingHosts.has(update.serverId) || this.isUpdating(update.serverId, update.target)) continue
      this.items.push({ ...update, state: 'queued', error: null, operationId: null })
      hosts.set(update.serverId, [...(hosts.get(update.serverId) ?? []), this.items[this.items.length - 1]])
    }
    return Promise.all([...hosts].map(([serverId, items]) => {
      const run = (this.hostLocks.get(serverId) ?? Promise.resolve()).then(() => this.runHost(items))
      this.hostLocks.set(serverId, run)
      return run.finally(() => { if (this.hostLocks.get(serverId) === run) this.hostLocks.delete(serverId) })
    })).then(() => {})
  }

  updateTarget(serverId: string, target: HostUpdateItem['target']): Promise<void> {
    return this.update(hostUpdatesStore.installableUpdatesFor(serverId).filter((item) => item.target === target))
  }

  installNative(serverId: string, agent: SetupAgent): Promise<void> {
    const check = hostUpdatesStore.providerUpdatesFor(serverId).find((provider) => provider.agent === agent)?.check
    if (check?.kind !== 'available') return Promise.resolve()
    return this.update([{ serverId, target: agent, version: check.latestVersion, installation: 'native' }])
  }

  async cancelWaiting(): Promise<string[]> {
    const waiting = this.items.filter((item) => item.target === 'solus' && this.outcomeOf(item).phase === 'running' && this.installers.operationFor(item.serverId)?.phase === 'waiting')
    const failures = await Promise.all(waiting.map((item) => this.installers.cancelSolus(item.serverId)))
    return failures.filter((failure) => failure !== null)
  }

  finish(): void { this.items.splice(0) }

  private async runHost(items: HostUpdateRunItem[]): Promise<void> {
    for (const item of items) {
      if (item.target === 'solus') continue
      item.state = 'running'
      const result = await this.installers.installProvider(item.serverId, item.target, item.installation)
      if (result && typeof result !== 'string') item.providerUpdate = result
      else this.settle(item, result)
    }
    const solus = items.find((item) => item.target === 'solus')
    if (!solus) return
    solus.state = 'running'
    const failure = await this.installers.installSolus(solus.serverId)
    const operation = this.installers.operationFor(solus.serverId)
    if (failure !== null || !operation) return this.settle(solus, failure ?? 'The host did not start the update.')
    solus.version = operation.version
    solus.operationId = operation.operationId
    solus.state = 'started'
  }

  private settle(item: HostUpdateRunItem, failure: string | null): void {
    item.state = failure === null ? 'succeeded' : 'failed'
    item.error = failure
  }
}

export const hostUpdater = new HostUpdater()
