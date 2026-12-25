import { writeFile, rename } from 'node:fs/promises'
import type { HostActivityReport, HostRegistration, MachineSessionUse } from '@solus/contracts/uplink'
import { cloudApi, failureError } from '@solus/client-core/sdk/cloud-api'
import { httpClient } from '@solus/client-core/http-request'
import { apiTime } from '@solus/contracts/solus-api/records'
import type { FetchLike } from '../admission/access-tokens'
import type { HostCredential } from './host-credential'
import { createLogger } from '../logger'
import { hasManagedCompute } from './machine-kind'

const log = createLogger('main', 'managed-host-activity')


const REPORT_RENEW_MS = 60 * 60_000
const CHECK_MS = 30_000
const REQUEST_TIMEOUT_MS = 15_000
export const DUE_HOLD_LEAD_MS = 15 * 60_000
export const FOREGROUND_HOLD_GRACE_MS = 15 * 60_000

export function parseIdleTimeoutGraceMs(raw: string | undefined): number | null {
  if (raw === undefined || raw.trim() === '') return FOREGROUND_HOLD_GRACE_MS
  const minutes = Number(raw)
  if (!Number.isFinite(minutes) || minutes < 0) return FOREGROUND_HOLD_GRACE_MS
  if (minutes === 0) return null
  return Math.round(minutes * 60_000)
}

export interface ManagedHostActivityFacts {
  busy: boolean
  running: boolean
  nextDueAt: number | null
  lastForegroundAt: number | null
}

export function shouldHold(
  facts: ManagedHostActivityFacts,
  now: number,
  foregroundHoldGraceMs: number | null = FOREGROUND_HOLD_GRACE_MS,
): boolean {
  if (foregroundHoldGraceMs === null) return true
  return facts.busy
    || (facts.lastForegroundAt !== null && now - facts.lastForegroundAt <= foregroundHoldGraceMs)
    || (facts.nextDueAt !== null && facts.nextDueAt - now <= DUE_HOLD_LEAD_MS)
}

export interface ManagedHostActivityDeps {
  isBusy: () => boolean
  isRunning?: (now: number) => boolean
  nextDueAt: () => number | null
  lastForegroundAt: () => number | null
  sessionUse?: () => Promise<MachineSessionUse[]>
  registration: () => HostRegistration | null
  credential: () => Pick<HostCredential, 'hostAccessToken'> | null
  fetchImpl?: FetchLike
  now?: () => number
  activityFile?: string
  foregroundHoldGraceMs?: number | null
}

export class ManagedHostActivity {
  private reported: HostActivityReport | null = null
  private reportedAt = 0
  private lastBusyAt: number | null = null
  private lastRunningAt: number | null = null
  private timer: ReturnType<typeof setInterval> | null = null
  private checking: Promise<void> | null = null

  constructor(private readonly deps: ManagedHostActivityDeps) {}

  start(): void {
    if (this.timer) return
    void this.check()
    this.timer = setInterval(() => void this.check(), CHECK_MS)
    this.timer.unref?.()
  }

  async stop(): Promise<void> {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
    await this.checking
  }

  check(): Promise<void> {
    this.checking ??= this.checkNow().finally(() => { this.checking = null })
    return this.checking
  }

  private async checkNow(): Promise<void> {
    if (!hasManagedCompute()) {
      return
    }
    const now = this.now()
    const facts: ManagedHostActivityFacts = { busy: this.deps.isBusy(), running: this.deps.isRunning?.(now) ?? false, nextDueAt: this.deps.nextDueAt(), lastForegroundAt: this.deps.lastForegroundAt() }
    const graceMs = this.deps.foregroundHoldGraceMs !== undefined
      ? this.deps.foregroundHoldGraceMs
      : parseIdleTimeoutGraceMs(process.env.SOLUS_IDLE_TIMEOUT_MINUTES)
    const hold = shouldHold(facts, now, graceMs)
    const activityFile = this.deps.activityFile ?? (process.env.SOLUS_MANAGED_RUNTIME === 'cloudflare' ? '/run/solus-managed/activity.json' : null)
    if (activityFile) {
      try {
        await writeFile(`${activityFile}.tmp`, JSON.stringify({ at: now, hold, nextWakeAt: facts.nextDueAt }), { mode: 0o600 })
        await rename(`${activityFile}.tmp`, activityFile)
      } catch (error) {
        log.warn('host_activity_file_failed', { error: error instanceof Error ? error.message : String(error) })
      }
    }
    if (facts.busy) this.lastBusyAt = now
    if (facts.running) this.lastRunningAt = now
    await this.report({
      busy: facts.busy,
      nextWakeAt: facts.nextDueAt === null ? null : apiTime(facts.nextDueAt),
      lastBusyAt: this.lastBusyAt === null ? null : apiTime(this.lastBusyAt),
      running: facts.running,
      lastRunningAt: this.lastRunningAt === null ? null : apiTime(this.lastRunningAt),
      sessionUse: await this.deps.sessionUse?.(),
    }, now)
  }

  private async report(next: HostActivityReport, now: number): Promise<void> {
    const unchanged = this.reported && this.reported.busy === next.busy && this.reported.running === next.running && this.reported.nextWakeAt === next.nextWakeAt
      && peopleOf(this.reported) === peopleOf(next)
    if (unchanged && now - this.reportedAt < REPORT_RENEW_MS) return
    const registration = this.deps.registration()
    const credential = registration ? this.deps.credential() : null
    if (!registration || !credential) return
    const cloud = cloudApi(httpClient({ baseUrl: registration.directoryUrl, token: () => credential.hostAccessToken(), timeoutMs: REQUEST_TIMEOUT_MS, fetch: this.deps.fetchImpl }))
    const answer = await cloud.reportHostActivity({ path: { hostId: registration.hostId }, body: next })
    if (answer.kind !== 'ok') {
      log.warn(answer.kind === 'unreachable' ? 'host_activity_report_failed' : 'host_activity_report_refused', { error: failureError(answer).message })
      return
    }
    this.reported = next
    this.reportedAt = now
  }

  private now(): number {
    return this.deps.now?.() ?? Date.now()
  }
}

const peopleOf = (report: HostActivityReport): string => (report.sessionUse ?? []).map((use) => use.userId ?? '').sort().join(',')
