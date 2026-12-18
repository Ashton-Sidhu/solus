import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readdirSync, watch, type FSWatcher } from 'node:fs'
import { readFile, stat } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { promisify } from 'node:util'
import { z } from 'zod'
import { readBookmarkHtml } from '@solus/client-core/bookmark-html'
import { bookmarkImportSchema, pageBookmark, type Bookmark, type BookmarkImport, type BookmarkSources } from '@solus/contracts/browser-library'
import { getDb, withTx } from '../db'
import { chromeProfileNames, chromeRoots } from './chromium-cookies'
import { firefoxRoots } from './firefox-cookies'
import { homeCandidates } from './cookie-sources'
import { importBookmarks } from './browser-library'

type Source = { id: string; label: string; path: string; format: 'chrome' | 'firefox' | 'safari' }
const mirrorSchema = z.object({ id: z.string(), label: z.string(), updatedAt: z.number() })
const maxBytes = 16 * 1024 * 1024

function directories(root: string) {
  try {
    return readdirSync(root, { withFileTypes: true }).filter(entry => entry.isDirectory()).map(entry => entry.name)
  } catch { return [] }
}

function sources() {
  const found: Source[] = []
  function add(path: string, format: Source['format'], label: string) {
    if (existsSync(path)) found.push({ path, format, label, id: createHash('sha256').update(path).digest('hex') })
  }
  const edge = homeCandidates({ darwin: ['Library/Application Support/Microsoft Edge'], win32: ['Microsoft/Edge/User Data'], linux: ['.config/microsoft-edge'] })
  for (const root of [...chromeRoots(), ...edge]) {
    const names = chromeProfileNames(root)
    for (const profile of directories(root)) {
      if (profile === 'Guest Profile' || profile === 'System Profile') continue
      add(join(root,profile,'Bookmarks'), 'chrome', (edge.includes(root) ? 'Edge' : 'Chrome') + ' · ' + (names.get(profile) ?? profile))
    }
  }
  for (const root of firefoxRoots()) {
    for (const path of [root, join(root,'Profiles')]) {
      for (const profile of directories(path)) add(join(path,profile,'places.sqlite'), 'firefox', 'Firefox · ' + profile)
    }
  }
  for (const path of homeCandidates({ darwin: ['Library/Safari/Bookmarks.plist'], win32: [], linux: [] })) add(path, 'safari', 'Safari')
  return found
}

interface BookmarkNode {
  name?: string
  title?: string
  url?: string
  children?: BookmarkNode[]
  Title?: string
  URLString?: string
  URIDictionary?: { title?: string }
  Children?: BookmarkNode[]
}
const node: z.ZodType<BookmarkNode> = z.lazy(() => z.object({
  name: z.string().optional(), title: z.string().optional(), url: z.string().optional(), children: z.array(node).optional(),
  Title: z.string().optional(), URLString: z.string().optional(), URIDictionary: z.object({ title: z.string().optional() }).optional(), Children: z.array(node).optional(),
}))

export function bookmarkTree(json: string, safari: boolean): Bookmark[] {
  const result: Bookmark[] = []
  const roots = safari ? z.object({ Children: z.array(node) }).parse(JSON.parse(json)).Children
    : Object.values(z.object({ roots: z.record(z.string(), node) }).parse(JSON.parse(json)).roots)
  function visit(entry: BookmarkNode, path: string[]) {
    const name = entry.name || entry.title || entry.Title || entry.URIDictionary?.title || ''
    const url = entry.url || entry.URLString
    if (url) result.push({ ...pageBookmark(url, name), folder: path.join('/') })
    for (const child of entry.children ?? entry.Children ?? []) visit(child, name ? [...path,name] : path)
  }
  for (const root of roots) visit(root, [])
  return result
}

async function readSource(source: Source): Promise<Bookmark[]> {
  if (source.format === 'firefox') {
    const db = new DatabaseSync(source.path, { readOnly: true })
    try {
      const rows = db.prepare(`WITH RECURSIVE folders(id,path,depth) AS (
        SELECT id, '', 0 FROM moz_bookmarks WHERE parent = 0
        UNION ALL SELECT b.id, substr(trim(f.path || '/' || coalesce(b.title,''),'/'),1,256), f.depth+1
        FROM moz_bookmarks b JOIN folders f ON f.id = b.parent WHERE b.type = 2 AND f.depth < 32
      ) SELECT p.url AS url, coalesce(b.title, '') AS title, f.path AS folder FROM moz_bookmarks b
        JOIN moz_places p ON p.id = b.fk JOIN folders f ON f.id = b.parent WHERE b.type = 1 LIMIT 20001`).all()
      return z.array(z.object({ url:z.string(), title:z.string(), folder:z.string() })).parse(rows)
        .map(item => ({ ...pageBookmark(item.url, item.title), folder:item.folder }))
    } finally { db.close() }
  }
  if ((await stat(source.path)).size > maxBytes) throw new Error('The bookmark file exceeds 16 MB.')
  const safari = source.format === 'safari'
  const json = safari ? (await promisify(execFile)('/usr/bin/plutil', ['-convert','json','-o','-',source.path], { maxBuffer:maxBytes })).stdout : await readFile(source.path,'utf8')
  return bookmarkTree(json, safari)
}

