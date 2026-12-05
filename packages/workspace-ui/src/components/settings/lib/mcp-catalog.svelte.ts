import type { CatalogCategoryId, CatalogEntry } from '@solus/contracts/integration-types'
import { mcpStore } from '../../../contexts/mcp'
import { McpInstalls } from './mcp-installs.svelte'

export const CATALOG_PAGE_SIZE = 24
const SEARCH_DELAY_MS = 250

export class McpCatalog extends McpInstalls {
  query = $state('')
  category = $state<CatalogCategoryId | null>(null)
  entries = $state<CatalogEntry[]>([])
  total = $state(0)
  loading = $state(true)
  loadingMore = $state(false)
  error = $state('')
  private sequence = 0
  private timer: ReturnType<typeof setTimeout> | null = null

  constructor(serverId: string, query = '') {
    super(serverId)
    this.query = query
    void this.load()
  }

  get hasMore(): boolean {
    return this.entries.length < this.total
  }

  setQuery(value: string): void {
    if (value === this.query) return
    this.query = value
    this.loading = true
    this.sequence++
    if (this.timer) clearTimeout(this.timer)
    this.timer = setTimeout(() => void this.load(), value.trim() ? SEARCH_DELAY_MS : 0)
  }

  setCategory(value: CatalogCategoryId | null): void {
    if (value === this.category) return
    this.category = value
    void this.load()
  }

  async load(): Promise<void> {
    if (this.timer) clearTimeout(this.timer)
    const sequence = ++this.sequence
    this.loading = true
    this.loadingMore = false
    this.error = ''
    try {
      const page = await mcpStore.integrations.catalogPage(this.serverId, this.query.trim(), this.category, 0, CATALOG_PAGE_SIZE)
      if (sequence !== this.sequence) return
      this.entries = page.entries
      this.total = page.total
    } catch {
      if (sequence !== this.sequence) return
      this.entries = []
      this.total = 0
      this.error = 'The catalog is not available now. You can still add a server by its address.'
    }
    this.loading = false
  }

  async loadMore(): Promise<void> {
    if (this.loading || this.loadingMore || !this.hasMore) return
    const sequence = this.sequence
    this.loadingMore = true
    try {
      const page = await mcpStore.integrations.catalogPage(this.serverId, this.query.trim(), this.category, this.entries.length, CATALOG_PAGE_SIZE)
      if (sequence !== this.sequence) return
      const shown = new Set(this.entries.map((entry) => entry.id))
      this.entries.push(...page.entries.filter((entry) => !shown.has(entry.id)))
      this.total = page.total
    } catch {
    } finally {
      if (sequence === this.sequence) this.loadingMore = false
    }
  }

  dispose(): void {
    if (this.timer) clearTimeout(this.timer)
    this.sequence++
  }
}
