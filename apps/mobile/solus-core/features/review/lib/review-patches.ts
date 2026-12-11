import type { DiffRequest, TurnSnapshot } from '@solus/contracts/git-types'
import { hostPathFrom, hostPathKey, isAbsoluteHostPath } from '@solus/contracts/host-path'
import type { SessionFolder } from '@solus/contracts/projects'
import type { SessionChangeSummary } from '@solus/contracts/session-digest'
import { quoteGitPatchPath, unquoteGitPatchPath } from '../../../lib/source-control/git-patch-path'

export const REVIEW_ROOT_REPOSITORY = '.'

export interface ReviewRepository {
  readonly key: string
  readonly name: string
  readonly relativePath: string
  readonly repositoryPath: string | undefined
}

export function reviewRepositories(input: {
  readonly workingDirectory: string
  readonly rootName: string
  readonly folders: readonly SessionFolder[]
  readonly summary: Pick<SessionChangeSummary, 'repositories'> | null
}): ReviewRepository[] {
  const byRepository = new Map<string, SessionFolder>()
  for (const folder of input.folders) {
    if (folder.state !== 'git') continue
    const key = hostPathKey(folder.repositoryPath)
    if (!byRepository.has(key)) byRepository.set(key, folder)
  }
  if (byRepository.size === 0) return []
  const changed = input.summary?.repositories ?? []
  const changedNames = new Map(changed.map((repository) => [hostPathKey(repository.repositoryPath), repository.name]))
  const ordered = [
    ...changed.flatMap((repository) => {
      const folder = byRepository.get(hostPathKey(repository.repositoryPath))
      return folder ? [folder] : []
    }),
    ...Array.from(byRepository.values()).filter((folder) => !changedNames.has(hostPathKey(folder.repositoryPath))),
  ]
  return [
    { key: REVIEW_ROOT_REPOSITORY, name: input.rootName, relativePath: '', repositoryPath: undefined },
    ...ordered.flatMap((folder): ReviewRepository[] => {
      const relativePath = hostPathFrom(input.workingDirectory, folder.path)
      if (!relativePath || isAbsoluteHostPath(relativePath)) return []
      return [{
        key: folder.repositoryPath,
        name: changedNames.get(hostPathKey(folder.repositoryPath)) ?? folder.name,
        relativePath,
        repositoryPath: folder.path,
      }]
    }),
  ]
}

export interface ReviewTurn {
  readonly id: string
  readonly timestamp: number
  readonly userMessagePreview: string
  readonly indexes: Readonly<{ [repositoryKey: string]: number }>
}

export function joinTurnsByTrace(
  repositories: readonly {
    readonly key: string
    readonly snapshots: readonly Pick<TurnSnapshot, 'index' | 'timestamp' | 'userMessagePreview' | 'traceId'>[]
  }[],
): ReviewTurn[] {
  const turns = new Map<string, { id: string; timestamp: number; userMessagePreview: string; indexes: { [key: string]: number } }>()
  for (const repository of repositories) {
    for (const snapshot of repository.snapshots) {
      const id = snapshot.traceId ?? `${repository.key}\u0000${snapshot.index}`
      const turn = turns.get(id)
      if (!turn) {
        turns.set(id, { id, timestamp: snapshot.timestamp, userMessagePreview: snapshot.userMessagePreview, indexes: { [repository.key]: snapshot.index } })
        continue
      }
      turn.indexes[repository.key] = snapshot.index
      turn.timestamp = Math.max(turn.timestamp, snapshot.timestamp)
      turn.userMessagePreview ||= snapshot.userMessagePreview
    }
  }
  return Array.from(turns.values()).sort((a, b) => b.timestamp - a.timestamp)
}

export type ReviewSectionScope =
  | { readonly kind: 'branch' | 'working-tree' | 'session' }
  | { readonly kind: 'turn'; readonly indexes: ReviewTurn['indexes'] }

export interface ReviewDiffRead {
  readonly key: string
  readonly name: string
  readonly relativePath: string
  readonly request: DiffRequest
}

export function reviewDiffReads(repositories: readonly ReviewRepository[], scope: ReviewSectionScope): ReviewDiffRead[] {
  const targets: readonly ReviewRepository[] = repositories.length > 0
    ? repositories
    : [{ key: REVIEW_ROOT_REPOSITORY, name: '', relativePath: '', repositoryPath: undefined }]
  return targets.flatMap((repository): ReviewDiffRead[] => {
    let request: DiffRequest
    if (scope.kind === 'turn') {
      const index = scope.indexes[repository.key]
      if (index === undefined) return []
      request = { scope: { kind: 'turn', index } }
    } else {
      request = { scope: { kind: scope.kind } }
    }
    if (repository.repositoryPath !== undefined) request.repositoryPath = repository.repositoryPath
    return [{ key: repository.key, name: repository.name, relativePath: repository.relativePath, request }]
  })
}

