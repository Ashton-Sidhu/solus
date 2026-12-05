import type { SolusAPI } from '@solus/contracts/host-api'
import {
  PERSON_HISTORY_BATCH_LIMIT,
  personHistoryKindOf,
  type PersonHistoryEntry,
} from '@solus/contracts/person-history'
import { isSolusApiId } from '@solus/contracts/uplink'
import type { HostEventSubscriber } from './host-event-subscriber'


export function workHistoryKey(workId: string): string {
  return `work:${workId}`
}

export function appHistoryKey(installationId: string, appId: string): string {
  return `app:${installationId}:${appId}`
}

export interface PersonHistoryHome {
  serverId: string
  api: Pick<SolusAPI, 'personHistoryRecord' | 'personHistoryList'>
  events: Pick<HostEventSubscriber, 'subscribe'>
}

export interface PersonHistoryHomeChoice {
  signedIn: boolean
  solusApiId: string | null
  deviceHostId: string | null
  defaultServerId: string | null
}

export function personHistoryHomeId(choice: PersonHistoryHomeChoice): string | null {
  if (choice.signedIn && choice.solusApiId) return choice.solusApiId
  if (choice.deviceHostId) return choice.deviceHostId
  return choice.defaultServerId && !isSolusApiId(choice.defaultServerId) ? choice.defaultServerId : null
}

export type PersonHistoryChange = readonly string[] | 'reset'

export interface PersonHistoryPorts {
  onChange(change: PersonHistoryChange): void
  batchDelayMs?: number
  now?(): number
}

export class PersonHistory {
  private times = new Map<string, number>()
  private pending = new Map<string, number>()
  private home: PersonHistoryHome | null = null
  private stopListening: (() => void) | null = null
  private readGeneration = 0
  private batchTimer: ReturnType<typeof setTimeout> | null = null
  private sending: Promise<void> | null = null

  constructor(private readonly ports: PersonHistoryPorts) {}

  get homeServerId(): string | null {
    return this.home?.serverId ?? null
  }

  openedAt(key: string): number | null {
    return this.times.get(key) ?? null
  }

  entries(): PersonHistoryEntry[] {
    return [...this.times].map(([key, openedAt]) => ({ key, openedAt })).sort((a, b) => b.openedAt - a.openedAt || a.key.localeCompare(b.key))
  }

  record(key: string, at = this.now()): void {
    if (!personHistoryKindOf(key)) return
    this.merge([{ key, openedAt: at }])
    if (at > (this.pending.get(key) ?? -1)) this.pending.set(key, at)
    this.scheduleBatch()
  }

  async useHome(home: PersonHistoryHome | null, carryFrom?: Pick<SolusAPI, 'personHistoryList'> | null): Promise<void> {
    if (home?.serverId === this.home?.serverId) return
    this.stopListening?.()
    this.stopListening = null
    this.home = home
    this.readGeneration += 1
    this.times.clear()
    this.ports.onChange('reset')
    if (!home) return
    this.stopListening = home.events.subscribe('personHistory.changed', ({ entries }) => {
      if (this.home === home) this.merge(entries)
    })
    if (carryFrom) {
      const carried = await carryFrom.personHistoryList().catch(() => [])
      if (this.home !== home) return
      for (const entry of carried) {
        if (entry.openedAt > (this.pending.get(entry.key) ?? -1)) this.pending.set(entry.key, entry.openedAt)
      }
      this.merge(carried)
    }
    await this.reload()
  }

  async reload(): Promise<void> {
    const home = this.home
    if (!home) return
    const generation = ++this.readGeneration
    const answer = await home.api.personHistoryList().catch(() => null)
    if (!answer || generation !== this.readGeneration || this.home !== home) return
    this.merge(answer)
    this.scheduleBatch()
  }

  async flush(): Promise<void> {
    if (this.batchTimer) clearTimeout(this.batchTimer)
    this.batchTimer = null
    while (this.sending) await this.sending
    const home = this.home
    if (!home || this.pending.size === 0) return
    const batch = [...this.pending].map(([key, openedAt]) => ({ key, openedAt }))
    this.pending.clear()
    this.sending = (async () => {
      for (let start = 0; start < batch.length; start += PERSON_HISTORY_BATCH_LIMIT) {
        const part = batch.slice(start, start + PERSON_HISTORY_BATCH_LIMIT)
        try {
          await home.api.personHistoryRecord(part)
        } catch {
          for (const entry of batch.slice(start)) {
            if (entry.openedAt > (this.pending.get(entry.key) ?? -1)) this.pending.set(entry.key, entry.openedAt)
          }
          return
        }
      }
    })()
    await this.sending
    this.sending = null
  }

  private scheduleBatch(): void {
    if (this.batchTimer || !this.home || this.pending.size === 0) return
    this.batchTimer = setTimeout(() => {
      this.batchTimer = null
      void this.flush()
    }, this.ports.batchDelayMs ?? 1_500)
  }

  private merge(entries: readonly PersonHistoryEntry[]): void {
    const moved: string[] = []
    for (const { key, openedAt } of entries) {
      if (openedAt <= (this.times.get(key) ?? -1)) continue
      this.times.set(key, openedAt)
      moved.push(key)
    }
    if (moved.length) this.ports.onChange(moved)
  }

  private now(): number {
    return this.ports.now?.() ?? Date.now()
  }
}
