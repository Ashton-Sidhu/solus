import { KeyedListeners, Listeners } from '../../lib/listeners'
import type { KeyValueStore } from '../../platform/ports'

export interface DraftCaret {
  readonly text: string
  readonly start: number
  readonly end: number
}

export interface ComposerDraftsOptions<Draft> {
  readonly storage: () => KeyValueStore
  readonly scope: () => string
  readonly empty: Draft
  readonly isEmpty: (draft: Draft) => boolean
  readonly parse: (value: unknown) => Draft | null
  readonly encode?: (draft: Draft) => unknown
  readonly persistDelayMs?: number
}

export function textEdit(previous: string, text: string): { readonly start: number; readonly previousEnd: number; readonly end: number } {
  const shared = Math.min(previous.length, text.length)
  let start = 0
  while (start < shared && previous[start] === text[start]) start += 1
  let suffix = 0
  while (suffix < shared - start && previous[previous.length - 1 - suffix] === text[text.length - 1 - suffix]) suffix += 1
  return { start, previousEnd: previous.length - suffix, end: text.length - suffix }
}

export function caretInText(caret: DraftCaret, text: string): { start: number; end: number } {
  if (caret.text === text) return { start: caret.start, end: caret.end }
  const edit = textEdit(caret.text, text)
  const map = (position: number) => position <= edit.start ? position : position >= edit.previousEnd ? position + edit.end - edit.previousEnd : edit.end
  const start = map(caret.start)
  return { start, end: Math.max(start, map(caret.end)) }
}

const STORAGE_PREFIX = 'composer-draft:'
const ALL_FIELDS = '\u0000draft'
const CARET = '\u0000caret'
const IMPORTING = '\u0000importing'
const RESET = '\u0000reset'

export class ComposerDrafts<Draft extends object> {
  readonly keysChanged = new Listeners()
  private readonly fields = new KeyedListeners()
  private readonly drafts = new Map<string, Draft>()
  private readonly carets = new Map<string, DraftCaret>()
  private readonly importingKeys = new Set<string>()
  private readonly resets = new Map<string, number>()
  private readonly pending = new Set<string>()
  private timer: ReturnType<typeof setTimeout> | null = null
  private loadedScope: string | null = null
  private keyList: readonly string[] = []
  private keyListStale = true
  private resetCounter = 0

  constructor(private readonly options: ComposerDraftsOptions<Draft>) {}

  draft(key: string): Draft {
    this.load()
    return this.drafts.get(key) ?? this.options.empty
  }

  field<Field extends keyof Draft>(key: string, field: Field): Draft[Field] {
    return this.draft(key)[field]
  }

  has(key: string): boolean {
    this.load()
    return this.drafts.has(key)
  }

  keys(): readonly string[] {
    this.load()
    if (this.keyListStale) {
      this.keyList = [...this.drafts.keys()]
      this.keyListStale = false
    }
    return this.keyList
  }

  subscribe(key: string, field: keyof Draft | null, listener: () => void): () => void {
    return this.fields.subscribe(listenerKey(key, field === null ? ALL_FIELDS : String(field)), listener)
  }

  update(key: string, change: (draft: Draft) => Draft): Draft {
    const current = this.draft(key)
    const next = change(current)
    if (next !== current) this.write(key, current, next)
    return next
  }

  replace(key: string, next: Draft): void {
    const current = this.draft(key)
    if (next !== current) this.write(key, current, next)
  }

  remove(key: string): void {
    this.load()
    const current = this.drafts.get(key)
    if (current === undefined) return
    this.write(key, current, this.options.empty)
  }

  removeWhere(test: (key: string, draft: Draft) => boolean): Draft[] {
    const removed: Draft[] = []
    for (const key of [...this.keys()]) {
      const draft = this.drafts.get(key)!
      if (!test(key, draft)) continue
      removed.push(draft)
      this.remove(key)
    }
    return removed
  }

  caret(key: string): DraftCaret | null {
    return this.carets.get(key) ?? null
  }

  setCaret(key: string, caret: DraftCaret): void {
    const current = this.carets.get(key)
    if (current?.text === caret.text && current.start === caret.start && current.end === caret.end) return
    this.carets.set(key, caret)
    this.fields.notify(listenerKey(key, CARET))
  }

  subscribeCaret(key: string, listener: () => void): () => void {
    return this.fields.subscribe(listenerKey(key, CARET), listener)
  }

  isImporting(key: string): boolean {
    return this.importingKeys.has(key)
  }

