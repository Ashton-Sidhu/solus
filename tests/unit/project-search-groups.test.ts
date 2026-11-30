import { describe, expect, test } from 'bun:test'
import { distinctFileCount, groupMatches } from '@solus/workspace-ui/components/search/lib/project-search'

describe('find in files groups', () => {
  test('the same path in two folders is two files, and a file of another folder shows that folder', () => {
    // WHY: two members of a codebase often hold the same path (`src/index.ts`).
    // One group for both would hide one file and open the other in its place.
    const matches = [
      { path: 'src/index.ts', lineNumber: 1, lineContent: 'a', matchRanges: [] },
      { path: 'src/index.ts', root: '/code/api', lineNumber: 4, lineContent: 'a', matchRanges: [] },
    ]
    const groups = groupMatches(matches)
    expect(groups.map(({ name, directory, path }) => ({ name, directory, path }))).toEqual([
      { name: 'index.ts', directory: 'src', path: 'src/index.ts' },
      { name: 'index.ts', directory: 'api/src', path: 'src/index.ts' },
    ])
    expect(new Set(groups.map((group) => group.key)).size).toBe(2)
    expect(distinctFileCount(matches)).toBe(2)
  })
})
