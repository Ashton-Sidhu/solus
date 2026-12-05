import { z } from 'zod'
import type { SolusAPI } from '@solus/contracts/host-api'
import { hostConfigPatchSchema, sharedHostConfigOf, type HostConfigPatch } from '@solus/contracts/host-config'
import {
  PERSONAL_SETTING_KEYS,
  PERSONAL_SETTING_SCHEMAS,
  type HostPersonalSettings,
  type PersonalSettingKey,
  type PersonalSettingsDocument,
  type PersonalSettingsPatch,
} from '@solus/contracts/settings'
import { isSolusApiId } from '@solus/contracts/uplink'
import type { DocumentSyncStorage } from './document-sync'
import { HostRpcError } from './rpc-error'


export interface SettingsSyncHost {
  api: Pick<SolusAPI, 'personalSettingsGet' | 'personalSettingsPatch' | 'personalSettingsSyncSet' | 'configGet' | 'configUpdate'>
  mayWriteHostConfig(): boolean
}

export interface SettingsSyncHostsPorts {
  knownHostIds(): string[]
  readyHost(hostId: string): SettingsSyncHost | null
  isSignedIn(): boolean
  copySourceId(): string | null
  storage: DocumentSyncStorage
  onSwitchesChange?(): void
}

interface Pending {
  syncSettings?: boolean
  copyFrom?: string
  personal: PersonalSettingsPatch
  hostConfig: HostConfigPatch
}

const STORAGE_PREFIX = 'solus.settings-sync.pending.v1:'

const personalKeySchema = z.enum(PERSONAL_SETTING_KEYS as [PersonalSettingKey, ...PersonalSettingKey[]])

const pendingSchema = z.object({
  syncSettings: z.boolean().optional(),
  copyFrom: z.string().min(1).optional(),
  personal: z.object({
    set: z.looseObject({}).transform((stored) => {
      const set: PersonalSettingsDocument = {}
      for (const key of PERSONAL_SETTING_KEYS) {
        const parsed = PERSONAL_SETTING_SCHEMAS[key].safeParse(stored[key])
        if (Object.hasOwn(stored, key) && parsed.success) Object.assign(set, { [key]: parsed.data })
      }
      return set
    }),
    reset: z.array(z.string()).transform((keys) => keys.flatMap((key) => personalKeySchema.safeParse(key).data ?? [])),
  }),
  hostConfig: z.looseObject({}).transform((stored) => sharedHostConfigOf(hostConfigPatchSchema.safeParse(stored).data ?? {})),
})

function emptyPending(): Pending {
  return { personal: { set: {}, reset: [] }, hostConfig: {} }
}

function same<V>(left: V, right: V): boolean {
  return JSON.stringify(left) === JSON.stringify(right)
}

function sorted(document: PersonalSettingsDocument): [string, unknown][] {
  return Object.entries(document).sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
}

function hasPersonalChange(change: PersonalSettingsPatch): boolean {
  return Object.keys(change.set).length > 0 || change.reset.length > 0
}

function mergePersonal(pending: PersonalSettingsPatch, change: PersonalSettingsPatch): void {
  const setKeys = Object.keys(change.set)
  pending.reset = pending.reset.filter((key) => !setKeys.includes(key))
  Object.assign(pending.set, structuredClone(change.set))
  for (const key of change.reset) {
    delete pending.set[key]
    if (!pending.reset.includes(key)) pending.reset.push(key)
  }
}

function mergeHostConfigPatch(pending: HostConfigPatch, patch: HostConfigPatch): HostConfigPatch {
  const { otel, solusTools, ...rest } = structuredClone(patch)
  Object.assign(pending, rest)
  if (otel) pending.otel = { ...pending.otel, ...otel }
  if (solusTools) pending.solusTools = { ...pending.solusTools, ...solusTools }
  return pending
}

