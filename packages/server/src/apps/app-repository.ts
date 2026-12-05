import { createHash, randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { AppRevisionStats } from '@solus/contracts/apps'
import { dataDir } from '../platform/paths'
import { GitRepository, type GitRepositoryOptions } from '../sync/git-storage/git-repository'


export interface AppFile {
  path: string
  bytes: Buffer
}

export interface AppRevision {
  commit: string
  message: string
  savedAt: number
  stats: AppRevisionStats
}

export interface AppSavedRevision {
  commit: string
  parent: string | null
  removed: string[]
}

export class AppRevisionConflict extends Error {
  constructor(readonly newest: string | null) {
    super('The app has a newer revision.')
    this.name = 'AppRevisionConflict'
  }
}

const EMPTY_TREE = '4b825dc642cb6eb9a060e54bf8d69288fbee4904'
const MAX_FILE_BYTES = 32 * 1024 * 1024
const MAX_PATCH_BYTES = 512 * 1024
const COMMIT = /^[a-f0-9]{40}$/

const APP_REPOSITORY: GitRepositoryOptions = {
  timeoutMs: 60_000,
  outputLimitBytes: MAX_FILE_BYTES,
  subject: 'app repository',
  author: 'apps@solus.invalid',
  fileNames: 'any',
  env: { GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'core.autocrlf', GIT_CONFIG_VALUE_0: 'false' },
}

export function revisionStats(shortstat: string): AppRevisionStats {
  const count = (pattern: RegExp) => Number(pattern.exec(shortstat)?.[1] ?? 0)
  return { files: count(/(\d+) files? changed/), additions: count(/(\d+) insertions?\(\+\)/), deletions: count(/(\d+) deletions?\(-\)/) }
}

function assertCommit(commit: string): void {
  if (!COMMIT.test(commit)) throw new Error('Invalid app commit reference.')
}

function assertFilePath(path: string): void {
  if (!path || path.startsWith('/') || path.includes('\0') || path.split('/').some((segment) => segment === '' || segment === '.' || segment === '..' || segment === '.git')) {
    throw new Error(`An app file has a path a repository cannot hold: ${path}`)
  }
}

export class AppRepositories {
  constructor(private readonly root: () => string = () => join(dataDir(), 'apps', 'repositories')) {}

  nameFor(organizationId: string, appId: string): string {
    return `app-${createHash('sha256').update(JSON.stringify([organizationId, appId])).digest('hex').slice(0, 48)}`
  }

  path(repository: string): string {
    if (!/^app-[a-f0-9]{48}$/.test(repository)) throw new Error('Invalid app repository name.')
    return join(this.root(), `${repository}.git`)
  }

  private named(repository: string): GitRepository {
    return new GitRepository(this.path(repository), APP_REPOSITORY)
  }

  private async commit(repository: GitRepository, files: readonly AppFile[], parent: string | null, message: string, at: number): Promise<string> {
    for (const file of files) assertFilePath(file.path)
    return repository.writeCommit({
      parent, message, keepParentFiles: false, date: new Date(at).toISOString(),
      entries: files.map((file) => ({ path: file.path, content: file.bytes })),
    })
  }

  async saveRevision(repository: string, revision: { source: readonly AppFile[]; message: string; at: number; expected: string | null }): Promise<AppSavedRevision> {
    const local = this.named(repository)
    await local.init()
    const parent = await local.head()
    if (parent !== revision.expected) throw new AppRevisionConflict(parent)
    const commit = await this.commit(local, revision.source, parent, revision.message, revision.at)
    await local.setHead(commit, parent).catch(() => {
      throw new AppRevisionConflict(null)
    })
    const removed = parent
      ? (await local.git(['diff', '--no-renames', '--diff-filter=D', '--name-only', '-z', parent, commit])).split('\0').filter(Boolean)
      : []
    return { commit, parent, removed }
  }

  async commitBuild(repository: string, build: { number: number; revision: string; files: readonly AppFile[]; at: number }): Promise<string> {
    assertCommit(build.revision)
    const local = this.named(repository)
    const buildCommit = await this.commit(local, build.files, build.revision, `Build of version ${build.number}`, build.at)
    await local.git(['update-ref', `refs/solus/versions/${build.number}`, buildCommit])
    return buildCommit
  }

  async hasRevision(repository: string, commit: string): Promise<boolean> {
    assertCommit(commit)
    return this.named(repository).isAncestor(commit, 'refs/heads/main')
  }

  async revisions(repository: string, limit = 100): Promise<AppRevision[]> {
    const local = this.named(repository)
    if (!(await local.head())) return []
    const listed = await local.git(['log', `--max-count=${limit}`, '--shortstat', '--format=%x1e%H%x1f%ct%x1f%s', 'refs/heads/main'])
    return listed.split('\x1e').map((entry) => entry.trim()).filter(Boolean).map((entry) => {
      const [line = '', ...rest] = entry.split('\n')
      const [commit = '', seconds = '0', message = ''] = line.split('\x1f')
      return { commit, message, savedAt: Number(seconds) * 1000, stats: revisionStats(rest.join(' ')) }
    })
  }

  async parentOf(repository: string, commit: string): Promise<string | null> {
    assertCommit(commit)
    const parent = await this.named(repository).git(['rev-parse', '--verify', '--quiet', `${commit}^`]).then((output) => output.trim(), () => '')
    return COMMIT.test(parent) ? parent : null
  }

  async readFile(repository: string, commit: string, path: string): Promise<Buffer | null> {
    assertCommit(commit)
    assertFilePath(path)
    return this.named(repository).readBytes(commit, path).catch(() => null)
  }

  async listFiles(repository: string, commit: string, folder = ''): Promise<string[]> {
    assertCommit(commit)
    if (folder) assertFilePath(folder)
    const listed = await this.named(repository).git(['ls-tree', '-r', '-z', '--name-only', commit, ...(folder ? ['--', folder] : [])])
    return listed.split('\0').filter(Boolean)
  }

  async checkout(repository: string, commit: string, folder: string): Promise<number> {
    assertCommit(commit)
    await mkdir(folder, { recursive: true })
    const scratch = await mkdtemp(join(tmpdir(), 'solus-app-checkout-'))
    try {
      await this.named(repository).git(['checkout', '-f', commit, '--', '.'], { env: { GIT_WORK_TREE: folder, GIT_INDEX_FILE: join(scratch, `index-${randomUUID()}`) } })
    } finally {
      await rm(scratch, { recursive: true, force: true })
    }
    return (await this.listFiles(repository, commit)).length
  }

  async diff(repository: string, from: string | null, to: string): Promise<{ patch: string; truncated: boolean }> {
    if (from) assertCommit(from)
    assertCommit(to)
    const patch = await this.named(repository).gitBytes(['diff', '--no-color', '--no-ext-diff', from ?? EMPTY_TREE, to])
    return { patch: patch.subarray(0, MAX_PATCH_BYTES).toString('utf8'), truncated: patch.length > MAX_PATCH_BYTES }
  }

  async remove(repository: string): Promise<void> {
    await rm(this.path(repository), { recursive: true, force: true })
  }
}
