import type { HostAccountState, HostAddressSharing } from '@solus/contracts/host-account'
import type { ConnectionsServerInfo } from '@solus/contracts/host-api'
import type { HostPolicies } from '@solus/contracts/host-policies'
import { watchHostResources } from '@solus/client-core/host-resource-watch'
import type { HostLoad, HostResources } from '@solus/contracts/host-resources'
import type {
  AgentUsageLimits,
  HostCapabilities,
  StartInfo,
  VoiceModelId,
  VoiceModelStatus,
} from '@solus/contracts/types'
import type { DetectedTools, HostFact, HostFactKey, HostFactValues, HostFacts, HostPresence } from '@solus/client-core/host-facts'
import type { HostBooleanCapability } from '@solus/client-core/host-capabilities'
import { hostRolesOf, type HostRole } from '@solus/client-core/host-roles'
import { serverConnections } from '@solus/client-core/server-connections'
import { hostCatalog } from '@solus/client-core/host-catalog'
import { hostName } from '@solus/client-core/host-name'
import { createSubscriber } from 'svelte/reactivity'
import { z } from 'zod'
import { HostStanding } from './host-standing.svelte'

const FACT_KEYS: readonly HostFactKey[] = ['capabilities', 'serverInfo', 'machine', 'usage', 'voiceModel', 'tools', 'policy', 'load', 'account', 'addressSharing']
const VOICE_MODEL_STORAGE_KEY = 'solus-host-voice-model'
const rememberedVoiceModelSchema = z.array(z.object({ hostId: z.string(), supported: z.boolean() }))
type RememberedVoiceModel = z.infer<typeof rememberedVoiceModelSchema>[number]

function readRememberedVoiceModels(): RememberedVoiceModel[] {
  try {
    const raw = globalThis.localStorage?.getItem(VOICE_MODEL_STORAGE_KEY)
    if (!raw) return []
    const parsed = rememberedVoiceModelSchema.safeParse(JSON.parse(raw))
    return parsed.success ? parsed.data : []
  } catch {
    return []
  }
}

function rememberedVoiceModel(hostId: string): boolean | undefined {
  return readRememberedVoiceModels().find((entry) => entry.hostId === hostId)?.supported
}

function rememberVoiceModel(hostId: string, supported: boolean): void {
  try {
    const storage = globalThis.localStorage
    if (!storage) return
    const entries = readRememberedVoiceModels()
    const index = entries.findIndex((entry) => entry.hostId === hostId)
    if (index !== -1 && entries[index]!.supported === supported) return
    if (index === -1) entries.push({ hostId, supported })
    else entries[index] = { hostId, supported }
    storage.setItem(VOICE_MODEL_STORAGE_KEY, JSON.stringify(entries))
  } catch {
  }
}

