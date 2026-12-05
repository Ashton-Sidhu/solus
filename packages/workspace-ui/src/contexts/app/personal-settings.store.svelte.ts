
import {
  DEFAULT_PERSONAL_SETTINGS,
  addShowMeLens,
  EXECUTION_PREFERENCE_KEYS,
  MAX_SIDEBAR_MOTION_MS,
  MIN_ASSISTANT_TEXT_OPACITY,
  PERSONAL_SETTING_KEYS,
  PERSONAL_SETTING_SCHEMAS,
  type ExecutionPreferences,
  type PersonalSettingKey,
  type PersonalSettings,
  type PersonalSettingsDocument,
} from '@solus/contracts/settings'
import type { NotificationPreferences } from '@solus/contracts/notification-types'
import { z } from 'zod'
import { storedJson } from './device-settings.store.svelte'

const PROFILE_PREFIX = 'solus.personal-settings.v1:'
const ACTIVE_PROFILE_KEY = 'solus.personal-settings.active'
export const ANONYMOUS_PROFILE = 'anonymous'

export const personalProfileStorageKey = (accountKey: string): string => `${PROFILE_PREFIX}${accountKey}`

export interface PersonalChange {
  set: PersonalSettingsDocument
  reset: PersonalSettingKey[]
}

export type PersonalChangeOrigin = 'local' | 'remote' | 'profile'

const NUMBER_BOUNDS = new Map<PersonalSettingKey, { min: number; max: number; whole: ((value: number) => number) | null }>([
  ['fontSize', { min: 8, max: 32, whole: null }],
  ['codeFontSize', { min: 8, max: 32, whole: null }],
  ['documentFontSize', { min: 12, max: 40, whole: null }],
  ['promptFontSize', { min: 8, max: 32, whole: null }],
  ['sidebarCompletedRetentionDays', { min: 1, max: 365, whole: Math.floor }],
  ['sidebarMotionMs', { min: 0, max: MAX_SIDEBAR_MOTION_MS, whole: Math.round }],
  ['assistantTextOpacity', { min: MIN_ASSISTANT_TEXT_OPACITY, max: 100, whole: Math.round }],
])

function parseKey<K extends PersonalSettingKey>(key: K, value: PersonalSettings[K] | PersonalSettingsDocument[K] | number): PersonalSettings[K] | undefined {
  const parsed = PERSONAL_SETTING_SCHEMAS[key].safeParse(value)
  return parsed.success ? (parsed.data as PersonalSettings[K]) : undefined
}

function normalized<K extends PersonalSettingKey>(key: K, value: PersonalSettings[K]): PersonalSettings[K] | undefined {
  const bounds = NUMBER_BOUNDS.get(key)
  const number = z.number().safeParse(value)
  if (!bounds || !number.success) return parseKey(key, value)
  const whole = bounds.whole ? bounds.whole(number.data) : number.data
  return parseKey(key, Math.max(bounds.min, Math.min(bounds.max, whole)))
}

const storedProfileSchema = storedJson(z.looseObject({}).transform((stored) => {
  const document: PersonalSettingsDocument = {}
  for (const key of PERSONAL_SETTING_KEYS) {
    const parsed = PERSONAL_SETTING_SCHEMAS[key].safeParse(stored[key])
    if (parsed.success) Object.assign(document, { [key]: parsed.data })
  }
  return document
}))

type SettingValue = PersonalSettings[PersonalSettingKey] | undefined

function sameValue(left: SettingValue, right: SettingValue): boolean {
  return JSON.stringify(left) === JSON.stringify(right)
}

export class PersonalSettingsStore {
  values = $state<PersonalSettings>(structuredClone(DEFAULT_PERSONAL_SETTINGS))
  accountKey = $state(ANONYMOUS_PROFILE)
  homeHostId = $state<string | null>(null)
  settingsHostId: string | null = null
  private readonly settingsHostListeners = new Set<() => void>()
  private document: PersonalSettingsDocument = {}
  private readonly listeners = new Set<(change: PersonalChange, origin: PersonalChangeOrigin) => void>()

  constructor(private readonly storage: Storage = localStorage) {
    const remembered = storage.getItem(ACTIVE_PROFILE_KEY)
    const activeDocument = remembered ? this.readProfile(remembered) : null
    const active = activeDocument ? remembered ?? ANONYMOUS_PROFILE : ANONYMOUS_PROFILE
    const document = activeDocument ?? this.readProfile(ANONYMOUS_PROFILE) ?? {}
    this.accountKey = active
    this.document = document
    this.values = structuredClone({ ...DEFAULT_PERSONAL_SETTINGS, ...document })
    globalThis.window?.addEventListener?.('storage', (event: StorageEvent) => {
      if (event.key === personalProfileStorageKey(this.accountKey)) this.adoptDocument(this.readProfile(this.accountKey) ?? {}, 'profile')
    })
  }

  get isSignedIn(): boolean {
    return this.accountKey !== ANONYMOUS_PROFILE
  }

  get storedDocument(): PersonalSettingsDocument {
    return structuredClone(this.document)
  }

  get executionPreferences(): ExecutionPreferences {
    const preferences: ExecutionPreferences = {}
    for (const key of EXECUTION_PREFERENCE_KEYS) Object.assign(preferences, { [key]: $state.snapshot(this.values[key]) })
    return preferences
  }

  showSettingsHost(hostId: string | null): void {
    if (this.settingsHostId === hostId) return
    this.settingsHostId = hostId
    for (const listener of this.settingsHostListeners) listener()
  }