interface Subscription {
  watcher?: FSWatcher
  timer?: ReturnType<typeof setTimeout>
  warning?: string
  revision: number
}

export class BookmarkMirrors {
  private subscriptions = new Map<string,Subscription>()
  constructor(private readonly changed: (owner: string) => void) {}

  private saved(owner: string) {
    const entry = z.object({ value:z.string() }).nullish().parse(getDb().prepare('SELECT value FROM kv WHERE key = ?').get('browser-mirror:' + owner))
    return entry ? mirrorSchema.parse(JSON.parse(entry.value)) : undefined
  }

  resume(owner: string) {
    if (this.subscriptions.has(owner)) return
    const saved = this.saved(owner)
    const state: Subscription = { revision: 0 }
    this.subscriptions.set(owner,state)
    if (!saved) return
    const source = sources().find(item => item.id === saved.id)
    if (source) this.follow(owner,source,state,true)
    else state.warning = 'The source browser profile is unavailable. The last copy is still here.'
  }

  private stop(owner: string) {
    const state = this.subscriptions.get(owner)
    if (!state) return
    clearTimeout(state.timer)
    state.watcher?.close()
    this.subscriptions.delete(owner)
  }

  private follow(owner: string, source: Source, state: Subscription, refresh: boolean) {
    const schedule = () => {
      clearTimeout(state.timer)
      const revision = ++state.revision
      state.timer = setTimeout(async () => {
        try {
          const items = await readSource(source)
          if (this.subscriptions.get(owner) !== state || state.revision !== revision) return
          this.replace(owner,source,items)
          state.warning = undefined
          this.changed(owner)
        } catch {
          state.warning = 'Cannot refresh bookmarks. The last copy is still here.'
        }
      }, 1200)
      state.timer.unref?.()
    }
    try {
      state.watcher = watch(dirname(source.path), { persistent:false }, (_, file) => {
        if (!file || file === basename(source.path) || file === 'places.sqlite-wal') schedule()
      })
      state.watcher.on('error', () => { state.warning = 'Watch stopped. Reconnect this browser profile.' })
    } catch { state.warning = 'Cannot watch this profile. Refresh manually.' }
    if (refresh) schedule()
  }

  private replace(owner: string, source: Source, items: Bookmark[]) {
    if (items.length > 20000) throw new Error('Import up to 20,000 bookmarks at once.')
    return withTx(() => {
      const count = importBookmarks(owner, items, true)
      getDb().prepare('INSERT OR REPLACE INTO kv (key,value) VALUES (?,?)').run('browser-mirror:' + owner,
        JSON.stringify({ id: source.id, label: source.label, updatedAt: Date.now() }))
      return count
    })
  }

  async request(owner: string, input: BookmarkImport): Promise<BookmarkSources> {
    const action = bookmarkImportSchema.parse(input)
    const available = sources()
    let imported: number | undefined
    if (action.kind === 'disconnect') {
      this.stop(owner)
      withTx(() => {
        importBookmarks(owner,[],true)
        getDb().prepare('DELETE FROM kv WHERE key = ?').run('browser-mirror:' + owner)
      })
    } else if (action.kind === 'html') {
      const items = readBookmarkHtml(action.html)
      imported = withTx(() => importBookmarks(owner,items,false))
    } else if (action.kind === 'import') {
      const source = available.find(item => item.id === action.sourceId)
      if (!source) throw new Error('The selected browser profile is unavailable.')
      const state = this.subscriptions.get(owner)
      const items = await readSource(source)
      if (items.length > 20000) throw new Error('Import up to 20,000 bookmarks at once.')
      if (action.mirror) {
        if (state !== this.subscriptions.get(owner)) throw new Error('The source changed. Try again.')
        imported = this.replace(owner,source,items)
        this.stop(owner)
        const next: Subscription = { revision:0 }
        this.subscriptions.set(owner,next)
        this.follow(owner,source,next,false)
      } else imported = withTx(() => importBookmarks(owner,items,false))
    }
    if (action.kind !== 'list') this.changed(owner)
    return { sources: available.map(({id,label}) => ({ id,label })), mirror:this.saved(owner), imported, warning:this.subscriptions.get(owner)?.warning }
  }
}
