import { randomUUID } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Readable, Writable } from 'node:stream'
import { hostCliEnv } from '../../cli-env'
import { isStorageRepositoryName, type StorageRepositoryKind } from '../../data/storage-repository-name'
import { runGit, type GitPolicy } from '../../git/git-process'


const MAX_TEXT_BYTES = 16 * 1024 * 1024
const ZERO_SHA = '0'.repeat(40)
const COMMIT = /^[a-f0-9]{40}$/

export interface GitRepositoryOptions {
  signal?: AbortSignal
  timeoutMs?: number
  deadline?: AbortSignal
  outputLimitBytes?: number
  env?: NodeJS.ProcessEnv
  subject?: string
  author?: string
  fileNames?: 'plain' | 'any'
}

export interface GitIo {
  input?: string | Buffer | Readable
  output?: Writable
  env?: NodeJS.ProcessEnv
  onDiagnosticLine?: (line: string) => void
}

export type GitFileContent =
  | { content: string | Buffer }
  | { file: string; from?: number; to?: number }

export type GitFileEntry = { path: string } & GitFileContent
export type GitCommitEntry = GitFileEntry | { path: string; blob: string }

export interface GitCommit {
  parent: string | null
  message: string
  entries: GitCommitEntry[]
  keepParentFiles: boolean
  date?: string
}

export function repositoryPath(root: string, kind: StorageRepositoryKind, name: string): string {
  if (!isStorageRepositoryName(name, kind)) throw new Error(`Invalid ${kind} repository name.`)
  return join(root, `${name}.git`)
}

