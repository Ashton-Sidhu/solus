import type { ChangedFileStat } from '@solus/contracts/git-types'
import { hostPathKey, hostPathSegments } from '@solus/contracts/host-path'

export type ChangeKind = 'code' | 'tests' | 'mocks' | 'generated' | 'docs'

export interface ChangeBreakdownPart {
  kind: ChangeKind
  label: string
  additions: number
  deletions: number
}

const KINDS = [
  { kind: 'code', label: 'Code' },
  { kind: 'tests', label: 'Tests' },
  { kind: 'mocks', label: 'Mocks' },
  { kind: 'generated', label: 'Generated' },
  { kind: 'docs', label: 'Docs' },
] as const satisfies readonly { kind: ChangeKind; label: string }[]

const GENERATED_FILES = new Set([
  'bun.lock', 'bun.lockb', 'cargo.lock', 'composer.lock', 'deno.lock', 'flake.lock', 'gemfile.lock',
  'go.sum', 'gradle.lockfile', 'mix.lock', 'npm-shrinkwrap.json', 'package-lock.json',
  'packages.lock.json', 'pipfile.lock', 'pnpm-lock.yaml', 'podfile.lock', 'poetry.lock',
  'pubspec.lock', 'uv.lock', 'yarn.lock',
])
const GENERATED_NAME =
  /(\.generated\.|\.gen\.|\.g\.dart$|\.pb\.go$|_pb2(_grpc)?\.py$|\.pb\.(cc|h)$|\.min\.(js|css)$|\.(js|css)\.map$)/
const GENERATED_DIRS = new Set(['__generated__', '_generated', 'generated'])
const DRIZZLE_MIGRATION_PATH = /(?:^|\/)drizzle\/(?:[^/]+\/)?(?:\d{4,}_[^/]+\.sql|meta\/(?:\d{4,}_snapshot|_journal)\.json)$/i

const MOCK_NAME = /(\.snap$|\.(mocks?|fixtures?|stubs?|fakes?)\.[^.]+$|^(mocks?|fixtures?|stubs?|fakes?)([-_.A-Z]|$))/
const MOCK_DIRS = new Set(['__fixtures__', '__mocks__', '__snapshots__', 'fakes', 'fixture', 'fixtures', 'mock', 'mocks', 'stubs', 'testdata'])

const TEST_NAME = /(\.(test|spec|e2e|eval)\.[^.]+$|_(test|spec)\.[^.]+$|^test_.+\.py$|^conftest\.py$|^(vitest|jest)\.setup\.[^.]+$)/i
const CLASS_TEST_NAME = /(Tests?|Spec)\.(java|kt|kts|scala|groovy|cs|php|swift|m)$/
const TEST_DIRS = new Set(['__tests__', '__test__', 'cypress', 'e2e', 'evals', 'spec', 'specs', 'test', 'tests'])

const DOCS_NAME = /\.(md|mdx|markdown|rst|adoc|txt)$/i
const NOT_DOCS_NAME = /^(requirements.*|constraints.*|CMakeLists|robots|llms)\.txt$/i

export function changedFileKind(path: string): ChangeKind {
  const segments = hostPathSegments(path)
  const name = segments.pop() ?? ''
  const dirs = segments.map((segment) => segment.toLowerCase())
  const inDir = (set: ReadonlySet<string>) => dirs.some((dir) => set.has(dir))
  if (GENERATED_FILES.has(name.toLowerCase()) || GENERATED_NAME.test(name) || inDir(GENERATED_DIRS) || DRIZZLE_MIGRATION_PATH.test(hostPathKey(path))) return 'generated'
  if (MOCK_NAME.test(name) || inDir(MOCK_DIRS)) return 'mocks'
  if (TEST_NAME.test(name) || CLASS_TEST_NAME.test(name) || inDir(TEST_DIRS)) return 'tests'
  if (DOCS_NAME.test(name) && !NOT_DOCS_NAME.test(name)) return 'docs'
  return 'code'
}

export interface ChangeTotals {
  additions: number
  deletions: number
}

export function changeBreakdown(files: readonly Pick<ChangedFileStat, 'path' | 'additions' | 'deletions'>[], total?: ChangeTotals): ChangeBreakdownPart[] {
  const fileKinds = files.map((file) => changedFileKind(file.path))
  const parts: ChangeBreakdownPart[] = []
  for (const { kind, label } of KINDS) {
    const part = { kind, label, additions: 0, deletions: 0 }
    files.forEach((file, index) => {
      if (fileKinds[index] !== kind) return
      part.additions += file.additions
      part.deletions += file.deletions
    })
    parts.push(part)
  }
  if (total) {
    const additions = parts.reduce((sum, part) => sum + part.additions, 0)
    const deletions = parts.reduce((sum, part) => sum + part.deletions, 0)
    if (additions !== total.additions || deletions !== total.deletions) return []
  }
  const touched = parts.filter((part) => part.additions + part.deletions > 0)
  return touched.length > 1 ? touched : []
}

export function changeBreakdownText(parts: readonly ChangeBreakdownPart[]): string {
  return parts.map((part) => `${part.label} +${part.additions.toLocaleString()} −${part.deletions.toLocaleString()}`).join(' · ')
}

export function filterChangedFiles<T>(files: T[], kinds: readonly ChangeKind[] | null, pathOf: (file: T) => string): T[] {
  return kinds === null ? files : files.filter((file) => kinds.includes(changedFileKind(pathOf(file))))
}

export function parseChangeKinds(value: string | null): ChangeKind[] | null {
  if (KINDS.some(({ kind }) => kind === value)) return KINDS.filter(({ kind }) => kind === value).map(({ kind }) => kind)
  try {
    const parsed: unknown = JSON.parse(value ?? 'null')
    if (!Array.isArray(parsed) || !parsed.every((value) => KINDS.some(({ kind }) => kind === value))) return null
    return KINDS.filter(({ kind }) => parsed.includes(kind)).map(({ kind }) => kind)
  } catch {
    return null
  }
}

export function toggleChangeKind(selected: readonly ChangeKind[] | null, kind: ChangeKind): ChangeKind[] | null {
  const next = KINDS.filter((option) => option.kind === kind ? !isChangeKindSelected(selected, kind) : isChangeKindSelected(selected, option.kind)).map((option) => option.kind)
  return next.length === KINDS.length ? null : next
}

export function isChangeKindSelected(selected: readonly ChangeKind[] | null, kind: ChangeKind): boolean {
  return selected === null || selected.includes(kind)
}

export function changeFilterOptions(files: readonly Pick<ChangedFileStat, 'path' | 'additions' | 'deletions'>[]): ChangeBreakdownPart[] {
  const parts = KINDS.map(({ kind, label }) => ({ kind, label, additions: 0, deletions: 0 }))
  for (const file of files) {
    const part = parts.find((part) => part.kind === changedFileKind(file.path))!
    part.additions += file.additions
    part.deletions += file.deletions
  }
  return parts
}