export class Host {
  #facts: HostFacts
  #usageWatchers = 0
  #releaseUsageWatch: (() => void) | null = null
  #stopFacts: () => void
  readonly #listeners = new Set<(key: HostFactKey) => void>()
  readonly #requested = new Set<HostFactKey>()
  readonly #subscribers = new Map<HostFactKey, () => void>()
  readonly #presenceListeners = new Set<() => void>()
  readonly #subscribeCatalog = createSubscriber((update) => hostCatalog.onChange(update))
  readonly #subscribePresence = createSubscriber((update) => {
    this.#presenceListeners.add(update)
    return () => { this.#presenceListeners.delete(update) }
  })

  constructor(
    readonly id: string,
    facts: HostFacts,
    private readonly assumedRoles: () => readonly HostRole[],
  ) {
    this.#facts = facts
    this.me = new HostStanding(id, () => this.serverInfo, () => this.presence === 'gone')
    this.#rememberVoiceCapability()
    this.#stopFacts = facts.subscribe((key) => this.#emit(key))
    for (const key of FACT_KEYS) {
      this.#subscribers.set(key, createSubscriber((update) => {
        const listener = (changed: HostFactKey) => { if (changed === key) update() }
        this.#listeners.add(listener)
        return () => { this.#listeners.delete(listener) }
      }))
    }
  }

  readonly me: HostStanding

  get presence(): HostPresence {
    this.#subscribePresence()
    return this.#facts.presence
  }

  get name(): string | undefined {
    this.#subscribeCatalog()
    const saved = hostCatalog.find(this.id) ?? hostCatalog.workspaceFor(this.id)
      ?? (this.presence === 'present' ? serverConnections.connectionFor(this.id)?.target : undefined)
    const capabilities = this.capabilityRecord
    return hostName(saved, capabilities?.name, capabilities?.environmentName)
  }

  get capabilities(): HostFact<HostCapabilities> { return this.#read('capabilities') }
  get serverInfo(): HostFact<ConnectionsServerInfo> { return this.#read('serverInfo') }
  get machine(): HostFact<StartInfo> { return this.#read('machine') }
  get usage(): HostFact<AgentUsageLimits[]> { return this.#read('usage') }
  get voiceModel(): HostFact<VoiceModelStatus> { return this.#read('voiceModel') }
  get tools(): HostFact<DetectedTools> { return this.#read('tools') }
  get load(): HostFact<HostLoad> { return this.#read('load') }
  get policy(): HostFact<HostPolicies> { return this.#read('policy') }
  get account(): HostFact<HostAccountState> { return this.#read('account') }
  get addressSharing(): HostFact<HostAddressSharing> { return this.#read('addressSharing') }

  get policies(): HostPolicies | undefined {
    const fact = this.policy
    return fact.state === 'ready' ? fact.value : undefined
  }

  get capabilityRecord(): HostCapabilities | undefined {
    const fact = this.capabilities
    return fact.state === 'ready' ? fact.value : undefined
  }

  supports(key: HostBooleanCapability): boolean {
    return this.capabilityRecord?.[key] === true
  }

  get hasDesktopHandlers(): boolean {
    return this.capabilityRecord?.desktopHandlers !== false
  }

  get serverInfoRecord(): ConnectionsServerInfo | undefined {
    const fact = this.serverInfo
    return fact.state === 'ready' ? fact.value : undefined
  }

  get machineInfo(): StartInfo | undefined {
    const fact = this.machine
    return fact.state === 'ready' ? fact.value : undefined
  }

  get roles(): readonly HostRole[] {
    if (this.presence === 'gone') return []
    const fact = this.serverInfo
    return hostRolesOf(fact.state === 'ready' ? fact.value : null, this.assumedRoles())
  }

  get transcribes(): boolean {
    const fact = this.capabilities
    if (fact.state === 'ready') return fact.value.voiceModel === true
    return rememberedVoiceModel(this.id) ?? true
  }

  get voiceStatus(): VoiceModelStatus {
    const fact = this.voiceModel
    if (fact.state === 'ready') return fact.value
    if (fact.state === 'error') return { state: 'error', error: fact.message }
    return { state: 'checking' }
  }

  get voiceReady(): boolean {
    return this.voiceStatus.state === 'ready'
  }

  get voiceProgressPct(): number | null {
    const status = this.voiceStatus
    return status.totalBytes && status.receivedBytes !== undefined
      ? Math.max(0, Math.min(100, Math.round(status.receivedBytes / status.totalBytes * 100)))
      : null
  }

  setBrowserControl(pageId: string, action: 'take' | 'release', generation: number): Promise<void> {
    return serverConnections.apiFor(this.id).browserSetControl(pageId, action, generation)
  }

  async retryVoiceModel(): Promise<void> {
    if (this.capabilityRecord?.voiceModel !== true) return
    this.#facts.set('voiceModel', await serverConnections.apiFor(this.id).voiceModelRetry())
  }

  async selectVoiceModel(modelId: VoiceModelId): Promise<void> {
    if (this.capabilityRecord?.voiceModel !== true) return
    this.#facts.set('voiceModel', await serverConnections.apiFor(this.id).voiceModelSelect(modelId))
  }

  refresh(key: HostFactKey, opts?: { maxAgeMs?: number; force?: boolean }): Promise<void> {
    return this.#facts.refresh(key, opts)
  }

  watchResources(onSample: (sample: HostResources | null) => void): () => void {
    return watchHostResources(serverConnections.apiFor(this.id), onSample)
  }

  watchUsage(): () => void {
    if (this.#usageWatchers++ === 0) this.#releaseUsageWatch = this.#facts.watchUsage()
    let released = false
    return () => {
      if (released) return
      released = true
      if (--this.#usageWatchers > 0) return
      this.#releaseUsageWatch?.()
      this.#releaseUsageWatch = null
    }
  }

  when<K extends HostFactKey>(key: K): Promise<HostFactValues[K]> {
    return this.#facts.when(key)
  }

  patchCapabilities(patch: Partial<HostCapabilities>): void {
    const current = this.#facts.value('capabilities')
    if (current) this.#facts.set('capabilities', { ...current, ...patch })
  }

  patchServerInfo(patch: Partial<ConnectionsServerInfo>): void {
    const current = this.#facts.value('serverInfo')
    if (current) this.#facts.set('serverInfo', { ...current, ...patch })
  }

  isBoundTo(facts: HostFacts): boolean {
    return this.#facts === facts
  }

  bind(facts: HostFacts): void {
    if (facts === this.#facts) return
    this.#stopFacts()
    this.#facts = facts
    this.#rememberVoiceCapability()
    this.#stopFacts = facts.subscribe((key) => this.#emit(key))
    if (this.#usageWatchers > 0) {
      this.#releaseUsageWatch?.()
      this.#releaseUsageWatch = facts.watchUsage()
    }
    for (const key of this.#requested) facts.ensure(key)
    for (const key of FACT_KEYS) this.#emit(key)
    for (const listener of Array.from(this.#presenceListeners)) listener()
  }

  #read<K extends HostFactKey>(key: K): HostFact<HostFactValues[K]> {
    this.#subscribers.get(key)?.()
    if (!this.#requested.has(key)) {
      this.#requested.add(key)
      const facts = this.#facts
      queueMicrotask(() => facts.ensure(key))
    }
    return this.#facts.get(key)
  }

  #rememberVoiceCapability(): void {
    const capabilities = this.#facts.value('capabilities')
    if (capabilities !== undefined) rememberVoiceModel(this.id, capabilities.voiceModel === true)
  }

  #emit(key: HostFactKey): void {
    if (key === 'capabilities') this.#rememberVoiceCapability()
    for (const listener of Array.from(this.#listeners)) listener(key)
  }
}
