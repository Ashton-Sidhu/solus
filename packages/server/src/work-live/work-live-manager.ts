import * as Y from 'yjs'
import type { HostEventMap } from '@solus/contracts/host-events'
import type { Attribution } from '@solus/contracts/user'
import {
  base64ToBytes,
  bytesToBase64,
  type WorkLiveLock,
  type WorkLiveOpenRequest,
  type WorkLiveOpenResult,
  type WorkLivePushRequest,
  type WorkLivePushResult,
} from '@solus/contracts/work-live'
import type { Principal, RecordScope } from '../admission/principal'
import { resourceRoleAtLeast, type ResourceRole, type ShareResource } from '@solus/contracts/sharing'
import { afterDatabaseCommit } from '../db/database'
import { Work } from '../data/works/work'
import type { WorkLiveBridge } from '../data/works/work-live-bridge'
import { createLogger } from '../logger'
import { hasLiveDoc, loadLiveDoc, saveLiveDoc } from './live-store'

const log = createLogger('folio', 'work-live-manager.ts')

const HOST_ORIGIN = 'host'
const PROJECT_IDLE_MS = 800
const PROJECT_MAX_MS = 4_000
const LOCK_TIMEOUT_MS = 30_000

type LiveTopic = 'workLive.update' | 'workLive.awareness' | 'workLive.state'
type Publish = <K extends LiveTopic>(clientIds: readonly string[], type: K, payload: HostEventMap[K]) => void
type Schedule = (run: () => void, delayMs: number) => () => void

const scheduleTimeout: Schedule = (run, delayMs) => {
  const timer = setTimeout(run, delayMs)
  return () => clearTimeout(timer)
}

interface RoomClient {
  principal: Principal | null
  mode: 'edit' | 'read'
  awareness: string | null
}

interface Room {
  workId: string
  bodyVersion: number
  organizationId: string
  doc: Y.Doc
  codec: typeof import('./live-codec')
  clientSeqs: Map<string, number>
  clients: Map<string, RoomClient>
  dirty: boolean
  lastAuthor: Attribution | null
  cancelIdle: (() => void) | null
  cancelMax: (() => void) | null
}

export interface WorkLiveManagerOptions {
  publish: Publish
  schedule?: Schedule
}

export class WorkLiveManager {
  private readonly rooms = new Map<string, Room>()
  private readonly locks = new Map<string, { lock: WorkLiveLock; release: () => void }>()
  private readonly chains = new Map<string, Promise<void>>()
  private readonly publish: Publish
  private readonly schedule: Schedule

  constructor(options: WorkLiveManagerOptions) {
    this.publish = options.publish
    this.schedule = options.schedule ?? scheduleTimeout
  }

  bridge(): WorkLiveBridge {
    return {
      flush: (workId) => this.flush(workId),
      write: (workId, by, run) => this.write(workId, by, run),
    }
  }

  async open(input: { clientId: string; principal?: Principal; scope: RecordScope; request: WorkLiveOpenRequest; canEdit: boolean }): Promise<WorkLiveOpenResult> {
    const { clientId, request } = input
    const work = await Work.byId(input.scope, request.workId)
    if (work.type !== 'doc') return { mode: 'unsupported' }
    return this.serial(request.workId, async () => {
      const room = this.rooms.get(request.workId) ?? await this.load(work.id, work.organizationId, work.content, work.contentVersion)
      const schemaMatches = request.schemaVersion === room.codec.DOCUMENT_SCHEMA_VERSION
      const mode = input.canEdit && schemaMatches ? 'edit' : 'read'
      room.clients.set(clientId, { principal: input.principal ?? null, mode, awareness: room.clients.get(clientId)?.awareness ?? null })
      const others = [...room.clients].filter(([id, client]) => id !== clientId && client.awareness)
      const result: WorkLiveOpenResult = {
        mode,
        update: bytesToBase64(diffFor(room.doc, request.stateVector)),
        stateVector: bytesToBase64(Y.encodeStateVector(room.doc)),
        lastSeq: room.clientSeqs.get(request.clientKey) ?? 0,
        awareness: others.map(([id, client]) => ({ clientId: id, update: client.awareness! })),
        lock: this.locks.get(room.workId)?.lock ?? null,
      }
      if (mode === 'read') result.reason = schemaMatches ? 'role' : 'schema'
      return result
    })
  }

