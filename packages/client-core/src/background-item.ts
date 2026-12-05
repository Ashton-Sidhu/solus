


import type { HostEventMap, HostEventName } from '@solus/contracts/host-events'
import type { HostApi } from './host-api'

export type BackgroundItemState = 'running' | 'waiting' | 'attention' | 'ended' | 'stopped' | 'failed'

export interface BackgroundItemAction {
  id: string
  label: string
  busyLabel: string
  stops?: boolean
}

export interface BackgroundItem {
  key: string
  label: string
  detail: string
  state: BackgroundItemState
  startedAt: number | null
  actions: BackgroundItemAction[]
  stopLabel: string
}

export interface BackgroundRecord {
  readonly id: string
  readonly sessionId: string
  readonly updatedAt: number
}

export type SessionRecordTopic = { [Name in HostEventName]: HostEventMap[Name] extends { sessionId: string } ? Name : never }[HostEventName]

export interface BackgroundKind<T extends BackgroundRecord, Topic extends SessionRecordTopic = SessionRecordTopic> {
  item(record: T): BackgroundItem
  isLive(record: T): boolean
  list(api: HostApi, sessionId: string): Promise<T[]>
  readonly topic: Topic
  recordOf(event: HostEventMap[Topic]): T
}

export function shownBackgroundRecords<T extends BackgroundRecord>(kind: BackgroundKind<T>, records: readonly T[], since: number): T[] {
  return records.filter((record) => kind.isLive(record) || record.updatedAt >= since)
}
