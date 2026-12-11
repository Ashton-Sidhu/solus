import type { PrDiffSlice } from '@solus/contracts/providers'

export interface PullRequestDiffPage {
  cursor: string | null
  patch: string
  truncated: boolean
  nextCursor: string | null
  omittedFileStats?: PrDiffSlice['omittedFileStats']
  withheldFilesReadable?: boolean
}

export function retainPullRequestDiffPage(
  pages: readonly PullRequestDiffPage[],
  cursor: string | null,
  slice: PrDiffSlice,
): readonly PullRequestDiffPage[] {
  const index = pages.findIndex((page) => page.cursor === cursor)
  const page: PullRequestDiffPage = { cursor, patch: slice.patch, truncated: slice.truncated, nextCursor: slice.nextCursor }
  if (slice.omittedFileStats) page.omittedFileStats = slice.omittedFileStats
  if (slice.withheldFilesReadable !== undefined) page.withheldFilesReadable = slice.withheldFilesReadable
  if (index === -1) return [...pages, page]
  const previous = pages[index]!
  if (previous.patch === page.patch && previous.truncated === page.truncated && previous.nextCursor === page.nextCursor) return pages
  return [...pages.slice(0, index), page]
}

export function pullRequestDiffPatch(pages: readonly PullRequestDiffPage[]): string {
  return pages
    .map((page) => page.patch)
    .filter((patch) => patch.length > 0)
    .map((patch) => (patch.endsWith('\n') ? patch : `${patch}\n`))
    .join('')
}

export function nextDiffCursor(pages: readonly PullRequestDiffPage[]): string | null {
  return pages.at(-1)?.nextCursor ?? null
}
