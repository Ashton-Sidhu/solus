import { hostKey } from './host-key'
import {
  changedSettings,
  pageParts,
  pageSettings,
  partsOf,
  planApply,
  readPlace,
  settingsToWrite,
  writePlace,
  type ApplyGuard,
  type ApplyHostApi,
  type ApplyListing,
  type ApplyPlace,
  type ApplyPlan,
  type ApplyScope,
  type ApplySetting,
  type ApplySource,
  type PlaceCopy,
} from './apply-settings'

const HOSTS_AT_ONCE = 8

export interface ApplyTarget extends ApplyPlace {
  name: string
  detail?: string | null
}

export interface ApplySessionPorts {
  /** The other connected hosts, or the other checkouts of the project. */
  targets(place: ApplyPlace): ApplyTarget[]
  nameOf(place: ApplyPlace): string
  api(hostId: string): ApplyHostApi
  guard(hostId: string): ApplyGuard
  isSignedIn(): boolean
}

interface Written {
  place: ApplyPlace
  settings: ApplySetting[]
  before: PlaceCopy
}

export type ApplyBar =
  | { kind: 'changed'; place: ApplyPlace; changes: { setting: ApplySetting; before: PlaceCopy }[] }
  | { kind: 'applied'; place: ApplyPlace; settings: ApplySetting[]; appliedCount: number; failedCount: number; written: Written[] }

export interface ApplyRow {
  key: string
  target: ApplyTarget
  state: 'loading' | 'ready' | 'same' | 'held' | 'blocked'
  now: string
  title: string
  note: string
  isTicked: boolean
}

export interface ApplySettingRow {
  id: string
  label: string
  text: string
  isTicked: boolean
}

export type ApplyTickState = 'none' | 'some' | 'all'

export interface ApplyWindowView {
  isProject: boolean
  fromName: string
  phase: 'loading' | 'choose' | 'applying' | 'failed'
  error: string
  settings: ApplySettingRow[]
  query: string
  targetCount: number
  rows: ApplyRow[]
  allState: ApplyTickState
  canTickAll: boolean
  tickedCount: number
  canApply: boolean
  leftOutText: string
}

const placeKey = (place: ApplyPlace): string => hostKey(place.hostId, place.path ?? '')
const plural = (count: number, noun: string): string => `${count} ${noun}${count === 1 ? '' : 's'}`

async function eachPlace<T>(items: readonly T[], run: (item: T) => Promise<void>): Promise<void> {
  const queue = [...items]
  await Promise.all(Array.from({ length: Math.min(HOSTS_AT_ONCE, queue.length) }, async () => {
    for (let item = queue.shift(); item !== undefined; item = queue.shift()) await run(item)
  }))
}

type TargetCopy = { kind: 'loading' } | { kind: 'loaded'; copy: PlaceCopy } | { kind: 'failed'; message: string }

const LOADING: TargetCopy = { kind: 'loading' }

export class ApplyWindow {
  readonly targets: readonly ApplyTarget[]
  query = ''
  settings: readonly ApplySetting[] = []
  phase: ApplyWindowView['phase'] = 'loading'
  error = ''
  private source: ApplySource | null = null
  private readonly chosen: Set<string>
  private readonly ticked = new Set<string>()
  private readonly copies = new Map<string, TargetCopy>()
  private readonly failures = new Map<string, string>()

  constructor(
    readonly scope: ApplyScope,
    private readonly listing: ApplyListing | null,
    private readonly extra: readonly ApplySetting[],
    chosenIds: readonly string[],
    private readonly ports: ApplySessionPorts,
    private readonly notify: () => void,
  ) {
    this.targets = ports.targets(scope.place)
    this.chosen = new Set(chosenIds)
  }

  view(): ApplyWindowView {
    return {
      isProject: this.scope.place.path !== undefined,
      fromName: this.ports.nameOf(this.scope.place),
      phase: this.phase,
      error: this.error,
      settings: this.settingRows,
      query: this.query,
      targetCount: this.targets.length,
      rows: this.visibleTargets.map((target) => this.rowOf(target)),
      allState: this.allState,
      canTickAll: this.canTickAll,
      tickedCount: this.tickedTargets().length,
      canApply: this.canApply,
      leftOutText: this.leftOutText,
    }
  }