function applied(copy: PersonalSettingsDocument, change: PersonalSettingsPatch): PersonalSettingsDocument {
  const result = structuredClone(copy)
  for (const key of change.reset) delete result[key]
  return Object.assign(result, structuredClone(change.set))
}

function changeTo(current: PersonalSettingsDocument, desired: PersonalSettingsDocument): PersonalSettingsPatch {
  const reset = PERSONAL_SETTING_KEYS.filter((key) => Object.hasOwn(current, key) && !Object.hasOwn(desired, key))
  return { set: structuredClone(desired), reset }
}

export class SettingsSyncHosts {
  private readonly switches = new Map<string, boolean>()
  private readonly read = new Set<string>()
  private readonly sending = new Set<string>()
  private readonly sendAgain = new Set<string>()

  constructor(private readonly ports: SettingsSyncHostsPorts) {}

  switchOf(hostId: string): boolean | null {
    return this.switches.get(hostId) ?? null
  }

  refresh(): void {
    for (const hostId of [...this.read]) if (!this.ports.readyHost(hostId)) this.read.delete(hostId)
    if (this.ports.isSignedIn()) return
    for (const hostId of this.ports.knownHostIds()) {
      if (isSolusApiId(hostId) || !this.ports.readyHost(hostId)) continue
      if (!this.read.has(hostId) || this.hasPending(hostId)) void this.send(hostId)
    }
  }

  hostChanged(hostId: string): void {
    this.read.delete(hostId)
    if (!this.ports.isSignedIn()) void this.send(hostId)
  }

  async setSwitch(hostId: string, syncSettings: boolean): Promise<void> {
    const host = this.ports.readyHost(hostId)
    if (!host) throw new Error('This host cannot be reached now.')
    const held = await host.api.personalSettingsSyncSet(syncSettings)
    this.learnSwitch(hostId, held.syncSettings)
    if (!held.syncSettings) this.dropQueuedSettings(hostId)
  }

  hostAdded(hostId: string, choice: { syncSettings: boolean; fromHostId?: string | null }): void {
    if (this.ports.isSignedIn() || isSolusApiId(hostId)) return
    const source = this.ports.copySourceId() ?? choice.fromHostId ?? null
    const pending: Pending = emptyPending()
    pending.syncSettings = choice.syncSettings
    if (choice.syncSettings && source && source !== hostId) pending.copyFrom = source
    this.store(hostId, pending)
    this.learnSwitch(hostId, choice.syncSettings)
    this.read.delete(hostId)
    void this.send(hostId)
  }

  personalChanged(fromHostId: string, change: PersonalSettingsPatch): void {
    if (!hasPersonalChange(change)) return
    this.spread(fromHostId, (pending) => mergePersonal(pending.personal, change))
  }

  hostConfigChanged(fromHostId: string, patch: HostConfigPatch): void {
    const shared = sharedHostConfigOf(patch)
    if (Object.keys(shared).length === 0) return
    this.spread(fromHostId, (pending) => mergeHostConfigPatch(pending.hostConfig, shared))
  }

  forget(hostId: string): void {
    this.ports.storage.removeItem(STORAGE_PREFIX + hostId)
    this.read.delete(hostId)
    if (this.switches.delete(hostId)) this.ports.onSwitchesChange?.()
  }

  private spread(fromHostId: string, add: (pending: Pending) => void): void {
    if (this.ports.isSignedIn() || this.switchOf(fromHostId) === false) return
    for (const hostId of this.ports.knownHostIds()) {
      if (hostId === fromHostId || isSolusApiId(hostId) || this.switchOf(hostId) === false) continue
      const pending = this.pending(hostId)
      add(pending)
      this.store(hostId, pending)
      void this.send(hostId)
    }
  }