  async push(input: { clientId: string; request: WorkLivePushRequest; author: Attribution | null }): Promise<WorkLivePushResult> {
    const { clientId, request } = input
    return this.serial(request.workId, async () => {
      const room = this.rooms.get(request.workId)
      const client = room?.clients.get(clientId)
      if (!room || !client) return { status: 'not-open' }
      if (client.mode !== 'edit') return { status: 'read-only' }
      if (this.locks.has(room.workId)) return { status: 'locked' }
      const last = room.clientSeqs.get(request.clientKey) ?? 0
      if (request.seq <= last) return { status: 'duplicate', seq: last }
      const changed = captureUpdates(room.doc, () => Y.applyUpdate(room.doc, base64ToBytes(request.update), clientId)).length > 0
        || room.doc.store.pendingStructs !== null || room.doc.store.pendingDs !== null
      room.clientSeqs.set(request.clientKey, request.seq)
      if (!changed) return { status: 'accepted', seq: request.seq }
      this.publish(this.othersIn(room, clientId), 'workLive.update', { workId: room.workId, update: request.update })
      room.lastAuthor = input.author
      this.markDirty(room)
      return { status: 'accepted', seq: request.seq }
    })
  }

  awareness(clientId: string, workId: string, update: string): void {
    const room = this.rooms.get(workId)
    const client = room?.clients.get(clientId)
    if (!room || !client) return
    client.awareness = update
    this.publish(this.othersIn(room, clientId), 'workLive.awareness', { workId, clientId, update })
  }

  close(clientId: string, workId: string): void {
    const room = this.rooms.get(workId)
    if (room) this.leave(room, clientId)
  }

  disconnected(clientId: string): void {
    for (const room of Array.from(this.rooms.values())) if (room.clients.has(clientId)) this.leave(room, clientId)
  }

  async revalidate(roleOf: (principal: Principal, resource: ShareResource) => Promise<ResourceRole>): Promise<void> {
    for (const room of Array.from(this.rooms.values())) {
      const resource = { kind: 'work', id: room.workId } as const
      for (const [clientId, client] of Array.from(room.clients)) {
        if (!client.principal) continue
        const role = await roleOf(client.principal, resource).catch(() => 'none' as const)
        if (role === 'none') this.leave(room, clientId)
        else if (!resourceRoleAtLeast(role, 'editor')) client.mode = 'read'
      }
    }
  }

  forget(workId: string): void {
    const room = this.rooms.get(workId)
    if (room) this.drop(room)
  }

  clientsOf(workId: string): string[] {
    return [...this.rooms.get(workId)?.clients.keys() ?? []]
  }

  async flush(workId: string): Promise<void> {
    const room = this.rooms.get(workId)
    if (!room?.dirty) return
    room.dirty = false
    this.cancelTimers(room)
    try {
      await saveLiveDoc(room.organizationId, room.workId, { state: Y.encodeStateAsUpdate(room.doc), clientSeqs: room.clientSeqs,
        lastAuthor: room.lastAuthor, bodyVersion: room.bodyVersion, needsProjection: true })
      const content = room.codec.projectLiveDoc(room.doc)
      const work = await Work.byId(room.organizationId, room.workId)
      await work.applyLiveProjection({ content, author: room.lastAuthor })
      room.bodyVersion = work.contentVersion
    } catch (error) {
      this.markDirty(room)
      log.error('work_live_flush_failed', { workId, error: error instanceof Error ? error.message : String(error) })
      return
    }
    if (room.clients.size === 0 && this.rooms.get(workId) === room) this.drop(room)
  }