  private get settingRows(): ApplySettingRow[] {
    const source = this.source
    return source ? this.settings.map((setting) => ({
      id: setting.id,
      label: setting.label,
      text: setting.text(source.copy, source.place),
      isTicked: this.chosen.has(setting.id),
    })) : []
  }

  get chosenSettings(): ApplySetting[] {
    return this.settings.filter((setting) => this.chosen.has(setting.id))
  }

  private get visibleTargets(): ApplyTarget[] {
    const words = this.query.trim().toLowerCase().split(/\s+/).filter(Boolean)
    return words.length === 0 ? [...this.targets] : this.targets.filter((target) => {
      const text = `${target.name} ${target.detail ?? ''}`.toLowerCase()
      return words.every((word) => text.includes(word))
    })
  }

  private get allState(): ApplyTickState {
    const open = this.visibleTargets.filter((target) => this.isInAll(target))
    const count = open.filter((target) => this.ticked.has(placeKey(target))).length
    return count === 0 ? 'none' : count === open.length ? 'all' : 'some'
  }

  private get canTickAll(): boolean {
    return this.visibleTargets.some((target) => this.isInAll(target))
  }

  private get canApply(): boolean {
    return this.phase === 'choose' && this.chosen.size > 0 && this.tickedTargets().length > 0
  }

  /** Why hosts that match stay without a tick. */
  private get leftOutText(): string {
    if (this.chosen.size === 0) return 'Choose a setting first.'
    const reasons = new Map<string, number>()
    for (const target of this.visibleTargets) {
      if (this.ticked.has(placeKey(target))) continue
      const plan = this.planOf(target)
      if (!plan || plan.change.length > 0) continue
      const summary = (plan.held[0] ?? plan.blocked[0])?.issue.summary
      if (summary) reasons.set(summary, (reasons.get(summary) ?? 0) + 1)
    }
    return [...reasons].map(([summary, count]) => `${count} ${summary}.`).join(' ')
  }

  async load(): Promise<void> {
    this.phase = 'loading'
    this.error = ''
    const { place } = this.scope
    try {
      const parts = [...new Set([...(this.listing ? pageParts(this.scope, this.listing) : []), ...partsOf(this.extra)])]
      const copy = await readPlace(this.ports.api(place.hostId), place, parts)
      const listed = this.listing ? pageSettings(this.scope, this.listing, copy) : []
      this.source = { place, copy }
      this.settings = [...this.extra, ...listed.filter((setting) => !this.extra.some((known) => known.id === setting.id))]
      for (const id of this.chosen) if (!this.settings.some((setting) => setting.id === id)) this.chosen.delete(id)
      this.phase = 'choose'
      this.notify()
      await eachPlace(this.targets, (target) => this.loadTarget(target, parts))
      const only = this.targets.length === 1 ? this.targets[0]! : null
      if (only && this.isInAll(only)) this.ticked.add(placeKey(only))
    } catch (error) {
      this.phase = 'failed'
      this.error = error instanceof Error ? error.message : String(error)
    }
    this.notify()
  }

  search(query: string): void {
    this.query = query
    this.notify()
  }

  toggleSetting(id: string): void {
    if (!this.chosen.delete(id)) this.chosen.add(id)
    for (const target of this.targets) if (!this.isOpen(target)) this.ticked.delete(placeKey(target))
    this.notify()
  }

  toggleTarget(key: string): void {
    const target = this.targets.find((candidate) => placeKey(candidate) === key)
    if (!target || !this.isOpen(target)) return
    if (!this.ticked.delete(key)) this.ticked.add(key)
    this.notify()
  }

  toggleAll(): void {
    const isClearing = this.allState === 'all'
    for (const target of this.visibleTargets) {
      if (isClearing) this.ticked.delete(placeKey(target))
      else if (this.isInAll(target)) this.ticked.add(placeKey(target))
    }
    this.notify()
  }

