import { SvelteMap } from 'svelte/reactivity'
import type { HostPresenceSnapshot, PresenceFocus, SessionPresenceSnapshot, WorkPresenceSnapshot } from '@solus/contracts/presence'
import { PRESENCE_NO_FOCUS } from '@solus/contracts/presence'
import type { UserId } from '@solus/contracts/user'
import { serverConnections } from '@solus/client-core/server-connections'
import { subscribeAllHosts } from '@solus/client-core/host-events'
import { followStep, peopleFrom, sameFocus, type FocusReport, type PeopleOptions, type PresencePerson } from '../../components/presence/lib/presence-people'
import { hostPeopleAcrossHosts, rosterPeople, type RosterPerson } from '../../components/presence/lib/host-people'
import { sharesStore } from '../sharing/shares.store.svelte'
import { canDriveSession } from '../sharing/resource-roles'
import { toasts } from '../../lib/toasts'
import { notificationsStore } from '../notifications/notifications.store.svelte'
import type { WorkspaceContext } from '../workspace/workspace.context.svelte'
import { activeSurface } from '../workspace/routing/location'
import { TypingReporter } from './typing-reporter'


const FOCUS_REPORT_DELAY_MS = 400
const FOLLOW_TOAST_ID = 'presence-follow'

export interface FollowTarget {
  serverId: string
  userId: string
  displayName: string
}

type PresenceWorkspace = Pick<WorkspaceContext, 'router' | 'focusedChatTabId' | 'sessionFor' | 'serverIdFor' | 'openRoute' | 'worksStore'>

function sessionKey(serverId: string, sessionId: string): string {
  return `${serverId}|${sessionId}`
}

function workspaceFocus(workspace: Omit<PresenceWorkspace, 'openRoute'>): FocusReport {
  const ref = activeSurface(workspace.router.focused)
  if (ref?.name === 'chat') {
    const tabId = workspace.focusedChatTabId
    const current = tabId ? workspace.sessionFor(tabId) : undefined
    if (tabId && current?.id) return { serverId: workspace.serverIdFor(tabId), focus: { kind: 'session', sessionId: current.id } }
  }
  if (ref?.name === 'work') {
    const serverId = workspace.worksStore.hostFor(ref.params.workId) ?? ref.params.serverId ?? null
    if (serverId) return { serverId, focus: { kind: 'work', workId: ref.params.workId } }
  }
  return { serverId: null, focus: PRESENCE_NO_FOCUS }
}

class PresenceStore {
  readonly hosts = new SvelteMap<string, HostPresenceSnapshot>()
  readonly selfClientIds = new SvelteMap<string, string>()
  readonly sessions = new SvelteMap<string, SessionPresenceSnapshot>()
  readonly works = new SvelteMap<string, WorkPresenceSnapshot>()
  following = $state<FollowTarget | null>(null)
  private readonly loads = new Map<string, Promise<void>>()
  private readonly lastFocus = new Map<string, PresenceFocus>()
  private focusTimer: ReturnType<typeof setTimeout> | null = null
  private pendingFocus: FocusReport | null = null
  private readonly typingRooms = new Map<string, { serverId: string; sessionId: string }>()
  private readonly typing = new TypingReporter((key, isComposing) => {
    const room = this.typingRooms.get(key)
    if (!room) return
    if (!isComposing) this.typingRooms.delete(key)
    serverConnections.apiFor(room.serverId).presenceSetComposing({ sessionId: room.sessionId, isComposing }).catch(() => {})
  })
  private readonly editingRooms = new Map<string, { serverId: string; workId: string }>()
  private readonly editing = new TypingReporter((key, isEditing) => {
    const room = this.editingRooms.get(key)
    if (!room) return
    if (!isEditing) this.editingRooms.delete(key)
    serverConnections.apiFor(room.serverId).presenceSetEditing({ workId: room.workId, isEditing }).catch(() => {})
  })
  private stopListening: (() => void) | null = null
  private lastFollowed: PresenceFocus | null = null