  setImporting(key: string, importing: boolean): void {
    if (this.importingKeys.has(key) === importing) return
    if (importing) this.importingKeys.add(key)
    else this.importingKeys.delete(key)
    this.fields.notify(listenerKey(key, IMPORTING))
  }

  subscribeImporting(key: string, listener: () => void): () => void {
    return this.fields.subscribe(listenerKey(key, IMPORTING), listener)
  }

  resetGeneration(key: string): number {
    return this.resets.get(key) ?? 0
  }

  nextResetGeneration(): number {
    this.resetCounter += 1
    return this.resetCounter
  }

  markReset(key: string): void {
    this.resets.set(key, this.nextResetGeneration())
    this.fields.notify(listenerKey(key, RESET))
  }

  subscribeReset(key: string, listener: () => void): () => void {
    return this.fields.subscribe(listenerKey(key, RESET), listener)
  }

  followScope(): void {
    if (this.loadedScope === null || this.loadedScope === this.options.scope()) return
    this.flush()
    const previous = new Map(this.drafts)
    const carets = [...this.carets.keys(), ...this.importingKeys]
    this.drafts.clear()
    this.carets.clear()
    this.importingKeys.clear()
    this.loadedScope = null
    this.load()
    for (const key of new Set([...previous.keys(), ...this.drafts.keys()])) {
      this.notifyChanged(key, previous.get(key) ?? this.options.empty, this.drafts.get(key) ?? this.options.empty)
    }
    for (const key of carets) {
      this.fields.notify(listenerKey(key, CARET))
      this.fields.notify(listenerKey(key, IMPORTING))
    }
    this.keyListStale = true
    this.keysChanged.notify()
  }

  flush(): void {
    if (this.timer !== null) clearTimeout(this.timer)
    this.timer = null
    if (this.loadedScope === null) return
    const storage = this.options.storage()
    for (const key of this.pending) {
      const draft = this.drafts.get(key)
      const storageKey = this.storageKey(this.loadedScope, key)
      try {
        if (draft === undefined) storage.removeItem(storageKey)
        else storage.setItem(storageKey, JSON.stringify(this.options.encode ? this.options.encode(draft) : draft))
      } catch (error) {
        console.warn('[composer-drafts] could not save a draft', error)
      }
    }
    this.pending.clear()
  }

  private load(): void {
    if (this.loadedScope !== null) return
    const scope = this.options.scope()
    this.loadedScope = scope
    const prefix = this.storageKey(scope, '')
    let storage: KeyValueStore
    let keys: string[]
    try {
      storage = this.options.storage()
      keys = storage.keys()
    } catch (error) {
      console.warn('[composer-drafts] could not read drafts', error)
      return
    }
    for (const storageKey of keys) {
      if (!storageKey.startsWith(prefix)) continue
      const key = storageKey.slice(prefix.length)
      const draft = readDraft(storage, storageKey, this.options.parse)
      if (draft === null || this.options.isEmpty(draft)) {
        storage.removeItem(storageKey)
        continue
      }
      this.drafts.set(key, draft)
    }
    this.keyListStale = true
  }

  private write(key: string, current: Draft, next: Draft): void {
    const wasPresent = this.drafts.has(key)
    const present = !this.options.isEmpty(next)
    if (present) this.drafts.set(key, next)
    else this.drafts.delete(key)
    this.notifyChanged(key, current, present ? next : this.options.empty)
    if (wasPresent !== present) {
      this.keyListStale = true
      this.keysChanged.notify()
    }
    this.schedule(key)
  }

  private schedule(key: string): void {
    this.pending.add(key)
    if (this.timer !== null) clearTimeout(this.timer)
    this.timer = setTimeout(() => this.flush(), this.options.persistDelayMs ?? 300)
  }

  private notifyChanged(key: string, before: Draft, after: Draft): void {
    if (before === after) return
    for (const field of new Set([...Object.keys(before), ...Object.keys(after)])) {
      if (before[field as keyof Draft] !== after[field as keyof Draft]) this.fields.notify(listenerKey(key, field))
    }
    this.fields.notify(listenerKey(key, ALL_FIELDS))
  }

  private storageKey(scope: string, key: string): string {
    return `${STORAGE_PREFIX}${scope}\u0000${key}`
  }
}

function listenerKey(key: string, field: string): string {
  return `${field}\u0001${key}`
}

function readDraft<Draft>(storage: KeyValueStore, storageKey: string, parse: (value: unknown) => Draft | null): Draft | null {
  try {
    const raw = storage.getItem(storageKey)
    return raw === null ? null : parse(JSON.parse(raw))
  } catch {
    return null
  }
}
