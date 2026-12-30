import { SearchQuery } from '@solus/contracts/search-query'
import { matchesSearch } from '../../../lib/search-match'

interface LinkPickerText {
  names: readonly string[]
  project?: string
}

export function searchLinkRows<T>(rows: readonly T[], query: string, textOf: (row: T) => LinkPickerText): T[] {
  const search = new SearchQuery(query)
  if (search.exactPhrase && !search.isEmpty) {
    return rows.filter((row) => {
      const { names, project = '' } = textOf(row)
      return [...names, project].some((field) => search.holdsEveryWord(field))
    })
  }
  // A quote that is still open must not hide every row while the user types the phrase.
  const words = query.replace(/["“”]/g, ' ')
  const byName: T[] = []
  // These rows follow the name matches, so Enter keeps linking the row that the name found.
  const byProject: T[] = []
  for (const row of rows) {
    const { names, project = '' } = textOf(row)
    const name = names.join(' ')
    if (matchesSearch(name, query)) byName.push(row)
    else if (matchesSearch(`${name} ${project}`, words)) byProject.push(row)
  }
  return [...byName, ...byProject]
}
