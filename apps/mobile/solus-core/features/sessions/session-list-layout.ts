import { urgentGroupStatus, type SessionGroupStatus } from '@solus/client-core/session-groups'
import { sameItems } from '@solus/client-core/keep-equal'
import type { Listeners } from '../../lib/listeners'
import { isSnoozedAt } from './session-list-rules'
import type { SessionGroups } from './session-groups'
import type { SessionPlacement } from './session-row'
import type { WorkingReturns } from './working-returns'

export type SessionOrderSection = 'pinned' | 'active'

export interface SessionFolderRef {
  readonly hostId: string
  readonly folderPath: string
}

export interface SessionPendingOrder {
  readonly section: SessionOrderSection
  readonly orderedKeys: readonly string[]
}

export interface SessionListLayoutOptions {
  readonly hostId: string | null
  readonly folders: readonly SessionFolderRef[] | null
  readonly searchQuery: string
  readonly linkedKeys?: ReadonlySet<string>
  readonly matchedKeys: ReadonlySet<string> | null
  readonly settledLimit: number
  readonly pendingOrder: SessionPendingOrder | null
  readonly isWorkingShelfEnabled: boolean
  readonly isWorkingShelfExpanded: boolean
  readonly isSnoozedShelfExpanded: boolean
  readonly isSettledShelfExpanded: boolean
  readonly selectedKey: string | null
  readonly selectedChildKey?: string | null
  readonly selectedPendingKey: string | null
  readonly queuedKeys: ReadonlySet<string>
  readonly pendingKeys: readonly string[]
}

export interface SessionListLayoutDeps {
  readonly activeSortKey: (placement: SessionPlacement) => string
  readonly rankSearch: (candidates: readonly SessionPlacement[], query: string) => readonly SessionPlacement[] | null
  readonly isKnownHost: (hostId: string) => boolean
}

export interface SessionListSessionItem {
  readonly kind: 'session'
  readonly key: string
  readonly variant: 'card' | 'slim'
  readonly isSnoozed: boolean
  readonly isPinned: boolean
  readonly isLast: boolean
  readonly isQueued: boolean
  readonly childQuery?: string
  readonly selectedChildKey?: string | null
  readonly isSelected: boolean
  readonly hasTrailingDivider: boolean
}

export interface SessionListPendingItem {
  readonly kind: 'pending'
  readonly key: string
  readonly pendingKey: string
  readonly hasLeadingDivider: boolean
  readonly isSelected: boolean
  readonly hasTrailingDivider: boolean
}

export interface SessionListShelfItem {
  readonly kind: 'working-shelf' | 'snoozed-shelf' | 'settled-shelf'
  readonly key: string
  readonly count: number
  readonly prCount: number
  readonly hiddenStatus: SessionGroupStatus | null
  readonly isExpanded: boolean
}

export type SessionListItem = SessionListSessionItem | SessionListPendingItem | SessionListShelfItem

export interface SessionListLayoutAnswer {
  readonly items: readonly SessionListItem[]
  readonly hiddenSettledCount: number
  readonly workingCount: number
  readonly snoozedCount: number
  readonly settledCount: number
  readonly contentOnlyKeys: ReadonlySet<string>
}

const OPTION_FIELDS = [
  'hostId', 'folders', 'searchQuery', 'matchedKeys', 'linkedKeys', 'settledLimit', 'pendingOrder', 'isWorkingShelfEnabled',
  'isWorkingShelfExpanded', 'isSnoozedShelfExpanded', 'isSettledShelfExpanded', 'selectedKey', 'selectedChildKey', 'selectedPendingKey', 'queuedKeys', 'pendingKeys',
] as const satisfies readonly (keyof SessionListLayoutOptions)[]

const MAX_TIMER_MS = 0x7fffffff

const EMPTY_ANSWER: SessionListLayoutAnswer = {
  items: [],
  hiddenSettledCount: 0,
  workingCount: 0,
  snoozedCount: 0,
  settledCount: 0,
  contentOnlyKeys: new Set(),
}

