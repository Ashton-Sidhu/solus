import type {
  HostParticipant,
  HostPresenceSnapshot,
  PresenceAccess,
  PresenceFocus,
  PresenceParticipant,
  SessionActiveTurn,
  SessionActivity,
  SessionPresenceSnapshot,
  WorkPresenceSnapshot,
} from '@solus/contracts/presence'
import { PRESENCE_NO_FOCUS } from '@solus/contracts/presence'
import { LOCAL_ORGANIZATION_ID, readsWholeDisk, type Principal } from '../admission/principal'
import { actorFor, type Actor } from '../admission/actor'
import { hostUser } from '../host/host-user'

export function presenceRoomOf(principal: Principal): string {
  if (principal.kind === 'org-member' && principal.hostKind === 'api') return principal.organizationId
  if (principal.kind === 'guest') return principal.organizationId ?? LOCAL_ORGANIZATION_ID
  if (principal.kind === 'runner') return principal.organizationId
  return LOCAL_ORGANIZATION_ID
}


interface PresenceEntry {
  participant: PresenceParticipant
  organizationId: string
  focus: PresenceFocus
  composingSessionId: string | null
  cancelComposingExpiry: (() => void) | null
  editingWorkId: string | null
  cancelEditingExpiry: (() => void) | null
  guestWorkId: string | null
}

export const TYPING_EXPIRY_MS = 5_000

type Schedule = (run: () => void, delayMs: number) => () => void

const scheduleTimeout: Schedule = (run, delayMs) => {
  const timer = setTimeout(run, delayMs)
  return () => clearTimeout(timer)
}

export function presenceAccessFor(principal: Principal): PresenceAccess {
  if (readsWholeDisk(principal)) return 'owner'
  return principal.kind === 'guest' ? 'guest' : 'member'
}

export interface PresenceManagerOptions {
  describeSession?: (sessionId: string) => SessionActivity | null | Promise<SessionActivity | null>
  now?: () => number
  schedule?: Schedule
}

export class PresenceManager {
  private readonly entries = new Map<string, PresenceEntry>()
  private readonly describeSession: (sessionId: string) => SessionActivity | null | Promise<SessionActivity | null>
  private readonly now: () => number
  private readonly schedule: Schedule
  private composingExpired: ((clientId: string, sessionId: string) => void) | null = null
  private editingExpired: ((clientId: string) => void) | null = null

  constructor(options: PresenceManagerOptions = {}) {
    this.describeSession = options.describeSession ?? (() => null)
    this.now = options.now ?? Date.now
    this.schedule = options.schedule ?? scheduleTimeout
  }

  onComposingExpired(listener: (clientId: string, sessionId: string) => void): void {
    this.composingExpired = listener
  }

  onEditingExpired(listener: (clientId: string) => void): void {
    this.editingExpired = listener
  }

  join(clientId: string, principal: Principal, deviceLabel: string): boolean {
    if (this.entries.has(clientId)) return false
    const user = actorFor(principal).user
    if (!user) return false
    const participant: PresenceParticipant = { user, clientId, deviceLabel, access: presenceAccessFor(principal), joinedAt: this.now() }
    this.entries.set(clientId, { participant, organizationId: presenceRoomOf(principal), focus: PRESENCE_NO_FOCUS, composingSessionId: null, cancelComposingExpiry: null, editingWorkId: null, cancelEditingExpiry: null, guestWorkId: guestWorkOf(principal) })
    return true
  }

  organizationOf(clientId: string): string | undefined {
    return this.entries.get(clientId)?.organizationId
  }

  organizations(): string[] {
    const ids = new Set<string>()
    for (const entry of this.entries.values()) ids.add(entry.organizationId)
    return [...ids]
  }

  clientsIn(organizationId: string): string[] {
    const clientIds: string[] = []
    for (const [clientId, entry] of this.entries) if (entry.organizationId === organizationId) clientIds.push(clientId)
    return clientIds
  }

  leave(clientId: string): { composingSessionId: string | null } | null {
    const entry = this.entries.get(clientId)
    if (!entry) return null
    entry.cancelComposingExpiry?.()
    entry.cancelEditingExpiry?.()
    this.entries.delete(clientId)
    return { composingSessionId: entry.composingSessionId }
  }

  has(clientId: string): boolean {
    return this.entries.has(clientId)
  }

  focusOf(clientId: string): PresenceFocus | undefined {
    return this.entries.get(clientId)?.focus
  }

  setFocus(clientId: string, focus: PresenceFocus): boolean {
    const entry = this.entries.get(clientId)
    if (!entry || sameFocus(entry.focus, focus)) return false
    entry.focus = focus
    return true
  }