  async apply(): Promise<{ written: Written[]; appliedCount: number; failedCount: number } | null> {
    const source = this.source
    if (!this.canApply || !source) return null
    this.phase = 'applying'
    this.failures.clear()
    this.notify()
    const settings = this.chosenSettings
    const written: Written[] = []
    const targets = this.tickedTargets()
    let failedCount = 0
    await eachPlace(targets, async (target) => {
      const api = this.ports.api(target.hostId)
      try {
        const before = await readPlace(api, target, partsOf(settings))
        const chosen = settingsToWrite(planApply(settings, source, target, before, this.ports.guard(target.hostId)))
        if (chosen.length === 0) return
        written.push({ place: target, settings: chosen, before })
        await writePlace(api, target, chosen, source)
      } catch (error) {
        failedCount++
        this.failures.set(placeKey(target), error instanceof Error ? error.message : String(error))
      }
    })
    return { written, appliedCount: targets.length - failedCount, failedCount }
  }

  private async loadTarget(target: ApplyTarget, parts: ReturnType<typeof partsOf>): Promise<void> {
    const key = placeKey(target)
    try {
      this.copies.set(key, { kind: 'loaded', copy: await readPlace(this.ports.api(target.hostId), target, parts) })
    } catch (error) {
      this.copies.set(key, { kind: 'failed', message: error instanceof Error ? error.message : String(error) })
    }
    this.notify()
  }

  private planOf(target: ApplyTarget): ApplyPlan | null {
    const loaded = this.copies.get(placeKey(target)) ?? LOADING
    if (loaded.kind !== 'loaded' || !this.source) return null
    return planApply(this.chosenSettings, this.source, target, loaded.copy, this.ports.guard(target.hostId))
  }

  private stateOf(target: ApplyTarget, plan: ApplyPlan | null): ApplyRow['state'] {
    if (!plan) return this.copies.get(placeKey(target))?.kind === 'failed' ? 'blocked' : 'loading'
    if (plan.change.length > 0 || this.chosen.size === 0) return 'ready'
    if (plan.held.length > 0) return 'held'
    return plan.blocked.length > 0 ? 'blocked' : 'same'
  }

  private isOpen(target: ApplyTarget): boolean {
    const state = this.stateOf(target, this.planOf(target))
    return state === 'ready' || state === 'same' || state === 'held'
  }

  private isInAll(target: ApplyTarget): boolean {
    const state = this.stateOf(target, this.planOf(target))
    return state === 'ready' || state === 'same'
  }

  private tickedTargets(): ApplyTarget[] {
    return this.targets.filter((target) => this.ticked.has(placeKey(target)))
  }

  private rowOf(target: ApplyTarget): ApplyRow {
    const key = placeKey(target)
    const plan = this.planOf(target)
    const loaded = this.copies.get(key) ?? LOADING
    const copy = loaded.kind === 'loaded' ? loaded.copy : null
    const chosen = this.chosenSettings
    const differing = plan ? chosen.length - plan.same.length : 0
    return {
      key,
      target,
      state: this.stateOf(target, plan),
      now: !copy || chosen.length === 0 ? '' : chosen.length === 1 ? chosen[0]!.text(copy, target) : `${differing} of ${chosen.length} differ`,
      title: copy ? chosen.map((setting) => `${setting.label}: ${setting.text(copy, target)}`).join('\n') : '',
      note: this.noteOf(key, target, plan, loaded),
      isTicked: this.ticked.has(key),
    }
  }

  private noteOf(key: string, target: ApplyTarget, plan: ApplyPlan | null, loaded: TargetCopy): string {
    const failure = this.failures.get(key)
    if (failure) return `Could not save: ${failure}`
    if (loaded.kind === 'failed') return `Could not read: ${loaded.message}`
    if (loaded.kind === 'loading' || !plan || this.chosen.size === 0) return ''
    const left = [...plan.held, ...plan.blocked]
    if (left.length === 0) return plan.change.length === 0 ? 'Already the same' : ''
    if (plan.change.length === 0) return left[0]!.issue.text
    return left.length === 1 ? `Keeps ${left[0]!.setting.text(loaded.copy, target)}` : `Keeps ${left.length} of its own`
  }
}

export class ApplySettingsSession {
  window: ApplyWindow | null = null
  isUndoing = false
  private readonly bars = new Map<string, ApplyBar>()
  private readonly listeners = new Set<() => void>()
  private isOpen = false

  constructor(private readonly ports: ApplySessionPorts) {}

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  /** Changes count only while the settings page shows. */
  open(): () => void {
    this.isOpen = true
    return () => {
      this.isOpen = false
      this.bars.clear()
      this.window = null
      this.notify()
    }
  }

