import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { dirname } from 'path'
import { z } from 'zod'
import {
  BUNDLED_MODEL_PROFILES,
  modelProfilesSchema,
  replaceModelProfiles,
  type ModelProfiles,
  type ModelProfilesStatus,
} from '@solus/contracts/types'
import { createLogger } from '../logger'
import { nextDailyRunAt, previousDailyRunAt } from './daily-schedule'

const log = createLogger('model-profiles', 'model-profiles-service.ts')

export const MODEL_PROFILES_URL = 'https://raw.githubusercontent.com/Ashton-Sidhu/solus/main/packages/contracts/src/model-profiles.json'
export const MODEL_PROFILES_CHECK_HOUR = 15
export const MODEL_PROFILES_CHECK_TIME_ZONE = 'America/New_York'
const MAX_TIMER_MS = 60 * 60_000
export const ON_DEMAND_CHECK_MIN_AGE_MS = 5 * 60_000

export async function downloadModelProfiles(): Promise<ModelProfiles> {
  const url = process.env.SOLUS_MODEL_PROFILES_URL || MODEL_PROFILES_URL
  const response = await fetch(url, { signal: AbortSignal.timeout(10_000) })
  if (!response.ok) throw new Error(`GitHub returned HTTP ${response.status} for the model list.`)
  const parsed = modelProfilesSchema.safeParse(await response.json())
  if (!parsed.success) throw new Error(UNREADABLE_LIST)
  return parsed.data
}

export const UNREADABLE_LIST = 'The published model list does not match this version of Solus. Update Solus to read it.'

const cachedModelProfilesSchema = z.object({ fetchedAt: z.number(), profiles: modelProfilesSchema })
type CachedModelProfiles = z.infer<typeof cachedModelProfilesSchema>

interface ModelProfilesServiceDeps {
  cachePath: string
  download(): Promise<ModelProfiles>
  publish(status: ModelProfilesStatus): void
  onProfilesChanged?: () => void
  now?: () => number
}

export class ModelProfilesService {
  status: ModelProfilesStatus = bundledStatus(null)
  private readonly now: () => number
  private pending: Promise<ModelProfilesStatus> | null = null
  private timer: ReturnType<typeof setTimeout> | null = null
  private stopped = false

  constructor(private readonly deps: ModelProfilesServiceDeps) {
    this.now = deps.now ?? Date.now
  }

  start(): void {
    this.stopped = false
    const cached = this.readCache()
    if (cached) {
      replaceModelProfiles(cached.profiles)
      this.status = { ...this.status, source: 'remote', fetchedAt: cached.fetchedAt, profiles: cached.profiles }
    }
    this.tick()
  }

  stop(): void {
    this.stopped = true
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
  }

  check(): Promise<ModelProfilesStatus> {
    return this.run(false)
  }

  checkIfStale(): Promise<ModelProfilesStatus> {
    if (this.pending) return this.pending
    const lastAsked = this.status.checkedAt ?? this.status.fetchedAt ?? -Infinity
    if (this.now() - lastAsked < ON_DEMAND_CHECK_MIN_AGE_MS) return Promise.resolve(this.status)
    return this.run(false)
  }

  refresh(): Promise<ModelProfilesStatus> {
    return this.run(true)
  }

  private run(clearCache: boolean): Promise<ModelProfilesStatus> {
    if (this.pending) return this.pending
    this.update({ checking: true })
    this.pending = (async () => {
      try {
        const profiles = await this.deps.download()
        const fetchedAt = this.now()
        this.writeCache({ fetchedAt, profiles })
        const changed = JSON.stringify(profiles) !== JSON.stringify(this.status.profiles)
        replaceModelProfiles(profiles)
        log.info('model_profiles_updated', { models: Object.values(profiles).reduce((count, models) => count + Object.keys(models ?? {}).length, 0) })
        this.update({ source: 'remote', fetchedAt, checkedAt: fetchedAt, checking: false, error: null, profiles })
        if (changed) this.deps.onProfilesChanged?.()
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        log.warn('model_profiles_check_failed', { error: message, clearCache })
        if (clearCache) {
          this.removeCache()
          replaceModelProfiles(BUNDLED_MODEL_PROFILES)
          this.update({ ...bundledStatus(this.now()), error: message })
        } else {
          this.update({ checkedAt: this.now(), checking: false, error: message })
        }
      }
      return this.status
    })().finally(() => { this.pending = null })
    return this.pending
  }

  private tick(): void {
    if (this.stopped) return
    const now = this.now()
    const lastAsked = this.status.checkedAt ?? this.status.fetchedAt ?? -Infinity
    if (lastAsked < previousDailyRunAt(now, MODEL_PROFILES_CHECK_HOUR, MODEL_PROFILES_CHECK_TIME_ZONE)) void this.check()
    const next = nextDailyRunAt(now, MODEL_PROFILES_CHECK_HOUR, MODEL_PROFILES_CHECK_TIME_ZONE)
    this.timer = setTimeout(() => this.tick(), Math.min(next - now, MAX_TIMER_MS))
    this.timer.unref?.()
  }

  private update(patch: Partial<ModelProfilesStatus>): void {
    this.status = { ...this.status, ...patch }
    if (!this.stopped) this.deps.publish(this.status)
  }

  private readCache(): CachedModelProfiles | null {
    let raw: string
    try { raw = readFileSync(this.deps.cachePath, 'utf8') } catch { return null }
    try {
      const cached = cachedModelProfilesSchema.safeParse(JSON.parse(raw))
      if (cached.success) return cached.data
    } catch {}
    log.warn('model_profiles_cache_ignored', { cachePath: this.deps.cachePath })
    return null
  }

  private writeCache(cached: CachedModelProfiles): void {
    mkdirSync(dirname(this.deps.cachePath), { recursive: true })
    writeFileSync(this.deps.cachePath, JSON.stringify(cached))
  }

  private removeCache(): void {
    rmSync(this.deps.cachePath, { force: true })
  }
}

function bundledStatus(checkedAt: number | null): ModelProfilesStatus {
  return { source: 'bundled', fetchedAt: null, checkedAt, checking: false, error: null, profiles: BUNDLED_MODEL_PROFILES }
}