  private async send(hostId: string): Promise<void> {
    if (this.sending.has(hostId)) {
      this.sendAgain.add(hostId)
      return
    }
    const host = this.ports.readyHost(hostId)
    if (!host || this.ports.isSignedIn()) return
    this.sending.add(hostId)
    try {
      let pending = this.pending(hostId)
      let held: HostPersonalSettings
      if (pending.syncSettings !== undefined) {
        held = await host.api.personalSettingsSyncSet(pending.syncSettings)
        const now = this.pending(hostId)
        delete now.syncSettings
        this.store(hostId, now)
      } else {
        held = await host.api.personalSettingsGet()
      }
      this.read.add(hostId)
      this.learnSwitch(hostId, held.syncSettings)
      pending = this.pending(hostId)
      if (!held.syncSettings) {
        this.dropQueuedSettings(hostId)
        return
      }
      let personal = pending.personal
      let hostConfig = pending.hostConfig
      if (pending.copyFrom) {
        const source = this.ports.readyHost(pending.copyFrom)
        if (!source) return
        const [copy, config] = await Promise.all([source.api.personalSettingsGet(), source.api.configGet()])
        personal = changeTo(held.settings, applied(copy.settings, pending.personal))
        hostConfig = mergeHostConfigPatch(sharedHostConfigOf(config.config), pending.hostConfig)
      }
      if (hasPersonalChange(personal) && !same(sorted(applied(held.settings, personal)), sorted(held.settings))) {
        await host.api.personalSettingsPatch(personal)
      }
      if (Object.keys(hostConfig).length > 0 && host.mayWriteHostConfig()) {
        try {
          await host.api.configUpdate(hostConfig)
        } catch (error) {
          if (!(error instanceof HostRpcError)) throw error
        }
      }
      this.dropSent(hostId, pending)
    } catch {
      this.read.delete(hostId)
    } finally {
      this.sending.delete(hostId)
      if (this.sendAgain.delete(hostId)) void this.send(hostId)
    }
  }

  private learnSwitch(hostId: string, syncSettings: boolean): void {
    if (this.switches.get(hostId) === syncSettings) return
    this.switches.set(hostId, syncSettings)
    this.ports.onSwitchesChange?.()
  }

  private dropQueuedSettings(hostId: string): void {
    const now = this.pending(hostId)
    this.store(hostId, now.syncSettings === undefined ? emptyPending() : { ...emptyPending(), syncSettings: now.syncSettings })
  }

  private dropSent(hostId: string, sent: Pending): void {
    const now = this.pending(hostId)
    if (now.copyFrom === sent.copyFrom) delete now.copyFrom
    for (const [key, value] of Object.entries(sent.personal.set)) {
      if (Object.hasOwn(now.personal.set, key) && same(Object.getOwnPropertyDescriptor(now.personal.set, key)?.value, value)) Reflect.deleteProperty(now.personal.set, key)
    }
    now.personal.reset = now.personal.reset.filter((key) => !sent.personal.reset.includes(key))
    for (const [key, value] of Object.entries(sent.hostConfig)) {
      if (Object.hasOwn(now.hostConfig, key) && same(Object.getOwnPropertyDescriptor(now.hostConfig, key)?.value, value)) Reflect.deleteProperty(now.hostConfig, key)
    }
    this.store(hostId, now)
  }

  private hasPending(hostId: string): boolean {
    return this.ports.storage.getItem(STORAGE_PREFIX + hostId) !== null
  }

  private pending(hostId: string): Pending {
    const raw = this.ports.storage.getItem(STORAGE_PREFIX + hostId)
    if (!raw) return emptyPending()
    try {
      const parsed = pendingSchema.safeParse(JSON.parse(raw))
      return parsed.success ? parsed.data : emptyPending()
    } catch {
      return emptyPending()
    }
  }

  private store(hostId: string, pending: Pending): void {
    const isEmpty = pending.syncSettings === undefined && !pending.copyFrom
      && !hasPersonalChange(pending.personal) && Object.keys(pending.hostConfig).length === 0
    if (isEmpty) this.ports.storage.removeItem(STORAGE_PREFIX + hostId)
    else this.ports.storage.setItem(STORAGE_PREFIX + hostId, JSON.stringify(pending))
  }
}
