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
import { hostSetupStore, type HostSetupSession } from './host-setup.store.svelte'
import { messageFor } from './lib/setup-rpc'
import { discoveredAddFailure } from './lib/add-over-ssh'
import type { PairingView } from './lib/host-onboarding'
import type { HostStageStep } from './lib/host-stage'

export interface OnboardingHost {
  id: string
  label: string
  /** The identity key SSH read from the host, so the stage can show which machine answered. */
  identityKey?: string
}

/**
 * The stage is one modal with two acts. Pairing is only reached when the host
 * arrives unpaired; a saved host opens straight into `setup`.
 */
export type StagePhase = 'pairing' | 'setup'


type ResolveApi = (serverId: string) => SolusAPI

/**
 * Host onboarding: the stage a host arrives through — the SSH handshake, and
 * then the rail that walks its setup one decision at a time.
 *
 * The setup work itself belongs to `hostSetupStore`, which the host page in
 * settings drives too. This store owns only the modal: which host it is open
 * on, which act it is in, and the pairing handshake.
 */
export class HostOnboardingStore {
  isOpen = $state(false)
  /**
   * The pairing runs inside first-run onboarding (one-page-onboarding decision 13),
   * not in this store's modal: the host step shows `HostPairingPanel`, and a paired
   * host is only saved, because onboarding sets up its agents and projects itself.
   */
  isEmbedded = $state(false)
  host = $state<OnboardingHost | null>(null)
  hostName = $state('')

  // ─── Pairing: the first act, only for a host that isn't saved yet ───
  phase = $state<StagePhase>('setup')
  pairingTarget = $state<DiscoveredServer | null>(null)
  pairingView = $state<PairingView>('connecting')
  /** True while a handshake attempt is in flight from one of the forms. */
  pairingBusy = $state(false)
  pairingError = $state('')
  sshTarget = $state('')
  sshPassword = $state('')
  pairCode = $state('')
  // ─── The timeline: steps left for later, and a done step opened again ───
  /** Steps the person left for later (Skip); a new host starts with none. */
  readonly skippedSteps = new SvelteSet<HostStageStep>()
  /** A done step the person opened again (Edit), until Continue. */
  reopenedStep = $state<HostStageStep | null>(null)

  /** Bumped per attempt so a superseded handshake can't land on a newer one. */
  private pairingGeneration = 0

  private readonly resolveApi: ResolveApi
  /** The session the rail is holding open, so `reset` releases the right one. */
  private retained: HostSetupSession | null = null

  constructor(resolveApi: ResolveApi = (serverId) => serverConnections.apiFor(serverId)) {
    this.resolveApi = resolveApi
  }

  /** The rail's whole setup act. Read through this — nothing is forwarded. */
  get setup(): HostSetupSession | null {
    return this.host ? hostSetupStore.sessionFor(this.host.id) : null
  }

