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