  listen(): () => void {
    if (this.stopListening) return this.stopListening
    const unsubscribeHost = subscribeAllHosts('host.presenceChanged', (serverId, snapshot) => {
      this.hosts.set(serverId, snapshot)
      void this.ensure(serverId)
    })
    const unsubscribeSession = subscribeAllHosts('session.presenceChanged', (serverId, snapshot) => {
      this.sessions.set(sessionKey(serverId, snapshot.sessionId), snapshot)
    })
    const unsubscribeWork = subscribeAllHosts('work.presenceChanged', (serverId, snapshot) => {
      this.works.set(sessionKey(serverId, snapshot.workId), snapshot)
    })
    const unsubscribeStatus = serverConnections.onReadinessChange((serverId, status) => {
      if (status !== 'ready') return
      this.selfClientIds.delete(serverId)
      void this.ensure(serverId).then(() => {
        const focus = this.lastFocus.get(serverId)
        if (focus && focus.kind !== 'none') void this.send(serverId, focus)
      })
    })
    for (const serverId of serverConnections.serverIds()) void this.ensure(serverId)
    this.stopListening = () => {
      unsubscribeHost()
      unsubscribeSession()
      unsubscribeWork()
      unsubscribeStatus()
      if (this.focusTimer) clearTimeout(this.focusTimer)
      this.typing.clear()
      this.typingRooms.clear()
      this.editing.clear()
      this.editingRooms.clear()
      this.stopListening = null
    }
    return this.stopListening
  }

  async ensure(serverId: string): Promise<void> {
    if (this.selfClientIds.has(serverId)) return
    const inFlight = this.loads.get(serverId)
    if (inFlight) return inFlight
    void sharesStore.identityFor(serverId).catch(() => {})
    const load = serverConnections.apiFor(serverId).presenceSnapshot()
      .then((result) => {
        this.selfClientIds.set(serverId, result.clientId)
        this.hosts.set(serverId, result.host)
      })
      .catch(() => {
      })
      .finally(() => { this.loads.delete(serverId) })
    this.loads.set(serverId, load)
    return load
  }

  currentUserId(serverId: string): UserId | null {
    const clientId = this.selfClientIds.get(serverId)
    const own = clientId ? this.hosts.get(serverId)?.participants.find((participant) => participant.clientId === clientId) : undefined
    return own?.user.id ?? sharesStore.identities.get(serverId)?.user?.id ?? null
  }

  private peopleOptions(serverId: string): PeopleOptions {
    return { self: this.currentUserId(serverId) }
  }

  hostPeople(serverId: string): PresencePerson[] {
    const snapshot = this.hosts.get(serverId)
    if (!snapshot) return []
    return peopleFrom(snapshot.participants, this.peopleOptions(serverId))
  }

  sessionPeople(serverId: string, sessionId: string): PresencePerson[] {
    const snapshot = this.sessions.get(sessionKey(serverId, sessionId))
    if (!snapshot) return []
    return peopleFrom(snapshot.participants, this.peopleOptions(serverId))
  }

  roster(): RosterPerson[] {
    const rows = hostPeopleAcrossHosts(serverConnections.serverIds(), (serverId) => this.hostPeople(serverId))
    return rosterPeople(rows)
  }

  sessionRoom(serverId: string, sessionId: string): SessionPresenceSnapshot | undefined {
    return this.sessions.get(sessionKey(serverId, sessionId))
  }

  peopleFocusedOn(serverId: string, focus: PresenceFocus): PresencePerson[] {
    const workRoom = focus.kind === 'work' ? this.works.get(sessionKey(serverId, focus.workId)) : undefined
    if (workRoom) return peopleFrom(workRoom.participants, this.peopleOptions(serverId))
    return this.hostPeople(serverId).filter((person) => person.focus && sameFocus(person.focus, focus))
  }