function byIdentity(left: SessionPlacement, right: SessionPlacement): number {
  return left.sessionId.localeCompare(right.sessionId) || left.hostId.localeCompare(right.hostId)
}

function sortPinned(placements: readonly SessionPlacement[]): SessionPlacement[] {
  const keyed = placements.filter(placement => placement.pinOrderKey !== null)
  const keyless = placements.filter(placement => placement.pinOrderKey === null)
  keyed.sort((left, right) => left.pinOrderKey! < right.pinOrderKey! ? -1 : left.pinOrderKey! > right.pinOrderKey! ? 1 : byIdentity(left, right))
  keyless.sort((left, right) => right.createdAt - left.createdAt || byIdentity(left, right))
  return [...keyed, ...keyless]
}

function sortActive(placements: readonly SessionPlacement[], sortKey: (placement: SessionPlacement) => string): SessionPlacement[] {
  const keys = new Map(placements.map(placement => [placement, sortKey(placement)]))
  return [...placements].sort((left, right) => {
    const leftKey = keys.get(left)!
    const rightKey = keys.get(right)!
    return (leftKey < rightKey ? -1 : leftKey > rightKey ? 1 : 0) || byIdentity(left, right)
  })
}

function sortNewest(placements: readonly SessionPlacement[], timeOf: (placement: SessionPlacement) => number): SessionPlacement[] {
  const times = new Map(placements.map(placement => [placement, timeOf(placement)]))
  return [...placements].sort((left, right) => times.get(right)! - times.get(left)! || byIdentity(left, right))
}

function sortSettled(placements: readonly SessionPlacement[]): SessionPlacement[] {
  return [...placements].sort((left, right) =>
    (right.settledAt ?? 0) - (left.settledAt ?? 0) || (left.sessionId < right.sessionId ? -1 : left.sessionId > right.sessionId ? 1 : 0))
}

function withPendingOrder(placements: SessionPlacement[], section: SessionOrderSection, pending: SessionPendingOrder | null): SessionPlacement[] {
  if (pending?.section !== section) return placements
  const rank = new Map(pending.orderedKeys.map((key, index) => [key, index]))
  return [...placements].sort((left, right) => (rank.get(left.key) ?? Infinity) - (rank.get(right.key) ?? Infinity))
}

export function orderedSessionSection(
  placements: readonly SessionPlacement[],
  section: SessionOrderSection,
  options: Pick<SessionListLayoutOptions, 'pendingOrder' | 'queuedKeys'>,
  deps: SessionListLayoutDeps,
  now: number,
): SessionPlacement[] {
  const members = placements.filter((placement) => {
    if (placement.archivedAt !== null || !placement.isListed) return false
    const isKnown = deps.isKnownHost(placement.hostId)
    if (placement.pinnedAt === null && isKnown && placement.settledAt !== null && !options.queuedKeys.has(placement.key)) return false
    if (isKnown && isSnoozedAt(placement, now)) return false
    return (placement.pinnedAt !== null) === (section === 'pinned')
  })
  return withPendingOrder(section === 'pinned' ? sortPinned(members) : sortActive(members, deps.activeSortKey), section, options.pendingOrder)
}

function sameItem(left: SessionListItem, right: SessionListItem): boolean {
  if (left.kind === 'session') {
    return right.kind === 'session' && left.childQuery === right.childQuery && left.selectedChildKey === right.selectedChildKey && left.isSelected === right.isSelected && left.variant === right.variant && left.isSnoozed === right.isSnoozed && left.isPinned === right.isPinned &&
      left.isLast === right.isLast && left.isQueued === right.isQueued && left.hasTrailingDivider === right.hasTrailingDivider
  }
  if (left.kind === 'pending') {
    return right.kind === 'pending' && left.isSelected === right.isSelected && left.hasLeadingDivider === right.hasLeadingDivider && left.hasTrailingDivider === right.hasTrailingDivider
  }
  return right.kind === left.kind && left.count === right.count && left.prCount === right.prCount && left.hiddenStatus === right.hiddenStatus && left.isExpanded === right.isExpanded
}

