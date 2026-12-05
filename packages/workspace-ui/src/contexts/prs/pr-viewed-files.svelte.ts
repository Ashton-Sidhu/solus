




import { SvelteMap } from 'svelte/reactivity'
import type { PrViewedFileChange, PrViewedFileState, PrViewedFiles as HostViewedFiles } from '@solus/contracts/providers'

export type ViewedFileState = PrViewedFileState | 'unknown'

export const VIEWED_FILES_BATCH_LIMIT = 3000

export const VIEWED_FILES_FRESH_MS = 30_000

export interface PrViewedFilesDeps {
  read: () => Promise<HostViewedFiles>
  write: (changes: PrViewedFileChange[]) => Promise<void>
  debounceMs?: number
}

export class PrViewedFiles {
  loaded = $state(false)
  complete = $state(true)
  loadError = $state<string | null>(null)
  writeError = $state<string | null>(null)

  readonly #states = new SvelteMap<string, PrViewedFileState>()
  readonly #pending = new Map<string, boolean>()
  readonly #before = new Map<string, PrViewedFileState | undefined>()
  readonly #writing = new Map<string, number>()
  readonly #deps: PrViewedFilesDeps
  #timer: ReturnType<typeof setTimeout> | null = null
  #readGeneration = 0
  #readAt = 0
  #reading: Promise<void> | null = null

  constructor(deps: PrViewedFilesDeps) {
    this.#deps = deps
  }

  stateFor(path: string): ViewedFileState {
    return this.#states.get(path) ?? (this.complete ? 'unviewed' : 'unknown')
  }

  isViewed(path: string): boolean {
    return this.#states.get(path) === 'viewed'
  }

  viewedCount(paths: readonly string[]): number {
    let count = 0
    for (const path of paths) if (this.#states.get(path) === 'viewed') count++
    return count
  }

  async load(opts: { force?: boolean } = {}): Promise<void> {
    if (!opts.force) {
      if (this.#reading) return this.#reading
      if (this.loaded && Date.now() - this.#readAt < VIEWED_FILES_FRESH_MS) return
    }
    const reading = this.#read()
    this.#reading = reading
    try {
      await reading
    } finally {
      if (this.#reading === reading) this.#reading = null
    }
  }

  async #read(): Promise<void> {
    const generation = ++this.#readGeneration
    try {
      const answer = await this.#deps.read()
      if (generation !== this.#readGeneration) return
      const listed = new Set<string>()
      for (const file of answer.files) {
        listed.add(file.path)
        if (!this.#isUnanswered(file.path)) this.#states.set(file.path, file.state)
      }
      for (const path of this.#states.keys()) {
        if (!listed.has(path) && !this.#isUnanswered(path)) this.#states.delete(path)
      }
      this.complete = answer.complete
      this.loadError = null
      this.loaded = true
      this.#readAt = Date.now()
    } catch (error) {
      if (generation !== this.#readGeneration) return
      this.loadError = error instanceof Error ? error.message : String(error)
    }
  }

  toggle(path: string): void {
    this.setViewed(path, this.#states.get(path) !== 'viewed')
  }

  setViewed(path: string, viewed: boolean): void {
    if (!this.#before.has(path)) this.#before.set(path, this.#states.get(path))
    this.#states.set(path, viewed ? 'viewed' : 'unviewed')
    this.#pending.set(path, viewed)
    if (this.#timer) clearTimeout(this.#timer)
    this.#timer = setTimeout(() => void this.flush(), this.#deps.debounceMs ?? 400)
  }

  async flush(): Promise<void> {
    if (this.#timer) clearTimeout(this.#timer)
    this.#timer = null
    if (this.#pending.size === 0) return
    const changes = [...this.#pending].map(([path, viewed]) => ({ path, viewed }))
    const before = new Map(this.#before)
    this.#pending.clear()
    this.#before.clear()
    for (const { path } of changes) this.#writing.set(path, (this.#writing.get(path) ?? 0) + 1)
    try {
      for (let start = 0; start < changes.length; start += VIEWED_FILES_BATCH_LIMIT) {
        await this.#deps.write(changes.slice(start, start + VIEWED_FILES_BATCH_LIMIT))
      }
      this.writeError = null
    } catch (error) {
      for (const { path, viewed } of changes) {
        if (this.#pending.has(path) || this.#states.get(path) !== (viewed ? 'viewed' : 'unviewed')) continue
        const previous = before.get(path)
        if (previous === undefined) this.#states.delete(path)
        else this.#states.set(path, previous)
      }
      this.writeError = error instanceof Error ? error.message : String(error)
    } finally {
      for (const { path } of changes) {
        const count = (this.#writing.get(path) ?? 1) - 1
        if (count > 0) this.#writing.set(path, count)
        else this.#writing.delete(path)
      }
    }
  }

  #isUnanswered(path: string): boolean {
    return this.#pending.has(path) || this.#writing.has(path)
  }
}
