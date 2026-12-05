import { z } from 'zod'
import type { SolusAPI } from '@solus/contracts/host-api'
import {
  PERSONAL_SETTING_KEYS,
  PERSONAL_SETTING_SCHEMAS,
  type PersonalSettingKey,
  type PersonalSettingsDocument,
  type PersonalSettingsPatch,
} from '@solus/contracts/settings'
import type { DocumentSyncStorage } from './document-sync'
import { HomeHostDocument } from './home-host-document'
import { isSolusApiId } from '@solus/contracts/uplink'


export interface PersonalSettingsHost {
  hostId: string
  api: Pick<SolusAPI, 'personalSettingsGet' | 'personalSettingsPatch' | 'personalSettingsChanged'>
}

export interface PersonalSettingsHostsPorts {
  readyHosts(): PersonalSettingsHost[]
  homeHostId(): string | null
  isSignedIn(): boolean
  document(): PersonalSettingsDocument
  adoptHostCopy(settings: PersonalSettingsDocument): void
  storage: DocumentSyncStorage
}

export function personalSettingsHomeId(choice: { deviceHostId: string | null; defaultServerId: string | null }): string | null {
  if (choice.deviceHostId) return choice.deviceHostId
  return choice.defaultServerId && !isSolusApiId(choice.defaultServerId) ? choice.defaultServerId : null
}

const keySchema = z.enum(PERSONAL_SETTING_KEYS as [PersonalSettingKey, ...PersonalSettingKey[]])

const pendingSchema = z.object({
  set: z.looseObject({}).transform((stored) => {
    const set: PersonalSettingsDocument = {}
    for (const key of PERSONAL_SETTING_KEYS) {
      const parsed = PERSONAL_SETTING_SCHEMAS[key].safeParse(stored[key])
      if (Object.hasOwn(stored, key) && parsed.success) Object.assign(set, { [key]: parsed.data })
    }
    return set
  }),
  reset: z.array(z.string()).transform((keys) => keys.flatMap((key) => keySchema.safeParse(key).data ?? [])),
})

function same<V>(left: V, right: V): boolean {
  return JSON.stringify(left) === JSON.stringify(right)
}

function ordered(document: PersonalSettingsDocument): PersonalSettingsDocument {
  const result: PersonalSettingsDocument = {}
  for (const key of PERSONAL_SETTING_KEYS) if (Object.hasOwn(document, key)) Object.assign(result, { [key]: document[key] })
  return result
}

function changeTo(current: PersonalSettingsDocument, desired: PersonalSettingsDocument): PersonalSettingsPatch {
  const reset = PERSONAL_SETTING_KEYS.filter((key) => Object.hasOwn(current, key) && !Object.hasOwn(desired, key))
  return { set: structuredClone(desired), reset }
}

export class PersonalSettingsHosts {
  private readonly accountCopies = new Map<string, string>()
  private readonly home: HomeHostDocument<PersonalSettingsDocument, PersonalSettingKey>
  private isNudging = false
  private nudgeAgain = false

  constructor(private readonly ports: PersonalSettingsHostsPorts) {
    this.home = new HomeHostDocument<PersonalSettingsDocument, PersonalSettingKey>({
      homeHostId: () => this.homeHostId,
      callsFor: (hostId) => {
        const host = ports.readyHosts().find((candidate) => candidate.hostId === hostId)
        return host ? {
          get: async () => (await host.api.personalSettingsGet()).settings,
          patch: async (change) => (await host.api.personalSettingsPatch(change)).settings.settings,
        } : null
      },
      document: () => ports.document(),
      adopt: (settings) => ports.adoptHostCopy(settings),
      storage: ports.storage,
      storageKey: (hostId) => `solus.personal-settings.pending.v1:${hostId}`,
      pendingSchema,
    }, () => ({}))
  }

  get homeHostId(): string | null {
    return this.ports.isSignedIn() ? null : this.ports.homeHostId()
  }

  refresh(): void {
    const ready = this.ports.readyHosts()
    for (const hostId of this.accountCopies.keys()) {
      if (!ready.some((host) => host.hostId === hostId)) this.accountCopies.delete(hostId)
    }
    if (this.ports.isSignedIn()) {
      this.home.forget()
      void this.nudge()
      return
    }
    this.accountCopies.clear()
    this.home.refresh()
  }

  recordLocalChange(change: PersonalSettingsPatch): void {
    this.home.recordLocalChange(change)
  }

  hostChanged(hostId: string): void {
    this.home.hostChanged(hostId)
  }

  accountChanged(): void {
    this.accountCopies.clear()
    this.home.forget()
    this.refresh()
  }


  private async nudge(): Promise<void> {
    if (this.isNudging) {
      this.nudgeAgain = true
      return
    }
    this.isNudging = true
    try {
      const desired = ordered(this.ports.document())
      const copy = JSON.stringify(desired)
      const hosts = this.ports.readyHosts().filter((host) => !isSolusApiId(host.hostId) && this.accountCopies.get(host.hostId) !== copy)
      await Promise.all(hosts.map(async (host) => {
        this.accountCopies.set(host.hostId, copy)
        try {
          const held = await host.api.personalSettingsChanged()
          if (held.followsAccount || same(ordered(held.settings), desired)) return
          await host.api.personalSettingsPatch(changeTo(held.settings, desired))
        } catch {
          if (this.accountCopies.get(host.hostId) === copy) this.accountCopies.delete(host.hostId)
        }
      }))
    } finally {
      this.isNudging = false
      if (this.nudgeAgain) {
        this.nudgeAgain = false
        void this.nudge()
      }
    }
  }
}
