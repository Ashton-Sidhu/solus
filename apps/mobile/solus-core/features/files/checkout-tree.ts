import { sameItems } from '@solus/client-core/keep-equal'
import { hostPathBaseName, isAbsoluteHostPath, isInsideHostPath, joinHostPath } from '@solus/contracts/host-path'
import type { DirectoryEntry } from '@solus/contracts/types'
import { shownValue } from '../../lib/host-query'
import { Listeners } from '../../lib/listeners'
import type { CheckoutFiles } from './checkout-files'
import { ancestorPaths, goneFromListings, listedTreeRows, matchedTreeRows, rowKeeper, searchIndex, type TreeRow } from './lib/file-tree'


const SEARCH_LIMIT = 200
const REFRESH_WORKERS = 4
const NO_ROWS: readonly TreeRow[] = []
const NO_PATHS: ReadonlySet<string> = new Set()

export interface CheckoutTreeView {
  readonly rows: readonly TreeRow[]
  readonly expandedPaths: ReadonlySet<string>
  readonly loadingPaths: ReadonlySet<string>
  readonly selectedPath: string | null
  readonly error: Error | null
  readonly isPending: boolean
  readonly isRefreshing: boolean
  readonly isSearchTruncated: boolean
}

function samePaths(next: ReadonlySet<string>, held: ReadonlySet<string>): boolean {
  if (next.size !== held.size) return false
  for (const path of next) if (!held.has(path)) return false
  return true
}

export class CheckoutTree {
  readonly changes = new Listeners()
  private otherFolders: readonly string[] = []
  private readonly followed = new Map<string, () => void>()
  private expanded: ReadonlySet<string> = NO_PATHS
  private selected: string | null = null
  private revealed: { path: string | null; ancestors: ReadonlySet<string> } = { path: null, ancestors: NO_PATHS }
  private query = ''
  private readers = 0
  private isRefreshing = false
  private refreshVersion = 0
  private listedRows = NO_ROWS
  private rows = NO_ROWS
  private loading = NO_PATHS
  private held: CheckoutTreeView | null = null

  constructor(
    private readonly files: CheckoutFiles,
    readonly hostId: string,
    readonly cwd: string,
  ) {}

  view = (): CheckoutTreeView => {
    this.held ??= this.build()
    return this.held
  }

  mount = (): (() => void) => {
    this.readers++
    this.follow()
    return () => {
      this.readers--
      this.follow()
    }
  }

  toggle(path: string): void {
    const expanded = new Set(this.expanded)
    if (!expanded.delete(path)) {
      expanded.add(path)
      const key = this.listingKey(path)
      if (this.files.listings.stateOf(key).kind === 'failed') void this.files.listings.refresh(key)
    }
    this.expanded = expanded
    this.follow()
    this.emit()
  }

  select(path: string): void {
    if (this.selected === path) return
    this.selected = path
    this.emit()
  }

  reveal(path: string | null): void {
    const handled = this.revealed.path === path ? this.revealed.ancestors : NO_PATHS
    const inside = path !== null && !isAbsoluteHostPath(path) && !path.split('/').includes('..')
    const ancestors = inside ? ancestorPaths(path).filter((ancestor) => !handled.has(ancestor)) : []
    if (this.revealed.path === path && ancestors.length === 0) return
    this.revealed = { path, ancestors: new Set([...handled, ...ancestors]) }
    this.selected = path
    if (ancestors.some((ancestor) => !this.expanded.has(ancestor))) this.expanded = new Set([...this.expanded, ...ancestors])
    this.follow()
    const indexedAt = this.files.indexes.readAt(this.files.indexKey(this.hostId, this.cwd))
    for (const directoryPath of indexedAt > 0 ? ['', ...ancestors] : []) {
      const key = this.listingKey(directoryPath)
      const listedAt = this.files.listings.readAt(key)
      if (listedAt > 0 && listedAt < indexedAt) void this.files.listings.refresh(key)
    }
    this.emit()
  }

  search(query: string, otherFolders: readonly string[] = []): void {
    const folders = otherFolders.filter((folder, at) => folder !== '' && !isInsideHostPath(this.cwd, folder) && otherFolders.indexOf(folder) === at)
    if (this.query === query && sameItems(folders, this.otherFolders)) return
    this.query = query
    this.otherFolders = folders
    this.follow()
    this.emit()
  }

  refresh = async (): Promise<void> => {
    if (this.readers === 0) return
    const version = ++this.refreshVersion
    this.isRefreshing = true
    this.emit()
    const listings = ['', ...this.shownExpanded()].map((directoryPath) => this.listingKey(directoryPath)).values()
    const worker = async () => {
      for (const key of listings) {
        if (version !== this.refreshVersion) return
        await this.files.listings.refresh(key)
      }
    }
    await Promise.all([
      ...this.indexKeys().map((key) => this.files.indexes.refresh(key)),
      ...Array.from({ length: REFRESH_WORKERS }, worker),
    ])
    if (version !== this.refreshVersion) return
    this.isRefreshing = false
    this.emit()
  }

