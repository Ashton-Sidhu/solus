import { untrack } from 'svelte'
import { SvelteMap } from 'svelte/reactivity'
import { defaultDeviceLabel } from '@solus/client-core/device-label'
import { serverConnections } from '@solus/client-core/server-connections'
import { serverFromSshAdd } from '@solus/client-core/known-host'
import { sshAddStatusCard } from '@solus/client-core/ssh-progress'
import { unaddedDistros } from '@solus/client-core/wsl-distros'
import { wslHostLabel, type SshAddProgress, type WslDistro, type WslDistroList } from '@solus/contracts/remote-machines'
import type { StatusCardState } from '@solus/contracts/types'
import { hosts, serversStore } from '../../contexts'
import { forwardedHostsStore } from '../connections/forwarded-hosts.store.svelte'
import { wslAddOutcome } from './lib/add-wsl-distro'
import { messageFor } from './lib/setup-rpc'

export type DistroListing = { status: 'loading' } | WslDistroList

export type AddWslPhase = 'running' | 'failed' | 'done'

class AddWslDistroStore {
  readonly listings = new SvelteMap<string, DistroListing>()
  hostId = $state<string | null>(null)
  distro = $state('')
  phase = $state<AddWslPhase>('running')
  progress = $state<SshAddProgress[]>([])
  error = $state('')
  resultMessage = $state('')
  private attempt = 0
  private readonly watchers = new Map<string, number>()

  get defaultWindowsHostId(): string | null {
    const hostId = (hosts.device ?? hosts.runOn)?.id ?? null
    return hostId && isWindowsHost(hostId) ? hostId : null
  }

  get hostName(): string {
    return this.hostId ? hostLabelOf(this.hostId) : 'the Windows host'
  }

  get isAdding(): boolean {
    return this.hostId !== null && this.phase === 'running'
  }

  addableDistros(hostId: string): WslDistro[] {
    const listing = this.listings.get(hostId)
    const forwarded = forwardedHostsStore.hostsFor(hostId)
    if (listing?.status !== 'ready' || !forwarded) return []
    return unaddedDistros(listing.distros, forwarded)
  }

  watch(hostId: string): () => void {
    return untrack(() => {
      if (!isWindowsHost(hostId)) return () => {}
      const stopForwards = forwardedHostsStore.watch(hostId)
      const count = this.watchers.get(hostId) ?? 0
      this.watchers.set(hostId, count + 1)
      if (count === 0) void this.loadDistros(hostId)
      return () => {
        stopForwards()
        const left = (this.watchers.get(hostId) ?? 1) - 1
        if (left > 0) this.watchers.set(hostId, left)
        else this.watchers.delete(hostId)
      }
    })
  }

  get statusCard(): StatusCardState | null {
    if (!this.hostId) return null
    return sshAddStatusCard(this.progress, {
      target: wslHostLabel(this.distro),
      standing: this.phase,
      resultMessage: this.resultMessage,
      error: this.error,
    })
  }

  async add(hostId: string, distro: string): Promise<void> {
    if (this.isAdding) return
    const attempt = ++this.attempt
    const requestId = crypto.randomUUID()
    this.hostId = hostId
    this.distro = distro
    this.phase = 'running'
    this.progress = []
    this.error = ''
    this.resultMessage = ''
    serversStore.openAddServer('', 'wsl')
    const stopProgress = serverConnections.eventsFor(hostId).subscribe('host.sshProgress', (event) => {
      if (event.requestId === requestId && attempt === this.attempt) this.progress.push(event)
    })
    try {
      const result = await serverConnections.apiFor(hostId).hostsAddWsl({ distro, deviceLabel: defaultDeviceLabel(), requestId })
      if (attempt !== this.attempt) return
      const outcome = wslAddOutcome(result, hostId === hosts.device?.id, hostLabelOf(hostId))
      if (outcome.kind === 'failed' || result.status !== 'forwarded') {
        this.error = outcome.message
        this.phase = 'failed'
        return
      }
      if (outcome.kind === 'save-forwarded') await serversStore.savePairedServer(serverFromSshAdd(result, null))
      else void serversStore.copySettingsTo({ id: result.host.hostId, label: result.host.label })
      this.resultMessage = outcome.message
      this.phase = 'done'
      void forwardedHostsStore.load(hostId)
    } catch (err) {
      if (attempt !== this.attempt) return
      this.error = messageFor(err)
      this.phase = 'failed'
    } finally {
      stopProgress()
    }
  }

  retry(): void {
    if (this.hostId && this.phase === 'failed') void this.add(this.hostId, this.distro)
  }

  private async loadDistros(hostId: string): Promise<void> {
    if (!this.listings.has(hostId)) this.listings.set(hostId, { status: 'loading' })
    try {
      this.listings.set(hostId, await serverConnections.apiFor(hostId).hostsListWslDistros())
    } catch (err) {
      this.listings.set(hostId, { status: 'unavailable', message: messageFor(err) })
    }
  }
}

function hostLabelOf(hostId: string): string {
  return serversStore.hostFor(hostId)?.label || 'the Windows host'
}

export function isWindowsHost(hostId: string): boolean {
  const host = serversStore.hostFor(hostId)
  return !!host && 'os' in host && host.os === 'windows'
}

export const addWslDistroStore = new AddWslDistroStore()