  async flushPersisted(workId: string): Promise<void> {
    await this.serial(workId, async () => {
      const room = this.rooms.get(workId)
      if (room) {
        await this.flush(workId)
        if (room.dirty) throw new Error('Live edits could not be projected for archiving.')
        return
      }
      const stored = await loadLiveDoc(workId)
      if (!stored) return
      const work = await Work.find(stored.organizationId, workId)
      if (!work || work.type !== 'doc') return
      const codec = await import('./live-codec')
      const doc = new Y.Doc()
      try {
        Y.applyUpdate(doc, stored.state)
        if (stored.bodyVersion !== undefined && stored.bodyVersion < work.contentVersion) {
          codec.absorbIntoLiveDoc(doc, work.content, HOST_ORIGIN)
          await saveLiveDoc(work.organizationId, workId, { state: Y.encodeStateAsUpdate(doc), clientSeqs: stored.clientSeqs,
            lastAuthor: work.contentAuthor, bodyVersion: work.contentVersion, needsProjection: false })
        } else if (stored.needsProjection) {
          await work.applyLiveProjection({ content: codec.projectLiveDoc(doc), author: stored.lastAuthor ?? null })
        }
      } finally { doc.destroy() }
    })
  }

  async flushAll(): Promise<void> {
    await Promise.all([...this.rooms.keys(), ...this.chains.keys()].map(workId => this.serial(workId, () => this.flush(workId))))
  }


  private async write(workId: string, by: Attribution | null, run: () => Promise<string>): Promise<void> {
    if (!this.rooms.has(workId) && !(await hasLiveDoc(workId))) {
      await run()
      return
    }
    await this.acquireLock(workId, by)
    let content: string
    try {
      await this.flush(workId)
      content = await run()
    } catch (error) {
      this.releaseLock(workId)
      throw error
    }
    await afterDatabaseCommit(async () => {
      try {
        await this.absorb(workId, content, by)
      } catch (error) {
        log.error('work_live_absorb_failed', { workId, error: error instanceof Error ? error.message : String(error) })
      } finally {
        this.releaseLock(workId)
      }
    })
  }

  private async acquireLock(workId: string, by: Attribution | null): Promise<void> {
    await this.serial(workId, async () => {
      this.locks.get(workId)?.release()
      const lock: WorkLiveLock = { by }
      const cancel = this.schedule(() => this.releaseLock(workId), LOCK_TIMEOUT_MS)
      this.locks.set(workId, { lock, release: cancel })
      this.announceLock(workId, lock)
    })
  }

  private releaseLock(workId: string): void {
    const held = this.locks.get(workId)
    if (!held) return
    held.release()
    this.locks.delete(workId)
    this.announceLock(workId, null)
  }

  private announceLock(workId: string, lock: WorkLiveLock | null): void {
    const room = this.rooms.get(workId)
    if (room) this.publish([...room.clients.keys()], 'workLive.state', { workId, lock })
  }

  private async absorb(workId: string, content: string, by: Attribution | null): Promise<void> {
    await this.serial(workId, async () => {
      const room = this.rooms.get(workId)
      if (room) {
        const updates = captureUpdates(room.doc, () => room.codec.absorbIntoLiveDoc(room.doc, content, HOST_ORIGIN))
        if (updates.length === 0) return
        const work = await Work.find(room.organizationId, workId)
        if (!work) return
        room.bodyVersion = work.contentVersion
        await saveLiveDoc(room.organizationId, workId, { state: Y.encodeStateAsUpdate(room.doc), clientSeqs: room.clientSeqs,
          lastAuthor: by, bodyVersion: room.bodyVersion, needsProjection: false })
        for (const update of updates) this.publish([...room.clients.keys()], 'workLive.update', { workId, update: bytesToBase64(update) })
        room.dirty = false
        this.cancelTimers(room)
        return
      }
      const stored = await loadLiveDoc(workId)
      if (!stored) return
      const work = await Work.find(stored.organizationId, workId)
      if (!work || work.type !== 'doc') return
      const codec = await import('./live-codec')
      const doc = new Y.Doc()
      Y.applyUpdate(doc, stored.state)
      codec.absorbIntoLiveDoc(doc, content, HOST_ORIGIN)
      await saveLiveDoc(stored.organizationId, workId, { state: Y.encodeStateAsUpdate(doc), clientSeqs: stored.clientSeqs, lastAuthor: by, bodyVersion: work.contentVersion, needsProjection: false })
    })
  }