  onSettingsHostChange(listener: () => void): () => void {
    this.settingsHostListeners.add(listener)
    return () => { this.settingsHostListeners.delete(listener) }
  }

  onChange(listener: (change: PersonalChange, origin: PersonalChangeOrigin) => void): () => void {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  set<K extends PersonalSettingKey>(key: K, value: PersonalSettings[K]): boolean {
    const parsed = normalized(key, value)
    if (parsed === undefined) return false
    if (Object.hasOwn(this.document, key) && sameValue(this.document[key], parsed)) return true
    this.write(key, parsed)
    this.persist()
    this.emit({ set: { [key]: structuredClone(parsed) }, reset: [] }, 'local')
    return true
  }

  setMany(patch: PersonalSettingsDocument): boolean {
    const change: PersonalChange = { set: {}, reset: [] }
    for (const key of PERSONAL_SETTING_KEYS) {
      if (!Object.hasOwn(patch, key)) continue
      const value = parseKey(key, patch[key])
      if (value === undefined) return false
      if (!Object.hasOwn(this.document, key) || !sameValue(this.document[key], value)) Object.assign(change.set, { [key]: value })
    }
    const changed = PERSONAL_SETTING_KEYS.filter((key) => Object.hasOwn(change.set, key))
    if (changed.length === 0) return true
    for (const key of changed) {
      const value = parseKey(key, change.set[key])
      if (value !== undefined) this.write(key, value)
    }
    this.persist()
    this.emit(structuredClone(change), 'local')
    return true
  }

  setNotifications(next: NotificationPreferences): boolean {
    return this.set('notifications', next)
  }

  applyRemote(change: PersonalChange): void {
    const applied: PersonalChange = { set: {}, reset: [] }
    for (const key of PERSONAL_SETTING_KEYS) {
      if (!Object.hasOwn(change.set, key)) continue
      const value = parseKey(key, change.set[key])
      if (value === undefined) continue
      this.write(key, value)
      Object.assign(applied.set, { [key]: value })
    }
    for (const key of change.reset) {
      this.clear(key)
      applied.reset.push(key)
    }
    this.persist()
    this.emit(applied, 'remote')
  }

  adoptHostCopy(document: PersonalSettingsDocument): void {
    if (this.isSignedIn) return
    this.adoptDocument(document, 'remote')
    this.persist()
  }

  setAccount(accountKey: string | null): void {
    const next = accountKey ?? ANONYMOUS_PROFILE
    if (next === this.accountKey) return
    let document = this.readProfile(next)
    if (!document) {
      document = this.readProfile(ANONYMOUS_PROFILE) ?? {}
      this.writeProfile(next, document)
    }
    this.accountKey = next
    try { this.storage.setItem(ACTIVE_PROFILE_KEY, next) } catch {}
    this.adoptDocument(document, 'profile')
  }

  removeProfile(accountKey: string): void {
    if (accountKey === ANONYMOUS_PROFILE) return
    if (accountKey === this.accountKey) this.setAccount(null)
    try { this.storage.removeItem(personalProfileStorageKey(accountKey)) } catch {}
  }

  private adoptDocument(document: PersonalSettingsDocument, origin: PersonalChangeOrigin): void {
    const change: PersonalChange = { set: {}, reset: [] }
    for (const key of PERSONAL_SETTING_KEYS) {
      const stored = Object.hasOwn(document, key) ? parseKey(key, document[key]) : undefined
      if (stored !== undefined) {
        if (sameValue(this.values[key], stored)) Object.assign(this.document, { [key]: structuredClone(stored) })
        else {
          this.write(key, stored)
          Object.assign(change.set, { [key]: stored })
        }
        continue
      }
      if (sameValue(this.values[key], DEFAULT_PERSONAL_SETTINGS[key])) delete this.document[key]
      else {
        this.clear(key)
        change.reset.push(key)
      }
    }
    this.emit(change, origin)
  }

  private write<K extends PersonalSettingKey>(key: K, value: PersonalSettings[K]): void {
    Object.assign(this.document, { [key]: structuredClone(value) })
    this.values[key] = structuredClone(value)
  }

  private clear(key: PersonalSettingKey): void {
    delete this.document[key]
    Object.assign(this.values, { [key]: structuredClone(DEFAULT_PERSONAL_SETTINGS[key]) })
  }

  private emit(change: PersonalChange, origin: PersonalChangeOrigin): void {
    if (Object.keys(change.set).length === 0 && change.reset.length === 0) return
    for (const listener of this.listeners) listener(change, origin)
  }

  private readProfile(accountKey: string): PersonalSettingsDocument | null {
    const migrationKey = `${personalProfileStorageKey(accountKey)}:show-me.v1`
    const stored = this.storage.getItem(personalProfileStorageKey(accountKey))
    if (stored === null) {
      try { this.storage.setItem(migrationKey, 'done') } catch {}
      return null
    }
    const parsed = storedProfileSchema.safeParse(stored)
    const document = parsed.success ? parsed.data : {}
    if (this.storage.getItem(migrationKey) === 'done') return document
    const migrated = addShowMeLens(document)
    try {
      if (migrated !== document) this.storage.setItem(personalProfileStorageKey(accountKey), JSON.stringify(migrated))
      this.storage.setItem(migrationKey, 'done')
    } catch {}
    return migrated
  }

  private writeProfile(accountKey: string, document: PersonalSettingsDocument): void {
    try {
      this.storage.setItem(personalProfileStorageKey(accountKey), JSON.stringify(document))
    } catch {}
  }

  private persist(): void {
    this.writeProfile(this.accountKey, this.document)
  }
}