export class SessionListLayout {
  private readonly listeners = new Set<() => void>()
  private disconnect: (() => void) | undefined
  private options: SessionListLayoutOptions | undefined
  private held = EMPTY_ANSWER
  private heldItems = new Map<string, SessionListItem>()
  private readonly sorted = new Map<string, { members: readonly SessionPlacement[]; ordered: SessionPlacement[] }>()
  private isStale = true
  private wakeTimer: ReturnType<typeof setTimeout> | undefined

  constructor(
    private readonly list: {
      readonly sessionGroups?: Pick<SessionGroups, 'children'>
      readonly placements: () => readonly SessionPlacement[]
      readonly foundPlacements: () => readonly SessionPlacement[]
      readonly placementChanges: Pick<Listeners, 'subscribe'>
      readonly workingReturns: Pick<WorkingReturns, 'observe' | 'changes'>
    },
    private readonly deps: SessionListLayoutDeps,
  ) {}

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    if (!this.disconnect) {
      const stops = [
        this.list.placementChanges.subscribe(this.follow),
        this.list.workingReturns.changes.subscribe(this.follow),
      ]
      this.disconnect = () => { for (const stop of stops) stop() }
      this.isStale = true
    }
    return () => {
      this.listeners.delete(listener)
      if (this.listeners.size > 0) return
      this.disconnect?.()
      this.disconnect = undefined
      clearTimeout(this.wakeTimer)
    }
  }

  answer(options: SessionListLayoutOptions): SessionListLayoutAnswer {
    const held = this.options
    if (!this.isStale && this.disconnect && held && OPTION_FIELDS.every(field => held[field] === options[field])) return this.held
    this.options = options
    this.isStale = false
    return (this.held = this.compute(options))
  }

  private follow = (): void => {
    if (!this.options) return
    const previous = this.held
    this.held = this.compute(this.options)
    this.isStale = false
    if (this.held === previous) return
    for (const listener of Array.from(this.listeners)) listener()
  }

  private sort(name: string, members: readonly SessionPlacement[], order: (members: readonly SessionPlacement[]) => SessionPlacement[]): SessionPlacement[] {
    const held = this.sorted.get(name)
    if (held && sameItems(members, held.members)) return held.ordered
    const ordered = members.length < 2 ? [...members] : order(members)
    this.sorted.set(name, { members, ordered })
    return ordered
  }

  private search(listed: SessionPlacement[], query: string) {
    if (!query) return null
    const ranked = this.deps.rankSearch(listed, query)
    const groups = this.list.sessionGroups
    if (!groups || !ranked) return ranked
    const parents = new Set(ranked)
    const matches = listed.filter(row => !parents.has(row) && groups.children(row.key).some(child => child.title.toLocaleLowerCase().includes(query)))
    return matches.length ? [...ranked, ...matches] : ranked
  }

  private compute(options: SessionListLayoutOptions): SessionListLayoutAnswer {
    const { deps } = this
    const placements = this.list.placements()
    const now = Date.now()
    const observation = this.list.workingReturns.observe(options.isWorkingShelfEnabled ? placements : null, now)
    const folderKeys = options.folders && new Set(options.folders.map(folder => `${folder.hostId}\u0000${folder.folderPath}`))
    const found = options.searchQuery === '' ? [] : this.list.foundPlacements()
    const listed = (found.length ? [...placements, ...found] : placements).filter(placement =>
      placement.archivedAt === null &&
      placement.isListed &&
      (options.hostId === null || placement.hostId === options.hostId) &&
      (folderKeys === null || folderKeys.has(`${placement.hostId}\u0000${placement.folderPath}`)))
    const query = options.searchQuery.toLocaleLowerCase()
    const ranked = this.search(listed, query)
    const matching = ranked && new Set(ranked)
    const isSettled = (placement: SessionPlacement) =>
      deps.isKnownHost(placement.hostId) && placement.settledAt !== null && !options.queuedKeys.has(placement.key)
    const contentOnlyKeys = new Set<string>()
    const pinned: SessionPlacement[] = []
    const active: SessionPlacement[] = []
    const working: SessionPlacement[] = []
    const settled: SessionPlacement[] = []
    const snoozed: SessionPlacement[] = []
    let nextWakeAt: number | null = null
    for (const placement of listed) {
      if (matching && !matching.has(placement)) {
        if (options.matchedKeys?.has(placement.key) !== true) continue
        contentOnlyKeys.add(placement.key)
      }
      if (deps.isKnownHost(placement.hostId) && isSnoozedAt(placement, now)) {
        snoozed.push(placement)
        nextWakeAt = Math.min(nextWakeAt ?? Infinity, placement.snoozedUntil!)
      } else if (placement.pinnedAt === null && isSettled(placement)) settled.push(placement)
      else if (placement.pinnedAt !== null) pinned.push(placement)
      else if (options.isWorkingShelfEnabled && observation.isWorking(placement)) working.push(placement)
      else active.push(placement)
    }
    clearTimeout(this.wakeTimer)
    if (this.disconnect && nextWakeAt !== null) this.wakeTimer = setTimeout(this.follow, Math.min(Math.max(0, nextWakeAt - now), MAX_TIMER_MS))

    const items: SessionListItem[] = options.pendingKeys.map((pendingKey, index) => ({
      kind: 'pending',
      key: `pending:${pendingKey}`,
      pendingKey,
      isSelected: pendingKey === options.selectedPendingKey,
      hasLeadingDivider: index === 0,
      hasTrailingDivider: false,
    }))
    let lastSession = -1
    const add = (members: readonly SessionPlacement[], variantOf: (placement: SessionPlacement) => 'card' | 'slim', isSnoozedOf: (placement: SessionPlacement) => boolean, isPinnedOf: (placement: SessionPlacement) => boolean) => {
      for (const placement of members) {
        lastSession = items.length
        items.push({
          kind: 'session',
          key: placement.key,
          variant: variantOf(placement),
          isSelected: isSelected(placement),
          selectedChildKey: isSelected(placement) ? options.selectedChildKey : null,
          childQuery: this.list.sessionGroups?.children(placement.key).length ? query : undefined,
          isSnoozed: isSnoozedOf(placement),
          isPinned: isPinnedOf(placement),
          isLast: false,
          isQueued: options.queuedKeys.has(placement.key),
          hasTrailingDivider: false,
        })
      }
    }
    const shelf = (kind: SessionListShelfItem['kind'], members: readonly SessionPlacement[], isExpanded: boolean) => {
      if (!members.length) return
      const linked = new Set<string>()
      let hiddenStatus: SessionGroupStatus | null = null
      for (const member of members) {
        if (member.hasPullRequest) linked.add(member.sessionId)
        if (isExpanded || kind === 'working-shelf' || isSelected(member)) continue
        hiddenStatus = urgentGroupStatus(hiddenStatus, member.groupStatus)
        for (const child of this.list.sessionGroups?.children(member.key) ?? []) {
          hiddenStatus = urgentGroupStatus(hiddenStatus, child.placement.groupStatus)
        }
      }
      items.push({ kind, key: kind, count: members.length, prCount: linked.size, hiddenStatus, isExpanded })
    }
    const isSelected = (placement: SessionPlacement) => placement.key === options.selectedKey
    let counts = { hiddenSettledCount: 0, workingCount: 0, snoozedCount: 0, settledCount: 0 }
    if (ranked) {
      const slim = new Set([...snoozed, ...settled, ...pinned.filter(isSettled)])
      const snoozedMembers = new Set(snoozed)
      const pinnedMembers = new Set(pinned)
      const byKey = new Map(listed.map(placement => [placement.key, placement]))
      const contentOnly = [...(options.matchedKeys ?? [])].flatMap((key) => {
        const placement = contentOnlyKeys.has(key) ? byKey.get(key) : undefined
        return placement ? [placement] : []
      })
      const hits = [...ranked, ...contentOnly]
      if (options.linkedKeys?.size) hits.sort((a, b) => Number(options.linkedKeys!.has(b.key)) - Number(options.linkedKeys!.has(a.key)))
      add(hits, placement => slim.has(placement) ? 'slim' : 'card', placement => snoozedMembers.has(placement), placement => pinnedMembers.has(placement))
    } else {
      const orderedActive = options.isWorkingShelfEnabled
        ? sortNewest(active, placement => Math.max(placement.createdAt, placement.completedAt ?? 0, observation.returnedAt(placement.key) ?? 0))
        : withPendingOrder(this.sort('active', active, members => sortActive(members, deps.activeSortKey)), 'active', options.pendingOrder)
      const orderedWorking = this.sort('working', working, members => sortNewest(members, placement => placement.createdAt))
      const orderedSnoozed = this.sort('snoozed', snoozed, members => [...members].sort((left, right) => left.snoozedUntil! - right.snoozedUntil!))
      const orderedSettled = this.sort('settled', settled, sortSettled)
      const limitedSettled = orderedSettled.length > options.settledLimit ? orderedSettled.slice(0, options.settledLimit) : orderedSettled
      const selectedSettled = options.selectedKey === null || limitedSettled.some(isSelected) ? undefined : orderedSettled.find(isSelected)
      const pagedSettled = selectedSettled === undefined ? limitedSettled : [...limitedSettled, selectedSettled]
      add(withPendingOrder(this.sort('pinned', pinned, sortPinned), 'pinned', options.pendingOrder), placement => isSettled(placement) ? 'slim' : 'card', () => false, () => true)
      add(orderedActive, () => 'card', () => false, () => false)
      shelf('working-shelf', orderedWorking, options.isWorkingShelfExpanded)
      add(options.isWorkingShelfExpanded ? orderedWorking : orderedWorking.filter(isSelected), () => 'card', () => false, () => false)
      shelf('snoozed-shelf', orderedSnoozed, options.isSnoozedShelfExpanded)
      add(options.isSnoozedShelfExpanded ? orderedSnoozed : orderedSnoozed.filter(isSelected), () => 'slim', () => true, () => false)
      shelf('settled-shelf', orderedSettled, options.isSettledShelfExpanded)
      add(options.isSettledShelfExpanded ? pagedSettled : pagedSettled.filter(isSelected), () => 'slim', () => false, () => false)
      counts = {
        hiddenSettledCount: Math.max(0, orderedSettled.length - pagedSettled.length),
        workingCount: orderedWorking.length,
        snoozedCount: orderedSnoozed.length,
        settledCount: orderedSettled.length,
      }
    }

    const heldItems = new Map<string, SessionListItem>()
    const shown = items.map((item, index): SessionListItem => {
      const next = items[index + 1]
      const hasTrailingDivider = next?.kind === 'session' || (next?.kind === 'pending' && !next.hasLeadingDivider)
      const placed: SessionListItem = item.kind === 'session'
        ? { ...item, isLast: index === lastSession, hasTrailingDivider }
        : item.kind === 'pending' ? { ...item, hasTrailingDivider } : item
      const prior = this.heldItems.get(placed.key)
      const kept = prior && sameItem(prior, placed) ? prior : placed
      heldItems.set(kept.key, kept)
      return kept
    })
    this.heldItems = heldItems
    const held = this.held
    const next: SessionListLayoutAnswer = {
      items: sameItems(shown, held.items) ? held.items : shown,
      ...counts,
      contentOnlyKeys: contentOnlyKeys.size === held.contentOnlyKeys.size && [...contentOnlyKeys].every(key => held.contentOnlyKeys.has(key))
        ? held.contentOnlyKeys
        : contentOnlyKeys,
    }
    return next.items === held.items && next.contentOnlyKeys === held.contentOnlyKeys &&
      next.hiddenSettledCount === held.hiddenSettledCount && next.workingCount === held.workingCount &&
      next.snoozedCount === held.snoozedCount && next.settledCount === held.settledCount
      ? held
      : next
  }
}