  barFor(place: ApplyPlace): ApplyBar | null {
    return this.hasTargets(place) ? this.bars.get(placeKey(place)) ?? null : null
  }

  hasTargets(place: ApplyPlace): boolean {
    return this.ports.targets(place).length > 0
  }

  record(place: ApplyPlace, before: PlaceCopy, after: PlaceCopy): void {
    if (!this.isOpen) return
    const key = placeKey(place)
    const bar = this.bars.get(key)
    const known = bar?.kind === 'changed' ? bar.changes : []
    const scope = this.scopeOf(place)
    const kept = known.filter(({ setting, before: first }) => !setting.isKnown(after, place) || !setting.isSame(first, place, after, place))
    const added = changedSettings(scope, before, after)
      .filter((setting) => !known.some((change) => change.setting.id === setting.id))
      .map((setting) => ({ setting, before }))
    if (added.length === 0 && kept.length === known.length) return
    const changes = [...kept, ...added]
    if (changes.length > 0) this.bars.set(key, { kind: 'changed', place, changes })
    else this.bars.delete(key)
    this.notify()
  }

  dismiss(place: ApplyPlace): void {
    this.bars.delete(placeKey(place))
    this.notify()
  }

  openWindow(place: ApplyPlace, listing: ApplyListing | null): void {
    const bar = this.bars.get(placeKey(place))
    const settings = bar?.kind === 'changed' ? bar.changes.map((change) => change.setting) : bar?.settings ?? []
    const window = new ApplyWindow(this.scopeOf(place), listing, settings, settings.map((setting) => setting.id), this.ports, () => this.notify())
    this.window = window
    this.notify()
    void window.load()
  }

  closeWindow(): void {
    if (this.window?.phase === 'applying') return
    this.window = null
    this.notify()
  }

  async apply(): Promise<void> {
    const window = this.window
    const settings = window?.chosenSettings ?? []
    const result = await window?.apply()
    if (!window || !result || !this.isOpen) return
    const { place } = window.scope
    this.bars.set(placeKey(place), { kind: 'applied', place, settings, ...result })
    this.window = null
    this.notify()
  }

  /** Before an apply it restores the shown host. After one it restores the hosts that changed. */
  async undo(place: ApplyPlace): Promise<void> {
    const bar = this.bars.get(placeKey(place))
    if (!bar || this.isUndoing) return
    this.isUndoing = true
    this.notify()
    const restores: Written[] = bar.kind === 'applied' ? bar.written
      : bar.changes.map(({ setting, before }) => ({ place, settings: [setting], before }))
    const byHost = Map.groupBy(restores, (restore) => restore.place.hostId)
    const failed: Written[] = []
    let failure = ''
    await eachPlace([...byHost.values()], async (onHost) => {
      for (const restore of onHost) {
        try {
          await writePlace(this.ports.api(restore.place.hostId), restore.place, restore.settings, { place: restore.place, copy: restore.before })
        } catch (error) {
          failure = error instanceof Error ? error.message : String(error)
          failed.push(restore)
        }
      }
    })
    this.isUndoing = false
    if (failed.length === 0) this.bars.delete(placeKey(place))
    else if (bar.kind === 'applied') this.bars.set(placeKey(place), { ...bar, written: failed })
    this.notify()
    if (failed.length > 0) throw new Error(failure)
  }

  private scopeOf(place: ApplyPlace): ApplyScope {
    return { place, isSignedIn: this.ports.isSignedIn() }
  }

  private notify(): void {
    for (const listener of this.listeners) listener()
  }
}

export function applyBarText(bar: ApplyBar, placeName: string): string {
  if (bar.kind === 'changed') return bar.changes.length === 1 ? `${bar.changes[0]!.setting.label} saved on ${placeName}` : `${bar.changes.length} changes saved on ${placeName}`
  const noun = bar.place.path ? 'checkout' : 'host'
  if (bar.appliedCount === 0) return `Could not save on ${plural(bar.failedCount, noun)}`
  const applied = `Applied to ${plural(bar.appliedCount, noun)}`
  return bar.failedCount > 0 ? `${applied}, ${bar.failedCount} not saved` : applied
}