export interface ReviewRepositoryGroup {
  readonly key: string
  readonly name: string
  readonly relativePath: string
}

export interface ReviewSectionPatch {
  readonly diff: string | null
  readonly groups: readonly ReviewRepositoryGroup[] | undefined
}

const TRUNCATION_MARKER = /(?:\r?\n){1,2}\[truncated\]\s*$/
const QUOTED_PATH = String.raw`"(?:[^"\\]|\\.)*"`
const GIT_HEADER_PATHS = new RegExp(`^(${QUOTED_PATH}|a/.*?) (${QUOTED_PATH}|b/.*)$`)
const BINARY_FILES = new RegExp(`^Binary files (${QUOTED_PATH}|.+?) and (${QUOTED_PATH}|.+) differ$`)
const HEADER_PATH_LINES = [
  ['--- ', 'a/'],
  ['+++ ', 'b/'],
  ['rename from ', ''],
  ['rename to ', ''],
  ['copy from ', ''],
  ['copy to ', ''],
] as const

function pathInFolder(token: string, folder: string, side: 'a/' | 'b/' | ''): string {
  const quoted = token.length >= 2 && token.startsWith('"') && token.endsWith('"')
  const path = quoted ? unquoteGitPatchPath(token) : token
  if (path === '/dev/null' || !path.startsWith(side)) return token
  return quoteGitPatchPath(`${side}${folder}/${path.slice(side.length)}`)
}

function gitHeaderPaths(paths: string): readonly [string, string] | null {
  const middle = (paths.length - 1) / 2
  if (Number.isInteger(middle) && paths.startsWith('a/') && paths.startsWith(' b/', middle) && paths.slice(2, middle) === paths.slice(middle + 3)) {
    return [paths.slice(0, middle), paths.slice(middle + 1)]
  }
  const match = GIT_HEADER_PATHS.exec(paths)
  return match ? [match[1]!, match[2]!] : null
}

function patchInFolder(patch: string, folder: string): string {
  let inHeader = false
  return patch
    .split('\n')
    .map((line) => {
      if (line.startsWith('diff --git ')) {
        inHeader = true
        const paths = gitHeaderPaths(line.slice('diff --git '.length))
        return paths === null ? line : `diff --git ${pathInFolder(paths[0], folder, 'a/')} ${pathInFolder(paths[1], folder, 'b/')}`
      }
      if (!inHeader) return line
      if (line.startsWith('@@') || line === 'GIT binary patch') {
        inHeader = false
        return line
      }
      for (const [lead, side] of HEADER_PATH_LINES) {
        if (!line.startsWith(lead)) continue
        const tab = line.endsWith('\t') ? '\t' : ''
        const token = line.slice(lead.length, line.length - tab.length)
        return `${lead}${pathInFolder(token, folder, side)}${tab}`
      }
      const binary = BINARY_FILES.exec(line)
      return binary ? `Binary files ${pathInFolder(binary[1]!, folder, 'a/')} and ${pathInFolder(binary[2]!, folder, 'b/')} differ` : line
    })
    .join('\n')
}

export function combinedReviewPatch(
  answers: readonly (Pick<ReviewDiffRead, 'key' | 'name' | 'relativePath'> & { readonly patch: string | null })[],
): ReviewSectionPatch {
  const changed = answers.filter((answer) => (answer.patch ?? '').trim() !== '')
  const groups = changed.length > 1 ? changed.map(({ key, name, relativePath }) => ({ key, name, relativePath })) : undefined
  const root = changed.find((answer) => answer.relativePath === '')
  const nested = changed.filter((answer) => answer.relativePath !== '')
  if (nested.length === 0) return { diff: root?.patch ?? '', groups }
  let truncated = false
  const patches = (root ? [root, ...nested] : nested).map((answer) => {
    const patch = answer.patch!
    const marker = TRUNCATION_MARKER.exec(patch)
    truncated ||= marker !== null
    const text = marker === null ? patch : patch.slice(0, marker.index)
    const placed = answer.relativePath === '' || answer.relativePath === '.' ? text : patchInFolder(text, answer.relativePath)
    return placed.endsWith('\n') ? placed : `${placed}\n`
  })
  return { diff: `${patches.join('')}${truncated ? '\n[truncated]' : ''}`, groups }
}
