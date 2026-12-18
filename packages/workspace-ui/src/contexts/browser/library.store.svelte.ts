import { browserStartSections, type BrowserStartSection } from '@solus/client-core/browser-start'
import { bookmarkHtml } from '@solus/client-core/bookmark-html'
import type { BookmarkImport, BookmarkSources, Bookmark } from '@solus/contracts/browser-library'
import { serverConnections } from '@solus/client-core/server-connections'
import type { LibraryAction, LibraryCollection, LibraryResult, LibraryScope } from '@solus/contracts/browser-library'

export interface LibraryLocation extends LibraryScope {
  serverId: string
}

export class LibraryStore {
  sections = $state.raw<BrowserStartSection[]>([])
  result = $state.raw<LibraryResult>({ items: [], more: false })
  loading = $state(false)
  error = $state('')
  revision = $state(0)
  private generation = 0
  sources = $state.raw<BookmarkSources>()
  sourceError = $state('')
  importing = $state(false)
  private importSequence = 0

  async importFrom(serverId: string, request: BookmarkImport) {
    const sequence = ++this.importSequence
    this.importing = true
    this.sourceError = ''
    try {
      const result = await serverConnections.apiFor(serverId).browserBookmarkSources(request)
      if (sequence === this.importSequence) this.sources = result
    } catch (error) {
      if (sequence === this.importSequence) this.sourceError = error instanceof Error ? error.message : 'Cannot import bookmarks.'
    } finally {
      if (sequence === this.importSequence) this.importing = false
    }
  }

  async exportBookmarks({ serverId, ...scope }: LibraryLocation, collection: LibraryCollection) {
    const api = serverConnections.apiFor(serverId)
    const items: Bookmark[] = []
    try {
      while (items.length < 20000) {
        const result = await api.browserLibrary({ ...scope, collection, offset:items.length, action: { kind:'list' } })
        items.push(...result.items)
        if (!result.more) break
        if (!result.items.length || items.length >= 20000) throw new Error('Export up to 20,000 bookmarks at once.')
      }
      const href = URL.createObjectURL(new Blob([bookmarkHtml(items)], { type:'text/html' }))
      const link = document.createElement('a')
      link.download = 'solus-' + collection + '.html'
      link.href = href
      link.click()
      setTimeout(() => URL.revokeObjectURL(href), 1000)
    } catch (error) {
      this.error = error instanceof Error ? error.message : 'Cannot export bookmarks.'
    }
  }

  watch(serverId: string, bookmarksOnly = false) {
    const stop = serverConnections.eventsFor(serverId).subscribe('browser.libraryChanged', event => {
      if (!bookmarksOnly || !event.historyOnly) this.revision++
    })
    const reset = serverConnections.onReadinessChange(id => {
      if (id === serverId) this.revision++
    })
    return () => { stop(); reset(); this.generation++; this.importSequence++; this.sources = undefined; this.result = { items: [], more: false } }
  }

  async loadStart({ serverId, ...scope }: LibraryLocation) {
    const generation = ++this.generation
    this.loading = true
    this.error = ''
    try {
      const api = serverConnections.apiFor(serverId)
      const sections = await browserStartSections(scope, request => api.browserLibrary(request))
      if (generation === this.generation) this.sections = sections
    } catch (error) {
      if (generation !== this.generation) return
      this.sections = []
      this.error = error instanceof Error ? error.message : 'Could not load links.'
    } finally {
      if (generation === this.generation) this.loading = false
    }
  }

  async load({ serverId, ...scope }: LibraryLocation, query: string, collection?: LibraryCollection, offset = 0, action: LibraryAction = { kind: 'list' }) {
    const generation = ++this.generation
    this.error = ''
    this.loading = true
    try {
      const result = await serverConnections.apiFor(serverId).browserLibrary({ ...scope, query: query.slice(0,512), collection, action, offset })
      if (generation === this.generation) this.result = result
    } catch (error) {
      if (generation !== this.generation) return
      this.result = { items: [], more: false }
      this.error = error instanceof Error ? error.message : 'Could not load browser data.'
    } finally {
      if (generation === this.generation) this.loading = false
    }
  }
}

export async function restoreClosed({ serverId, ...scope }: LibraryLocation, open: (url: string) => Promise<void>) {
  const api = serverConnections.apiFor(serverId)
  const { items } = await api.browserLibrary({ ...scope, collection: 'closed', action: { kind: 'list' } })
  const url = items[0]?.url
  if (!url) return false
  await open(url)
  await api.browserLibrary({ ...scope, action: { kind: 'remove', collection: 'closed', url } })
  return true
}