  setComposing(clientId: string, sessionId: string, isComposing: boolean): string[] {
    const entry = this.entries.get(clientId)
    if (!entry) return []
    const before = entry.composingSessionId
    const after = isComposing ? sessionId : before === sessionId ? null : before
    if (isComposing) {
      entry.cancelComposingExpiry?.()
      entry.cancelComposingExpiry = this.schedule(() => this.expireComposing(clientId, sessionId), TYPING_EXPIRY_MS)
    } else if (after === null) {
      entry.cancelComposingExpiry?.()
      entry.cancelComposingExpiry = null
    }
    if (before === after) return []
    entry.composingSessionId = after
    const changed = new Set<string>()
    if (before) changed.add(before)
    if (after) changed.add(after)
    return [...changed]
  }

  setEditing(clientId: string, workId: string, isEditing: boolean): boolean {
    const entry = this.entries.get(clientId)
    if (!entry) return false
    const before = entry.editingWorkId
    entry.cancelEditingExpiry?.()
    entry.cancelEditingExpiry = null
    if (isEditing) {
      entry.editingWorkId = workId
      entry.cancelEditingExpiry = this.schedule(() => this.expireEditing(clientId, workId), TYPING_EXPIRY_MS)
    } else if (before === workId) {
      entry.editingWorkId = null
    }
    return before !== entry.editingWorkId
  }

  private expireEditing(clientId: string, workId: string): void {
    const entry = this.entries.get(clientId)
    if (!entry || entry.editingWorkId !== workId) return
    entry.editingWorkId = null
    entry.cancelEditingExpiry = null
    this.editingExpired?.(clientId)
  }

  private expireComposing(clientId: string, sessionId: string): void {
    const entry = this.entries.get(clientId)
    if (!entry || entry.composingSessionId !== sessionId) return
    entry.composingSessionId = null
    entry.cancelComposingExpiry = null
    this.composingExpired?.(clientId, sessionId)
  }

  async hostSnapshot(organizationId: string = LOCAL_ORGANIZATION_ID): Promise<HostPresenceSnapshot> {
    const participants: HostParticipant[] = []
    for (const entry of this.entries.values()) {
      if (entry.organizationId !== organizationId) continue
      const focusedSessionId = entry.focus.kind === 'session' ? entry.focus.sessionId : null
      const participant: HostParticipant = {
        ...entry.participant,
        focus: entry.focus,
        isComposing: focusedSessionId !== null && entry.composingSessionId === focusedSessionId,
        isEditing: entry.focus.kind === 'work' && entry.editingWorkId === entry.focus.workId,
      }
      const activity = focusedSessionId ? await this.describeSession(focusedSessionId) : null
      if (activity) participant.activity = activity
      participants.push(participant)
    }
    return { participants }
  }

  workGuestsIn(organizationId: string): Map<string, string[]> {
    const guests = new Map<string, string[]>()
    for (const [clientId, entry] of this.entries) {
      if (entry.organizationId !== organizationId || !entry.guestWorkId) continue
      guests.set(entry.guestWorkId, [...guests.get(entry.guestWorkId) ?? [], clientId])
    }
    return guests
  }

  isSessionFocused(sessionId: string): boolean {
    for (const entry of this.entries.values()) {
      if (entry.focus.kind === 'session' && entry.focus.sessionId === sessionId) return true
    }
    return false
  }

  sessionSnapshot(sessionId: string, watcherClientIds: readonly string[], activeTurn: SessionActiveTurn | null): SessionPresenceSnapshot {
    const participants = []
    for (const clientId of watcherClientIds) {
      const entry = this.entries.get(clientId)
      if (!entry) continue
      participants.push({ ...entry.participant, isComposing: entry.composingSessionId === sessionId })
    }
    return { sessionId, participants, activeTurn }
  }
}

function guestWorkOf(principal: Principal): string | null {
  return principal.kind === 'guest' && principal.share.resource.kind === 'work' ? principal.share.resource.id : null
}

export function workPresence(host: HostPresenceSnapshot, workId: string): WorkPresenceSnapshot {
  return { workId, participants: host.participants.filter((participant) => participant.focus.kind === 'work' && participant.focus.workId === workId) }
}

function sameFocus(a: PresenceFocus, b: PresenceFocus): boolean {
  if (a.kind !== b.kind) return false
  if (a.kind === 'session' && b.kind === 'session') return a.sessionId === b.sessionId
  if (a.kind === 'work' && b.kind === 'work') return a.workId === b.workId
  return true
}

export function activeTurnFor(actor: Actor | undefined, provider: SessionActiveTurn['provider']): SessionActiveTurn | null {
  const author = actor?.user ?? hostUser()
  return author ? { author, provider } : null
}
