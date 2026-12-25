import { setTimeout as delay } from 'node:timers/promises'
import { z } from 'zod'
import { browserLibrarySchema, browserWebUrl, pageBookmark, type Bookmark, type LibraryCollection, type LibraryRequest, type LibraryResult, type LibraryScope } from '@solus/contracts/browser-library'
import { BROWSER_DEFAULT_PROFILE_ID, type BrowserPage } from '@solus/contracts/browser-types'
import { getDb } from '../db'
import { createLogger } from '../logger'

const log = createLogger('browser', 'browser-library.ts')
const row = z.object({
  collection: z.enum(['project', 'personal', 'imported', 'history', 'closed']),
  title: z.string(), url: z.string(), folder: z.string(), description: z.string(),
  favorite: z.number(), visits: z.number(), updated_at: z.number(),
})
const size = 40
const faviconRow = z.object({ favicon: z.string() }).nullish()

function scopeOf(collection: LibraryCollection, scope: LibraryScope): string {
  if (collection === 'project') {
    if (!scope.projectId) throw new Error('Select a project to use its bookmarks.')
    return scope.projectId
  }
  if (collection === 'personal' || collection === 'imported') return ''
  return JSON.stringify([scope.projectRoot ?? '', scope.profileId ?? BROWSER_DEFAULT_PROFILE_ID])
}

const identity = 'created_by = ? AND collection = ? AND scope = ?'
const write = `INSERT INTO browser_library
  (created_by, collection, scope, url, title, folder, description, favorite, visits, updated_at)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`

export async function recordVisit(page: BrowserPage, collection: 'history' | 'closed', readFavicon?: () => Promise<string | undefined>) {
  if (page.temporaryId || !page.ownerKey || page.openerPageId || page.target.kind !== 'url' || page.loadState !== 'ready') return
  const address = browserWebUrl(page.url)
  if (!address) return
  const url = new URL(address)
  if (/\b(callback|oauth|authorize|reset-password)\b/i.test(url.pathname)) return
  if ([...url.searchParams.keys()].some(key => /token|password|secret|signature|^code$|^state$|^key$/i.test(key))) return
  url.hash = ''
  const scope = scopeOf(collection, { projectRoot: page.target.projectRoot, profileId: page.profileId })
  const key = [page.ownerKey, collection, scope]
  try {
    const db = getDb()
    const now = Date.now()
    db.prepare(write + ` ON CONFLICT DO UPDATE SET title=excluded.title, visits=visits+1, updated_at=excluded.updated_at`)
      .run(...key, url.href, pageBookmark(url.href, page.title).title, '', '', 0, now)
    db.prepare(`DELETE FROM browser_library WHERE rowid IN (SELECT rowid FROM browser_library WHERE ${identity} ORDER BY updated_at DESC LIMIT -1 OFFSET ?)`)
      .run(...key, collection === 'closed' ? 25 : 5000)
    const favicon = readFavicon && await Promise.race([
      readFavicon().catch(() => undefined),
      delay(1500, undefined, { ref: false }),
    ])
    if (favicon) {
      db.prepare(`UPDATE browser_library SET favicon = ? WHERE ${identity} AND url = ? AND updated_at = ?`)
        .run(favicon, ...key, url.href, now)
    }
    return page.ownerKey
  } catch {
    log.warn('browser_visit_unavailable')
  }
}

