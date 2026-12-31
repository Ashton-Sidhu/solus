import { SvelteSet } from 'svelte/reactivity'
import { serverConnections } from '@solus/client-core/server-connections'
import { LOCAL_SERVER_ID, serverFromSshAdd, type KnownHost } from '@solus/client-core/known-host'
import { pairServer } from '@solus/client-core/pairing'
import { defaultDeviceLabel } from '@solus/client-core/device-label'
import { unencryptedPasswordMessage } from '@solus/client-core/ssh-password'
import { discoveredServerUrl, serversStore } from '../../contexts'
import type { SolusAPI } from '@solus/contracts/host-api'
import type { DiscoveredServer } from '@solus/contracts/types'
import { pairWithoutCode } from '../fleet/add-machine'
import { newHostSettingsStore } from '../../contexts/app/new-host-settings.store.svelte'
import { hostSetupStore, type HostSetupSession } from './host-setup.store.svelte'
import { messageFor } from './lib/setup-rpc'
import { discoveredAddFailure } from './lib/add-over-ssh'
import type { PairingView } from './lib/host-onboarding'
import type { HostStageStep } from './lib/host-stage'

export interface OnboardingHost {
  id: string
  label: string
  identityKey?: string
}

export type StagePhase = 'pairing' | 'setup'


type ResolveApi = (serverId: string) => SolusAPI

export class HostOnboardingStore {
  isOpen = $state(false)
  isEmbedded = $state(false)
  host = $state<OnboardingHost | null>(null)
  hostName = $state('')

  phase = $state<StagePhase>('setup')
  pairingTarget = $state<DiscoveredServer | null>(null)
  pairingView = $state<PairingView>('connecting')
  pairingBusy = $state(false)
  pairingError = $state('')
  sshTarget = $state('')
  sshPassword = $state('')
  pairCode = $state('')
  readonly skippedSteps = new SvelteSet<HostStageStep>()
  reopenedStep = $state<HostStageStep | null>(null)

  private pairingGeneration = 0

  private readonly resolveApi: ResolveApi
  private retained: HostSetupSession | null = null

  constructor(resolveApi: ResolveApi = (serverId) => serverConnections.apiFor(serverId)) {
    this.resolveApi = resolveApi
  }

  get setup(): HostSetupSession | null {
    return this.host ? hostSetupStore.sessionFor(this.host.id) : null
  }

  open(host: OnboardingHost): void {
    console.warn('[solus:stage] open', host.id, { phase: this.phase, isOpen: this.isOpen }, new Error().stack)
    const isSameHost = this.phase === 'setup' && this.host?.id === host.id
    if (!isSameHost) {
      this.reset()
      const setup = hostSetupStore.sessionFor(host.id)
      this.retained = setup
      setup.retain()
    }
    this.host = host
    this.hostName = host.label
    this.phase = 'setup'
    this.isOpen = true
    const setup = hostSetupStore.sessionFor(host.id)
    void setup.refreshReadiness().then(() => {
      if (!isSameHost) void setup.runAutomaticSteps()
    })
  }

  openForDiscovered(server: DiscoveredServer, options: { isEmbedded?: boolean } = {}): void {
    console.warn('[solus:stage] openForDiscovered', server.name, new Error().stack)
    const known = serversStore.servers.find((item) => item.hostId === server.hostId)
    if (known && known.readiness !== 'refused' && known.readiness !== 'gone') {
      if (options.isEmbedded) return
      this.open({ id: known.id, label: known.label })
      return
    }
    this.reset()
    serversStore.justPairedServerId = null
    newHostSettingsStore.startAdd()
    this.pairingTarget = server
    this.hostName = server.name
    this.phase = 'pairing'
    this.isEmbedded = options.isEmbedded === true
    this.isOpen = true
    void this.pairTrustedOrBootstrap()
  }

  private async pairTrustedOrBootstrap(): Promise<void> {
    const target = this.pairingTarget
    if (!target) return
    const generation = ++this.pairingGeneration
    this.pairingView = 'connecting'
    const server = await pairWithoutCode({ url: discoveredServerUrl(target), hostId: target.hostId, name: target.name, onTailnet: target.source === 'tailnet' })
    console.warn('[solus:stage] pairWithoutCode done', { paired: !!server, stale: generation !== this.pairingGeneration, isOpen: this.isOpen })
    if (generation !== this.pairingGeneration || !this.isOpen) return
    if (server) void this.adoptPairedHost(server, target)
    else void this.startSshBootstrap()
  }

  close(): void {
    console.warn('[solus:stage] close', { phase: this.phase }, new Error().stack)
    this.isOpen = false
    this.isEmbedded = false
    if (this.phase === 'pairing') {
      this.reset()
    }
  }

  get canUseSsh(): boolean {
    if (serverConnections.isLocalHostOff()) return false
    try {
      this.resolveApi(LOCAL_SERVER_ID)
      return true
    } catch {
      return false
    }
  }

