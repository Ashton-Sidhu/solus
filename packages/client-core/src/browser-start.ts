import type { LibraryItem, LibraryRequest, LibraryResult, LibraryScope } from '@solus/contracts/browser-library'

export interface BrowserStartSection {
  title: 'Favorites' | 'Project bookmarks' | 'Recently visited'
  items: LibraryItem[]
}

export async function browserStartSections(
  scope: LibraryScope,
  read: (request: LibraryRequest) => Promise<LibraryResult>,
): Promise<BrowserStartSection[]> {
  const [favorites, project, history] = await Promise.all([
    read({ ...scope, action: { kind: 'list' } }),
    scope.projectId ? read({ ...scope, collection: 'project', action: { kind: 'list' } }) : null,
    read({ ...scope, collection: 'history', action: { kind: 'list' } }),
  ])
  const seen = new Set<string>()
  const sections: BrowserStartSection[] = []
  function add(title: BrowserStartSection['title'], rows: LibraryItem[]) {
    const items: LibraryItem[] = []
    for (const row of rows) {
      if (seen.has(row.url)) continue
      seen.add(row.url)
      items.push(row)
      if (items.length === 6) break
    }
    if (items.length) sections.push({ title, items })
  }
  add('Favorites', favorites.items.filter(item => item.favorite))
  if (project) add('Project bookmarks', project.items)
  add('Recently visited', history.items)
  return sections
}

const siteLogos = [
  ['apple.com', 'apple'],
  ['github.com', 'github'],
  ['google.com', 'google'],
  ['gitlab.com', 'gitlab'],
  ['npmjs.com', 'npm'],
  ['stackoverflow.com', 'stackoverflow'],
  ['figma.com', 'figma'],
  ['vercel.com', 'vercel'],
  ['openai.com', 'openai'],
  ['chatgpt.com', 'openai'],
  ['slack.com', 'slack'],
  ['youtube.com', 'youtube'],
] as const

export type BrowserSiteLogo = (typeof siteLogos)[number][1]

export function browserStartCard(item: Pick<LibraryItem, 'title' | 'url'>) {
  let url: URL
  try {
    url = new URL(item.url)
  } catch {
    return { title: item.title || item.url, detail: '', logo: undefined, initial: '?' }
  }
  const hostname = url.hostname.toLowerCase().replace(/\.$/, '')
  const logo = siteLogos.find(([domain]) => hostname === domain || hostname.endsWith(`.${domain}`))?.[1]
  const initial = hostname.replace(/^www\./, '').charAt(0).toUpperCase()
  const title = item.title && item.title !== item.url ? item.title : url.host
  const path = url.pathname === '/' ? '' : url.pathname
  return { title, detail: title === url.host ? path : url.host, logo, initial }
}