  private listingKey(directoryPath: string): string {
    return this.files.listingKey(this.hostId, this.cwd, directoryPath)
  }

  private indexKeys(): string[] {
    return this.query === '' ? [] : [this.cwd, ...this.otherFolders].map((folder) => this.files.indexKey(this.hostId, folder))
  }

  private shownExpanded(): string[] {
    return [...this.expanded].filter((path) => ancestorPaths(path).every((ancestor) => this.expanded.has(ancestor)))
  }

  private follow(): void {
    const wanted = new Map<string, () => () => void>()
    if (this.readers > 0) {
      for (const directoryPath of ['', ...this.shownExpanded()]) {
        const key = this.listingKey(directoryPath)
        wanted.set(`listing:${key}`, () => this.files.listings.subscribe(key, this.onRead))
      }
      for (const key of this.indexKeys()) wanted.set(`index:${key}`, () => this.files.indexes.subscribe(key, this.onRead))
    }
    for (const [id, stop] of Array.from(this.followed)) {
      if (wanted.has(id)) continue
      this.followed.delete(id)
      stop()
    }
    for (const [id, start] of wanted) {
      if (this.followed.has(id)) continue
      const starting = () => {}
      this.followed.set(id, starting)
      const stop = start()
      if (this.followed.get(id) === starting) this.followed.set(id, stop)
      else stop()
    }
  }

  private onRead = (): void => {
    this.reconcile()
    this.emit()
  }

  private emit(): void {
    this.held = null
    this.changes.notify()
  }

  private reconcile(): void {
    const ready = (directoryPath: string): readonly DirectoryEntry[] | null => {
      const state = this.files.listings.stateOf(this.listingKey(directoryPath))
      return state.kind === 'ready' ? state.value : null
    }
    const expanded = [...this.expanded].filter((path) => !goneFromListings(path, true, ready))
    if (expanded.length !== this.expanded.size) {
      this.expanded = new Set(expanded)
      this.follow()
    }
    if (this.selected !== null && !isAbsoluteHostPath(this.selected) && goneFromListings(this.selected, false, ready)) this.selected = null
  }

  private build(): CheckoutTreeView {
    const listings = this.files.listings
    const root = listings.stateOf(this.listingKey(''))
    const loading = new Set<string>()
    let error = root.kind === 'failed' ? root.error : null
    let directoryError: Error | null = null
    this.listedRows = listedTreeRows((directoryPath) => {
      const state = directoryPath === '' ? root : listings.stateOf(this.listingKey(directoryPath))
      if (directoryPath !== '' && state.kind === 'loading') loading.add(directoryPath)
      if (directoryPath !== '' && state.kind === 'failed') directoryError ??= state.error
      return shownValue(state)
    }, this.expanded, this.listedRows)
    let rows = this.listedRows
    let isPending = root.kind === 'idle' || root.kind === 'loading' || loading.size > 0
    let isSearchTruncated = false
    if (this.query !== '') {
      const index = this.files.indexes.stateOf(this.files.indexKey(this.hostId, this.cwd))
      const indexed = shownValue(index)
      const found = indexed ? searchIndex(indexed, this.query, SEARCH_LIMIT) : null
      if (index.kind === 'failed') error ??= index.error
      if (!indexed && index.kind !== 'failed') isPending = true
      isSearchTruncated = found?.truncated ?? false
      const matched: TreeRow[] = [...matchedTreeRows(found?.matches ?? [], this.rows)]
      const keep = rowKeeper(this.rows)
      for (const folder of this.otherFolders) {
        const other = this.files.indexes.stateOf(this.files.indexKey(this.hostId, folder))
        const otherIndexed = shownValue(other)
        if (other.kind === 'failed') error ??= other.error
        if (!otherIndexed) {
          if (other.kind !== 'failed') isPending = true
          continue
        }
        const otherFound = searchIndex(otherIndexed, this.query, SEARCH_LIMIT)
        if (otherFound.truncated) isSearchTruncated = true
        for (const match of otherFound.matches) {
          const path = joinHostPath(folder, match.path)
          if (match.isDir || isInsideHostPath(this.cwd, path)) continue
          matched.push(keep({ path, name: `${hostPathBaseName(folder)}/${match.path}`, isDir: false, depth: 0 }))
        }
      }
      rows = matched
    }
    this.rows = sameItems(rows, this.rows) ? this.rows : rows
    this.loading = samePaths(loading, this.loading) ? this.loading : loading
    return {
      rows: this.rows,
      expandedPaths: this.expanded,
      loadingPaths: this.loading,
      selectedPath: this.selected,
      error: error ?? directoryError,
      isPending,
      isRefreshing: this.isRefreshing,
      isSearchTruncated,
    }
  }
}