  reportWorkspaceFocus(workspace: Omit<PresenceWorkspace, 'openRoute'>): void {
    this.pendingFocus = workspaceFocus(workspace)
    if (this.focusTimer) return
    this.focusTimer = setTimeout(() => {
      this.focusTimer = null
      const pending = this.pendingFocus
      this.pendingFocus = null
      if (pending) this.applyFocus(pending.serverId, pending.focus)
    }, FOCUS_REPORT_DELAY_MS)
  }

  private applyFocus(serverId: string | null, focus: PresenceFocus): void {
    for (const [otherServerId, last] of this.lastFocus) {
      if (otherServerId !== serverId && last.kind !== 'none') void this.send(otherServerId, PRESENCE_NO_FOCUS)
    }
    if (!serverId) return
    const last = this.lastFocus.get(serverId)
    if (last && sameFocus(last, focus)) return
    void this.send(serverId, focus)
  }

  private async send(serverId: string, focus: PresenceFocus): Promise<void> {
    this.lastFocus.set(serverId, focus)
    try {
      await serverConnections.apiFor(serverId).presenceSetFocus({ focus })
    } catch {
    }
  }

  noteTyping(serverId: string | null | undefined, sessionId: string | null | undefined): void {
    if (!serverId || !sessionId || !canDriveSession(serverId, sessionId)) return
    const key = sessionKey(serverId, sessionId)
    this.typingRooms.set(key, { serverId, sessionId })
    this.typing.keystroke(key)
  }

  stopTyping(serverId: string | null | undefined, sessionId: string | null | undefined): void {
    if (!serverId || !sessionId) return
    this.typing.stop(sessionKey(serverId, sessionId))
  }

  noteEditing(serverId: string | null | undefined, workId: string | null | undefined): void {
    if (!serverId || !workId) return
    const key = sessionKey(serverId, workId)
    this.editingRooms.set(key, { serverId, workId })
    this.editing.keystroke(key)
  }

  stopEditing(serverId: string | null | undefined, workId: string | null | undefined): void {
    if (!serverId || !workId) return
    this.editing.stop(sessionKey(serverId, workId))
  }

  follow(target: FollowTarget): void {
    if (this.following) this.stopFollowing()
    this.following = target
    this.lastFollowed = null
    toasts.show({
      id: FOLLOW_TOAST_ID,
      message: `Following ${target.displayName}`,
      description: 'Open anything yourself to stop.',
      duration: Number.POSITIVE_INFINITY,
      action: { label: 'Stop', onAction: () => this.stopFollowing() },
      onDismiss: () => this.stopFollowing(),
    })
  }

  isFollowing(serverId: string, userId: string): boolean {
    return this.following?.serverId === serverId && this.following.userId === userId
  }

  stopFollowing(): void {
    if (!this.following) return
    this.following = null
    this.lastFollowed = null
    toasts.dismiss(FOLLOW_TOAST_ID)
  }

  syncFollow(workspace: PresenceWorkspace): void {
    const target = this.following
    if (!target) return
    const person = this.hostPeople(target.serverId).find((candidate) => candidate.userId === target.userId) ?? null
    const step = followStep({ person, lastOpened: this.lastFollowed, mine: workspaceFocus(workspace), serverId: target.serverId })
    switch (step.kind) {
      case 'open':
        this.lastFollowed = step.focus
        if (step.focus.kind === 'session') {
          workspace.openRoute({ name: 'chat', params: { sessionId: step.focus.sessionId, serverId: target.serverId } }, { via: 'click' })
        } else if (step.focus.kind === 'work') {
          workspace.openRoute({ name: 'work', params: { workId: step.focus.workId, serverId: target.serverId } }, { via: 'click' })
        }
        return
      case 'stop':
        this.stopFollowing()
        if (step.reason === 'left' && notificationsStore.wants('teammate_presence')) toasts.info(`${target.displayName} left`)
        return
      default:
        return
    }
  }
}

export const presenceStore = new PresenceStore()