export function browserLibrary(owner: string, input: LibraryRequest): LibraryResult {
  const request = browserLibrarySchema.parse(input)
  const { action, collection } = request
  const db = getDb()
  if (action.kind === 'save') {
    const url = new URL(action.url).href
    if (action.previous) {
      const updated = db.prepare(`UPDATE OR IGNORE browser_library SET collection = ?, scope = ?, url = ?, title = ?, folder = ?, description = ?, favorite = ?, updated_at = ?
        WHERE ${identity} AND url = ?`).run(action.collection, scopeOf(action.collection, request), url, action.title || url.slice(0,512),
          action.folder, action.description, Number(action.favorite), Date.now(), owner, action.previous.collection,
          scopeOf(action.previous.collection, request), new URL(action.previous.url).href)
      if (!updated.changes) throw new Error('The bookmark changed or this address is already saved. Check the collection and try again.')
    } else db.prepare(write + ` ON CONFLICT DO UPDATE SET title=excluded.title, folder=excluded.folder, description=excluded.description,
      favorite=excluded.favorite, updated_at=excluded.updated_at`)
      .run(owner, action.collection, scopeOf(action.collection, request), url, action.title || url.slice(0,512), action.folder, action.description, Number(action.favorite), Date.now())
  } else if (action.kind === 'remove') {
    if (action.collection === 'imported') throw new Error('Manage this bookmark in the source browser.')
    db.prepare(`DELETE FROM browser_library WHERE ${identity} AND url = ?`)
      .run(owner, action.collection, scopeOf(action.collection, request), new URL(action.url).href)
  } else if (action.kind === 'clearHistory') {
    db.prepare("DELETE FROM browser_library WHERE created_by = ? AND collection IN ('history','closed') AND scope = ?")
      .run(owner, scopeOf('history', request))
  }
  const groups: LibraryCollection[] = collection ? [collection] : ['personal', 'imported', 'history']
  if (!collection && request.projectId) groups.push('project')
  const clauses = groups.map(() => '(collection = ? AND scope = ?)').join(' OR ')
  const term = (request.query ?? '').trim().toLowerCase()
  const start = action.kind === 'list' && action.startPage
  // Each earlier section can hide six duplicate URLs from this section.
  const limit = start ? 18 : size
  const rows = db.prepare(`SELECT collection, url, title, folder, description, favorite, visits, updated_at FROM browser_library
    WHERE created_by = ? AND (${clauses}) AND (? = '' OR instr(lower(title || ' ' || url || ' ' || folder || ' ' || description), ?) > 0)
    ORDER BY favorite DESC, collection='project' DESC, collection='history' ASC,
      instr(lower(title), ?) = 1 DESC, updated_at DESC, url LIMIT ? OFFSET ?`)
    .all(owner, ...groups.flatMap(group => [group, scopeOf(group, request)]), term, term, term, limit + 1, request.offset ?? 0)
  const items = row.array().parse(rows.slice(0, limit)).map(({ updated_at, favorite, ...item }) => ({
    ...item, favorite: !!favorite, updatedAt: updated_at,
  }))
  const result: LibraryResult = { more: rows.length > limit, items }
  if (start) result.favicons = startFavicons(owner, request, items)
  return result
}

function startFavicons(owner: string, request: LibraryRequest, items: LibraryResult['items']) {
  const icons: Record<string, string> = {}
  const scope = scopeOf('history', request)
  const origins = new Set(items.filter(item => request.collection || item.favorite).map(item => new URL(item.url).origin))
  const lookup = getDb().prepare(`SELECT favicon FROM browser_library WHERE ${identity}
    AND url >= ? AND url < ? AND favicon IS NOT NULL ORDER BY updated_at DESC LIMIT 1`)
  for (const origin of origins) {
    // Match the exact origin including port using the library's URL index.
    const icon = faviconRow.parse(lookup.get(owner, 'history', scope, origin + '/', origin + '/\uffff'))
    if (icon) icons[origin] = icon.favicon
  }
  return icons
}

export function importBookmarks(owner: string, bookmarks: readonly Bookmark[], mirror: boolean) {
  const db = getDb()
  const collection = mirror ? 'imported' : 'personal'
  if (mirror) db.prepare("DELETE FROM browser_library WHERE created_by = ? AND collection = 'imported'").run(owner)
  const insert = db.prepare(write + ' ON CONFLICT DO NOTHING')
  const now = Date.now()
  let count = 0
  for (const item of bookmarks) {
    const url = browserWebUrl(item.url)
    if (!url) continue
    const result = insert.run(owner, collection, '', url, item.title.slice(0,512), item.folder.slice(0,256), '', 0, now)
    count += Number(result.changes)
  }
  return count
}
