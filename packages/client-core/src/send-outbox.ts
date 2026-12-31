import { z } from 'zod'
import type { PromptFileRef, PromptImageRef } from '@solus/contracts/types'
import { queueAttachmentSchema, queuedComposerSchema, type QueueAttachment, type QueuedComposer } from '@solus/contracts/session-queue'
import { forwardCompatibleArray } from './forward-compat'
import { HostGoneError, TransportDisconnectedError } from './rpc-error'

export interface OutboxPromptPayload {
  issueId?: string
  taskHostId?: string
  prompt: string
  displayPrompt: string
  delivery?: string
  goalObjective?: string
  imageAttachments?: Array<{ mimeType: string; dataUrl: string }>
  imageAttachmentRefs?: PromptImageRef[]
  fileAttachmentRefs?: PromptFileRef[]
  queueAttachments?: QueueAttachment[]
  queueAttachmentContext?: string
  queueComposer?: QueuedComposer
}

export interface OutboxRecord {
  clientPromptId: string
  sessionId: string
  accountScope?: string
  text: string
  enqueuedAt: number
  attempts: number
  lastError: string | null
  payload?: OutboxPromptPayload
}

const KEY_PREFIX = 'solus.sendOutbox.v1.'

export interface OutboxStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
}

const outboxRecordSchema = z.looseObject({
  clientPromptId: z.string().min(1),
  sessionId: z.string().min(1),
  accountScope: z.string().optional(),
  text: z.string().catch(''),
  enqueuedAt: z.number().catch(0),
  attempts: z.number().catch(0),
  lastError: z.string().nullable().catch(null),
  payload: z.looseObject({
    issueId: z.string().optional(),
    taskHostId: z.string().optional(),
    prompt: z.string(),
    displayPrompt: z.string().catch(''),
    delivery: z.string().optional().catch(undefined),
    goalObjective: z.string().optional().catch(undefined),
    queueAttachments: forwardCompatibleArray(queueAttachmentSchema).optional().catch(undefined),
    queueAttachmentContext: z.string().optional().catch(undefined),
    queueComposer: queuedComposerSchema.optional().catch(undefined),
    imageAttachments: forwardCompatibleArray(z.looseObject({
      mimeType: z.string(),
      dataUrl: z.string(),
    })).optional().catch(undefined),
    imageAttachmentRefs: forwardCompatibleArray(z.looseObject({
      mimeType: z.string(),
      hostPath: z.string(),
      name: z.string().optional(),
    })).optional().catch(undefined),
    fileAttachmentRefs: forwardCompatibleArray(z.looseObject({
      mimeType: z.string(),
      hostPath: z.string(),
      name: z.string(),
    })).optional().catch(undefined),
  }).optional().catch(undefined),
})
const outboxSchema = forwardCompatibleArray(outboxRecordSchema)


// oxlint-disable-next-line anti-slop/no-unknown-parameters
export function classifySendFailure(error: unknown): 'transient' | 'domain' {
  if (error instanceof HostGoneError) return 'domain'
  if (error instanceof TransportDisconnectedError) return 'transient'
  return 'domain'
}

export class SendOutbox {
  private draining = new Set<string>()

  constructor(private readonly storage: () => OutboxStorage = () => localStorage) {}

  enqueue(serverId: string, record: Omit<OutboxRecord, 'attempts' | 'lastError'>): boolean {
    const records = this.entriesFor(serverId)
    const entry: OutboxRecord = { ...record, attempts: 0, lastError: null }
    const at = records.findIndex((candidate) => candidate.clientPromptId === record.clientPromptId)
    if (at >= 0) records[at] = entry
    else records.push(entry)
    return this.#write(serverId, records)
  }

  entriesFor(serverId: string, accountScope?: string): OutboxRecord[] {
    let raw: string | null = null
    try {
      raw = this.storage().getItem(KEY_PREFIX + serverId)
    } catch {
      return []
    }
    if (!raw) return []
    try {
      const decoded = outboxSchema.safeParse(JSON.parse(raw))
      if (decoded.success) {
        const records = decoded.data as OutboxRecord[]
        return accountScope === undefined ? records : records.filter((entry) => entry.accountScope === undefined || entry.accountScope === accountScope)
      }
    } catch {}
    this.forgetHost(serverId)
    return []
  }

  remove(serverId: string, clientPromptId: string): void {
    const records = this.entriesFor(serverId)
      .filter((candidate) => candidate.clientPromptId !== clientPromptId)
    this.#write(serverId, records)
  }

  forgetHost(serverId: string): void {
    try {
      this.storage().removeItem(KEY_PREFIX + serverId)
    } catch {}
  }

  async drain(
    serverId: string,
    send: (record: OutboxRecord) => Promise<void>,
    accountScope?: string,
  ): Promise<void> {
    const key = JSON.stringify([serverId, accountScope])
    if (this.draining.has(key)) return
    this.draining.add(key)
    try {
      for (const record of this.entriesFor(serverId, accountScope)) {
        const records = this.entriesFor(serverId)
        const current = records.find((entry) => entry.clientPromptId === record.clientPromptId)
        if (!current || current.lastError !== null) continue
        if (accountScope !== undefined) {
          if (current.accountScope !== undefined && current.accountScope !== accountScope) continue
          if (current.accountScope === undefined) {
            current.accountScope = accountScope
            if (!this.#write(serverId, records)) return
          }
        }
        try {
          await send(current)
          this.remove(serverId, record.clientPromptId)
        } catch (error) {
          if (classifySendFailure(error) === 'transient') {
            this.#update(serverId, record.clientPromptId, (entry) => {
              entry.attempts += 1
            })
            return
          }
          this.#update(serverId, record.clientPromptId, (entry) => {
            entry.attempts += 1
            entry.lastError = error instanceof Error ? error.message : String(error)
          })
        }
      }
    } finally {
      this.draining.delete(key)
    }
  }

  retry(serverId: string, clientPromptId: string): void {
    this.#update(serverId, clientPromptId, (entry) => {
      entry.lastError = null
    })
  }

  #update(serverId: string, clientPromptId: string, mutate: (entry: OutboxRecord) => void): void {
    const records = this.entriesFor(serverId)
    const entry = records.find((candidate) => candidate.clientPromptId === clientPromptId)
    if (!entry) return
    mutate(entry)
    this.#write(serverId, records)
  }

  #write(serverId: string, records: OutboxRecord[]): boolean {
    try {
      this.storage().setItem(KEY_PREFIX + serverId, JSON.stringify(records))
      return true
    } catch {
      return false
    }
  }
}

export const sendOutbox = new SendOutbox()