  private async load(workId: string, organizationId: string, content: string, bodyVersion: number): Promise<Room> {
    const stored = await loadLiveDoc(workId)
    const codec = await import('./live-codec')
    let doc: Y.Doc
    let clientSeqs: Map<string, number>
    if (stored) {
      doc = new Y.Doc()
      Y.applyUpdate(doc, stored.state)
      clientSeqs = stored.clientSeqs
      if (stored.bodyVersion !== undefined && stored.bodyVersion < bodyVersion) {
        codec.absorbIntoLiveDoc(doc, content, HOST_ORIGIN)
        await saveLiveDoc(organizationId, workId, { state: Y.encodeStateAsUpdate(doc), clientSeqs, bodyVersion, needsProjection: false })
        stored.needsProjection = false
      }
    } else {
      doc = codec.seedLiveDoc(content)
      clientSeqs = new Map()
      await saveLiveDoc(organizationId, workId, { state: Y.encodeStateAsUpdate(doc), clientSeqs, bodyVersion, needsProjection: false })
    }
    const room: Room = { workId, bodyVersion, organizationId, doc, codec, clientSeqs, clients: new Map(), dirty: stored?.needsProjection ?? false, lastAuthor: stored?.lastAuthor ?? null, cancelIdle: null, cancelMax: null }
    this.rooms.set(workId, room)
    if (room.dirty) this.markDirty(room)
    return room
  }

  private leave(room: Room, clientId: string): void {
    if (!room.clients.delete(clientId)) return
    this.publish([...room.clients.keys()], 'workLive.awareness', { workId: room.workId, clientId, update: null })
    if (room.clients.size > 0) return
    void this.serial(room.workId, async () => {
      if (room.clients.size > 0 || this.rooms.get(room.workId) !== room) return
      await this.flush(room.workId)
      if (room.clients.size === 0 && !room.dirty) this.drop(room)
    })
  }

  private drop(room: Room): void {
    this.cancelTimers(room)
    if (this.rooms.get(room.workId) === room) this.rooms.delete(room.workId)
    room.doc.destroy()
  }

  private othersIn(room: Room, clientId: string): string[] {
    return [...room.clients.keys()].filter((id) => id !== clientId)
  }

  private markDirty(room: Room): void {
    room.dirty = true
    room.cancelIdle?.()
    room.cancelIdle = this.schedule(() => void this.flush(room.workId), PROJECT_IDLE_MS)
    room.cancelMax ??= this.schedule(() => void this.flush(room.workId), PROJECT_MAX_MS)
  }

  private cancelTimers(room: Room): void {
    room.cancelIdle?.()
    room.cancelMax?.()
    room.cancelIdle = null
    room.cancelMax = null
  }

  private serial<T>(workId: string, run: () => Promise<T>): Promise<T> {
    const previous = this.chains.get(workId) ?? Promise.resolve()
    const result = previous.then(run, run)
    const settled = result.then(() => undefined, () => undefined)
    this.chains.set(workId, settled)
    void settled.then(() => { if (this.chains.get(workId) === settled) this.chains.delete(workId) })
    return result
  }
}

function diffFor(doc: Y.Doc, stateVector: string): Uint8Array {
  try {
    return Y.encodeStateAsUpdate(doc, base64ToBytes(stateVector))
  } catch {
    return Y.encodeStateAsUpdate(doc)
  }
}

function captureUpdates(doc: Y.Doc, change: () => void): Uint8Array[] {
  const updates: Uint8Array[] = []
  const listener = (update: Uint8Array) => updates.push(update)
  doc.on('update', listener)
  try {
    change()
  } finally {
    doc.off('update', listener)
  }
  return updates
}
