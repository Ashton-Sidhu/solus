import { parsePatch, unquoteGitName } from '../../git/interdiff'
import type { AgentPullRequestFile } from '../types'

const REGULAR_FILE = '100644'
const BINARY_CONTENT = /^(?:Binary files .+ differ|GIT binary patch)$/

export interface GithubDiffFile {
  filename: string
  previous_filename?: string
  status: string
  patch?: string
  changes?: number
  additions?: number
  deletions?: number
}

function headerValues(header: string[]) {
  const after = (...prefixes: string[]) => {
    for (const prefix of prefixes) {
      const line = header.find((candidate) => candidate.startsWith(prefix))
      if (line) return line.slice(prefix.length)
    }
    return undefined
  }
  return {
    added: after('new file mode '),
    deleted: after('deleted file mode '),
    renamedFrom: after('rename from '),
    copiedFrom: after('copy from '),
    path: after('rename to ', 'copy to '),
    oldMode: after('old mode '),
    newMode: after('new mode '),
    keptMode: /^index \S+ (\d{6})$/.exec(header.find((line) => line.startsWith('index ')) ?? '')?.[1],
  }
}

function patchFile({ filePath, header, hunks }: ReturnType<typeof parsePatch>[number]): AgentPullRequestFile {
  const { added, deleted, renamedFrom, copiedFrom, path, oldMode, newMode, keptMode } = headerValues(header)
  const from = renamedFrom ?? copiedFrom
  const mode = added ?? deleted ?? newMode ?? keptMode
  let additions = 0
  let deletions = 0
  for (const { body } of hunks) {
    for (const line of body) {
      if (line.startsWith('+')) additions++
      else if (line.startsWith('-')) deletions++
    }
  }
  return {
    path: path === undefined ? filePath : unquoteGitName(path),
    change: added ? 'added' : deleted ? 'deleted' : renamedFrom ? 'renamed' : copiedFrom ? 'copied' : 'modified',
    from: from === undefined ? undefined : unquoteGitName(from),
    ...(header.some((line) => BINARY_CONTENT.test(line)) ? { lines: 'binary' } : { additions, deletions }),
    oldMode,
    mode: oldMode || mode !== REGULAR_FILE ? mode : undefined,
  }
}

export function patchFiles(patch: string): AgentPullRequestFile[] {
  return parsePatch(patch).map(patchFile)
}

const LISTED_CHANGES = new Map<string, AgentPullRequestFile['change']>([
  ['added', 'added'], ['removed', 'deleted'], ['renamed', 'renamed'], ['copied', 'copied'],
])

// GitHub lists a binary file, an empty file and a withheld patch the same way: no patch and no counts.
export function listedFiles(files: GithubDiffFile[]): AgentPullRequestFile[] {
  return files.map(({ filename, previous_filename, status, patch, additions = 0, deletions = 0 }) => ({
    path: filename,
    change: LISTED_CHANGES.get(status) ?? 'modified',
    from: previous_filename,
    ...(patch || additions + deletions > 0 ? { additions, deletions } : { lines: 'unknown' as const }),
  }))
}
