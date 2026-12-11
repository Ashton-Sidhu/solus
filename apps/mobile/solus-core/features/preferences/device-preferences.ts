import { keepEqual } from '@solus/client-core/keep-equal'
import type { z } from 'zod'
import { Listeners } from '../../lib/listeners'
import type { KeyValueStore } from '../../platform/ports'

export const DEVICE_PREFERENCES_KEY = 'solus.mobile.devicePreferences'

export interface DevicePreferenceField<T> {
  readonly key: string
  readonly schema: z.ZodType<T>
}

interface ReadValue<T> {
  readonly value: T | undefined
}

function readSaved(storage: KeyValueStore): Map<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(storage.getItem(DEVICE_PREFERENCES_KEY) ?? 'null')
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return new Map()
    return new Map(Object.entries(parsed))
  } catch {
    return new Map()
  }
}

export class DevicePreferences {
  readonly changes = new Listeners()
  private readonly saved: Map<string, unknown>
  private readonly read = new Map<string, WeakMap<object, ReadValue<unknown>>>()
  private readonly listeners = new Map<string, Set<() => void>>()
  private writeTimer: ReturnType<typeof setTimeout> | null = null

  constructor(
    private readonly storage: KeyValueStore,
    private readonly writeDelayMs = 250,
  ) {
    this.saved = readSaved(storage)
  }

  get<T>(field: DevicePreferenceField<T>): T | undefined {
    let ofKey = this.read.get(field.key)
    if (!ofKey) {
      ofKey = new WeakMap()
      this.read.set(field.key, ofKey)
    }
    const held = ofKey.get(field)
    if (held) return held.value as T | undefined
    const raw = this.saved.get(field.key)
    const parsed = raw === undefined ? undefined : field.schema.safeParse(raw)
    const value = parsed?.success ? parsed.data : undefined
    ofKey.set(field, { value })
    return value
  }

  set<T>(field: DevicePreferenceField<T>, value: T | undefined): void {
    const current = this.get(field)
    if (value === current || (value !== undefined && current !== undefined && keepEqual(value, current) === current)) return
    if (value === undefined) this.saved.delete(field.key)
    else this.saved.set(field.key, value)
    this.read.set(field.key, new WeakMap<object, ReadValue<unknown>>([[field, { value }]]))
    for (const listener of Array.from(this.listeners.get(field.key) ?? [])) listener()
    this.changes.notify()
    this.writeTimer ??= setTimeout(() => this.flush(), this.writeDelayMs)
  }

  subscribe(key: string, listener: () => void): () => void {
    const readers = this.listeners.get(key) ?? new Set<() => void>()
    this.listeners.set(key, readers)
    readers.add(listener)
    return () => {
      readers.delete(listener)
      if (readers.size === 0 && this.listeners.get(key) === readers) this.listeners.delete(key)
    }
  }

  flush(): void {
    if (this.writeTimer === null) return
    clearTimeout(this.writeTimer)
    this.writeTimer = null
    try {
      this.storage.setItem(DEVICE_PREFERENCES_KEY, JSON.stringify(Object.fromEntries(this.saved)))
    } catch (error) {
      console.error('device preferences save failed', error)
    }
  }
}
