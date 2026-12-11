import { isFilesystemBrowseQuery, getBrowseDirectoryPath, hasTrailingPathSeparator, getBrowseLeafPathSegment, getBrowseParentPath, canNavigateUp } from './projects'

export function getFilesystemBrowsePath(query: string, platform = '', enabled = true) {
  const isBrowsing = enabled && isFilesystemBrowseQuery(query, platform)
  const browseQuery = /^[a-zA-Z]:$/.test(query) ? `${query}\\` : query
  const directoryPath = isBrowsing ? getBrowseDirectoryPath(browseQuery) : ''
  const filterQuery =
    isBrowsing && !hasTrailingPathSeparator(browseQuery)
      ? getBrowseLeafPathSegment(browseQuery)
      : ''
  const parentPath = isBrowsing ? getBrowseParentPath(directoryPath) : null

  return {
    isBrowsing,
    directoryPath,
    filterQuery,
    parentPath,
    canBrowseUp: isBrowsing && canNavigateUp(directoryPath),
  }
}