  async startSshBootstrap(
    options: { targetOverride?: string; authSecret?: string } = {},
  ): Promise<void> {
    const target = this.pairingTarget
    if (!target) return
    if (serverConnections.isLocalHostOff()) {
      this.useCodeFallback()
      return
    }
    let sshApi: SolusAPI
    try {
      sshApi = this.resolveApi(LOCAL_SERVER_ID)
    } catch {
      this.useCodeFallback()
      return
    }
    if (options.authSecret && !serverConnections.hasEncryptedConnection(LOCAL_SERVER_ID)) {
      this.pairingError = unencryptedPasswordMessage(this.hostName)
      return
    }
    const url = discoveredServerUrl(target)
    const generation = ++this.pairingGeneration
    if (options.targetOverride !== undefined) {
      this.pairingBusy = true
    } else {
      this.pairingView = 'connecting'
      this.pairingError = ''
    }

    try {
      const request: Parameters<typeof sshApi.hostsAddOverSsh>[0] = {
        discovered: target,
        deviceLabel: defaultDeviceLabel(),
        requestId: crypto.randomUUID(),
      }
      if (options.targetOverride) request.sshTarget = options.targetOverride
      if (options.authSecret) request.authSecret = options.authSecret
      const result = await sshApi.hostsAddOverSsh(request)
      console.warn('[solus:stage] ssh done', result.status, { stale: generation !== this.pairingGeneration, isOpen: this.isOpen })
      if (generation !== this.pairingGeneration || !this.isOpen) return

      if (result.status === 'session') {
        this.sshPassword = ''
        void this.adoptPairedHost(serverFromSshAdd(result, url), target, result.identityKey)
        return
      }

      if (result.status === 'needs-target') {
        this.sshTarget = result.candidates[0]?.target || result.defaultTarget
        this.pairingError = result.message
        this.pairingView = 'ssh-target'
        return
      }

      if (result.status !== 'needs-auth') {
        this.pairingError = discoveredAddFailure(result, target.name)
        this.pairingView = 'error'
        return
      }

      this.sshTarget = result.sshTarget
      this.pairingError = result.message
      this.sshPassword = ''
      this.pairingView = 'ssh-password'
    } catch (err) {
      if (generation !== this.pairingGeneration) return
      this.sshPassword = ''
      this.pairingError = messageFor(err)
      this.pairingView = 'error'
    } finally {
      if (generation === this.pairingGeneration) this.pairingBusy = false
    }
  }

  submitSshTarget(): void {
    const trimmed = this.sshTarget.trim()
    if (!trimmed) return
    void this.startSshBootstrap({ targetOverride: trimmed })
  }

  submitSshPassword(): void {
    const secret = this.sshPassword
    if (!secret) return
    this.sshPassword = ''
    void this.startSshBootstrap({
      targetOverride: this.sshTarget,
      authSecret: secret,
    })
  }

  submitCurrentPairingView(): void {
    if (this.pairingView === 'ssh-target') this.submitSshTarget()
    else if (this.pairingView === 'ssh-password') this.submitSshPassword()
    else if (this.pairingView === 'fallback') void this.submitPairCode()
    else if (this.pairingView === 'error') void this.startSshBootstrap()
  }

  useCodeFallback(): void {
    this.pairingGeneration++
    this.pairingBusy = false
    this.pairCode = ''
    this.sshPassword = ''
    this.pairingView = 'fallback'
  }

  async submitPairCode(): Promise<void> {
    const target = this.pairingTarget
    const trimmed = this.pairCode.trim()
    if (!target || !/^\d{6}$/.test(trimmed)) return
    const url = discoveredServerUrl(target)

    this.pairingBusy = true
    this.pairingError = ''
    try {
      const { server } = await pairServer({
        url,
        pairToken: trimmed,
        deviceLabel: defaultDeviceLabel(),
        reportedName: target.name,
      })
      void this.adoptPairedHost(server, target)
    } catch (err) {
      this.pairingError = messageFor(err)
    } finally {
      this.pairingBusy = false
    }
  }


  private async adoptPairedHost(
    server: KnownHost,
    target: DiscoveredServer,
    identityKey?: string,
  ): Promise<void> {
    const generation = this.pairingGeneration
    this.pairingBusy = true
    let saved: KnownHost
    try {
      saved = await serversStore.savePairedServer(server)
    } catch (err) {
      if (generation !== this.pairingGeneration || !this.isOpen) return
      this.pairingBusy = false
      this.pairingError = messageFor(err)
      this.pairingView = 'error'
      return
    }
    if (generation !== this.pairingGeneration || !this.isOpen) return
    this.pairingBusy = false
    if (serversStore.pendingRunOnRequesterId) {
      this.close()
      return
    }
    if (this.isEmbedded) {
      if (!serversStore.activeServerId) serversStore.switchTo(saved.id)
      this.close()
      return
    }
    this.open({ id: saved.id, label: saved.label || target.name, identityKey })
  }

  skipStep(step: HostStageStep): void {
    this.skippedSteps.add(step)
    if (this.reopenedStep === step) this.reopenedStep = null
  }

  reopenStep(step: HostStageStep): void {
    this.skippedSteps.delete(step)
    this.reopenedStep = step
  }

  continueStep(): void {
    this.reopenedStep = null
  }

  private reset(): void {
    console.warn('[solus:stage] reset')
    this.pairingGeneration += 1
    this.phase = 'setup'
    this.pairingTarget = null
    this.pairingView = 'connecting'
    this.pairingBusy = false
    this.pairingError = ''
    this.sshTarget = ''
    this.sshPassword = ''
    this.pairCode = ''
    this.skippedSteps.clear()
    this.reopenedStep = null
    this.retained?.release()
    this.retained = null
    this.host = null
  }
}

export const hostOnboardingStore = new HostOnboardingStore()