  open(host: OnboardingHost): void {
    console.warn('[solus:stage] open', host.id, { phase: this.phase, isOpen: this.isOpen }, new Error().stack) // TEMP-DROP-DEBUG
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

  /**
   * Opens the same stage on a host that hasn't been paired yet. Pairing and
   * setup are one arrival, so the handshake runs in the stage the user ends up
   * working in rather than in a dialog that hands over to it.
   */
  openForDiscovered(server: DiscoveredServer, options: { isEmbedded?: boolean } = {}): void {
    console.warn('[solus:stage] openForDiscovered', server.name, new Error().stack) // TEMP-DROP-DEBUG
    // A host this device already holds opens on its setup: pairing it again would
    // take seconds over SSH and replace this device's credential, which drops every
    // wait on the host (a sign-in among them). Only a host that refuses it pairs again.
    const known = serversStore.servers.find((item) => item.installationId === server.installationId)
    if (known && known.readiness !== 'refused' && known.readiness !== 'gone') {
      // Onboarding's host step waits for this host to connect; it has nothing to pair.
      if (options.isEmbedded) return
      this.open({ id: known.id, label: known.label })
      return
    }
    this.reset()
    // A pair started elsewhere leaves justPairedServerId set with nothing to
    // consume it; clear it so a run-on hand-off can't fire on the previous one.
    serversStore.justPairedServerId = null
    this.pairingTarget = server
    this.hostName = server.name
    this.phase = 'pairing'
    this.isEmbedded = options.isEmbedded === true
    this.isOpen = true
    void this.pairTrustedOrBootstrap()
  }

  /** The ways that need no code and nobody at the host come first (`pairWithoutCode`);
   *  when neither works, the SSH handshake, and a code last. */
  private async pairTrustedOrBootstrap(): Promise<void> {
    const target = this.pairingTarget
    if (!target) return
    const generation = ++this.pairingGeneration
    this.pairingView = 'connecting'
    const server = await pairWithoutCode({ url: discoveredServerUrl(target), installationId: target.installationId, name: target.name, onTailnet: target.source === 'tailnet' })
    console.warn('[solus:stage] pairWithoutCode done', { paired: !!server, stale: generation !== this.pairingGeneration, isOpen: this.isOpen }) // TEMP-DROP-DEBUG
    if (generation !== this.pairingGeneration || !this.isOpen) return
    if (server) void this.adoptPairedHost(server, target)
    else void this.startSshBootstrap()
  }

  close(): void {
    console.warn('[solus:stage] close', { phase: this.phase }, new Error().stack) // TEMP-DROP-DEBUG
    this.isOpen = false
    this.isEmbedded = false
    // Setup work belongs to the host, not the modal. Keep its subscriptions and
    // promises alive so reopening shows the current install/auth state.
    if (this.phase === 'pairing') {
      this.reset()
    }
  }

  /** Whether this client has a connected host that can run the SSH bootstrap handshake. */
  get canUseSsh(): boolean {
    if (serverConnections.isLocalHostOff()) return false
    try {
      this.resolveApi(LOCAL_SERVER_ID)
      return true
    } catch {
      return false
    }
  }

  /** The handshake, from the first automatic attempt through every retry. */
  async startSshBootstrap(
    options: { targetOverride?: string; authSecret?: string } = {},
  ): Promise<void> {
    const target = this.pairingTarget
    if (!target) return
    // SSH bootstrap shells out from wherever "local" resolves: the desktop app
    // itself, or — on web — the connected server, which reaches the discovered
    // host with the user's own SSH access. Only a client with no host at all
    // falls back to pairing by code, as does a desktop with its local host off.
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
    // A retry from a form keeps the form on screen with a busy button; only the
    // first attempt earns the full-panel connecting state.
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
      console.warn('[solus:stage] ssh done', result.status, { stale: generation !== this.pairingGeneration, isOpen: this.isOpen }) // TEMP-DROP-DEBUG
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
        // No link is sent for a discovered server, which is dialed where it was found: any other answer is unexpected.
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

  /** Enter and the stage footer submit the visible pairing form identically. */
  submitCurrentPairingView(): void {
    if (this.pairingView === 'ssh-target') this.submitSshTarget()
    else if (this.pairingView === 'ssh-password') this.submitSshPassword()
    else if (this.pairingView === 'fallback') void this.submitPairCode()
    else if (this.pairingView === 'error') void this.startSshBootstrap()
  }

  /** For web, mobile, and anywhere SSH isn't on offer. */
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
        // A discovered name is the host's own advertisement, not the user's word
        // for the machine, so it must not outrank what the host reports later.
        reportedName: target.name,
      })
      void this.adoptPairedHost(server, target)
    } catch (err) {
      this.pairingError = messageFor(err)
    } finally {
      this.pairingBusy = false
    }
  }

  /**
   * The hinge between the two acts: the host is trusted, so the same stage
   * turns into its setup rail without ever closing.
   */
  /**
   * Setup reads the host only after the catalog has it: a read before the save
   * ends finds no host and fails as removed.
   */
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
    // A pair started from the run-on picker already has a destination — that
    // flow retargets the session itself, and this stage's "start working" would
    // move the whole app instead of the one tab the user asked about.
    if (serversStore.pendingRunOnRequesterId) {
      this.close()
      return
    }
    // Onboarding sets up the host's agents and projects in its own next steps; the
    // first host a browser pairs is where its new work runs.
    if (this.isEmbedded) {
      if (!serversStore.activeServerId) serversStore.switchTo(saved.id)
      this.close()
      return
    }
    this.open({ id: saved.id, label: saved.label || target.name, identityKey })
  }

  /** Skip: the open step waits for later, and the next one opens. */
  skipStep(step: HostStageStep): void {
    this.skippedSteps.add(step)
    if (this.reopenedStep === step) this.reopenedStep = null
  }

  /** Edit: a done or skipped step opens again. */
  reopenStep(step: HostStageStep): void {
    this.skippedSteps.delete(step)
    this.reopenedStep = step
  }

  /** Continue: the person is finished with the open step. */
  continueStep(): void {
    this.reopenedStep = null
  }

  private reset(): void {
    console.warn('[solus:stage] reset') // TEMP-DROP-DEBUG
    // Bumped so a handshake still in flight can't land on the next opening.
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