function storagePolicy(gitDir: string, options: GitRepositoryOptions): GitPolicy {
  const name = options.subject ? `${options.subject} Git` : 'Git'
  return {
    name: 'storage',
    args: ['--git-dir', gitDir, '-c', 'core.hooksPath=/dev/null'],
    keepsOutput: false,
    launchOptions(_args, env) {
      const hostEnv = hostCliEnv({ GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', GIT_TERMINAL_PROMPT: '0', ...options.env, ...env })
      for (const key of Object.keys(hostEnv)) if (key.startsWith('GIT_TRACE') || key === 'GIT_CURL_VERBOSE') delete hostEnv[key]
      return { env: hostEnv }
    },
    failureMessage(failure, args) {
      if (options.deadline?.aborted) return 'The Git operation timed out.'
      return failure.reason === 'not-started' ? `The ${name} process could not run.` : `The ${name} ${args[0]} operation failed (${failure.code ?? 1}).`
    },
  }
}

export class GitRepository {
  private readonly policy: GitPolicy

  constructor(readonly path: string, protected readonly options: GitRepositoryOptions = {}) {
    this.policy = storagePolicy(path, options)
  }

  async git(args: string[], io: GitIo = {}): Promise<string> {
    return (await this.gitBytes(args, io)).toString('utf8')
  }

  gitBytes(args: string[], io: GitIo = {}): Promise<Buffer> {
    const { signal, deadline } = this.options
    return runGit(this.policy, args, {
      env: io.env,
      signal: signal && deadline ? AbortSignal.any([signal, deadline]) : signal ?? deadline,
      timeout: this.options.timeoutMs,
      outputLimit: this.options.outputLimitBytes ?? MAX_TEXT_BYTES,
      input: io.input,
      output: io.output,
      onDiagnosticLine: io.onDiagnosticLine,
    })
  }

  async init(): Promise<void> {
    await mkdir(this.path, { recursive: true, mode: 0o700 })
    await this.git(['init', '--bare', '--template=', '--initial-branch=main'])
  }

  async head(): Promise<string | null> {
    return this.git(['rev-parse', '--verify', '--quiet', 'refs/heads/main']).then((head) => head.trim(), () => null)
  }

  async setHead(commit: string, expected?: string | null): Promise<void> {
    await this.git(['update-ref', 'refs/heads/main', commit, ...(expected === undefined ? [] : [expected ?? ZERO_SHA])])
  }

  async isAncestor(ancestor: string, commit: string): Promise<boolean> {
    return this.git(['merge-base', '--is-ancestor', ancestor, commit]).then(() => true, () => false)
  }

  async fetchMain(source: string, filter?: 'blob:none'): Promise<void> {
    await this.git(['fetch', ...(filter ? [`--filter=${filter}`] : []), source, 'refs/heads/main'])
  }

  async borrowObjects(repositoryPath: string): Promise<void> {
    await mkdir(join(this.path, 'objects', 'info'), { recursive: true })
    await writeFile(join(this.path, 'objects', 'info', 'alternates'), `${join(repositoryPath, 'objects')}\n`)
  }

  async readBytes(commit: string, path: string): Promise<Buffer> {
    return this.gitBytes(['cat-file', 'blob', this.blobAt(commit, path)])
  }

  async readText(commit: string, path: string): Promise<string> {
    return (await this.readBytes(commit, path)).toString('utf8')
  }

  async appendFiles(commit: string, paths: string[], outFile: string): Promise<void> {
    const output = createWriteStream(outFile, { flags: 'a' })
    try {
      for (const path of paths) await this.git(['cat-file', 'blob', this.blobAt(commit, path)], { output })
    } finally {
      await new Promise<void>((resolve) => output.end(resolve))
    }
  }

  async writeBlob(source: GitFileContent): Promise<string> {
    const input = 'content' in source ? source.content
      : source.to !== undefined && source.to <= (source.from ?? 0) ? ''
        : createReadStream(source.file, { start: source.from ?? 0, end: source.to === undefined ? Infinity : source.to - 1 })
    return (await this.git(['hash-object', '-w', '--stdin'], { input })).trim()
  }

  async writeCommit(commit: GitCommit): Promise<string> {
    const index = join(this.path, `solus-index-${randomUUID()}`)
    const env = { GIT_INDEX_FILE: index }
    const author = this.options.author ?? 'storage@solus.invalid'
    try {
      await this.git(commit.parent && commit.keepParentFiles ? ['read-tree', commit.parent] : ['read-tree', '--empty'], { env })
      const lines: string[] = []
      for (const entry of commit.entries) {
        lines.push(`100644 ${'blob' in entry ? entry.blob : await this.writeBlob(entry)}\t${this.checkedPath(entry.path)}\0`)
      }
      await this.git(['update-index', '-z', '--index-info'], { env, input: lines.join('') })
      const namesBlob = commit.entries.some((entry) => 'blob' in entry)
      const tree = (await this.git(['write-tree', ...(namesBlob ? ['--missing-ok'] : [])], { env })).trim()
      return (await this.git(['commit-tree', tree, ...(commit.parent ? ['-p', commit.parent] : []), '-m', commit.message], {
        env: {
          GIT_AUTHOR_NAME: 'Solus', GIT_AUTHOR_EMAIL: author, GIT_AUTHOR_DATE: commit.date,
          GIT_COMMITTER_NAME: 'Solus', GIT_COMMITTER_EMAIL: author, GIT_COMMITTER_DATE: commit.date,
        },
      })).trim()
    } finally {
      await rm(index, { force: true })
    }
  }

  private blobAt(commit: string, path: string): string {
    if (!COMMIT.test(commit)) throw new Error('Invalid repository commit.')
    return `${commit}:${this.checkedPath(path)}`
  }

  private checkedPath(path: string): string {
    const segments = path.split('/')
    const isSafe = this.options.fileNames === 'any'
      ? !path.includes('\0') && segments.every((segment) => segment !== '')
      : /^[A-Za-z0-9._-]+(\/[A-Za-z0-9._-]+)*$/.test(path)
    if (!isSafe || segments.some((segment) => segment === '.' || segment === '..')) throw new Error('Invalid repository path.')
    return path
  }
}
