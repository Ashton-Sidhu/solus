import { existsSync, readFileSync, statSync, watch, type FSWatcher } from 'fs'
import path from 'path'
import type { GitState } from '@solus/contracts/types'
import { gitOutputPath, runAsync } from './exec'
import { createLogger } from '../logger'

const log = createLogger('main', 'git-watcher')

const DEBOUNCE_MS = 250

interface WatchEntry {
  refCount: number
  watchers: FSWatcher[]
  debounce: ReturnType<typeof setTimeout> | null
  retry: ReturnType<typeof setTimeout> | null
  attachVersion: number
  paths: GitWatchPaths | null
  status: CheckoutRefs | null
  statusInputs: string | null
  isReadRequired: boolean
}

type CheckoutRefs = Pick<GitState, 'branch' | 'upstreamRef'>

export interface GitWatchPaths {
  commonDir: string
  headPath: string
  indexPath: string
}

export interface GitWatchTarget {
  directory: string
  recursive: boolean
  names: Set<string> | null
}

export function buildGitWatchTargets(paths: GitWatchPaths): GitWatchTarget[] {
  const targets = new Map<string, GitWatchTarget>()
  const add = (directory: string, recursive: boolean, name?: string) => {
    const existing = targets.get(directory)
    if (!existing) {
      targets.set(directory, {
        directory,
        recursive,
        names: name ? new Set([name]) : null,
      })
      return
    }
    existing.recursive ||= recursive
    if (!name || existing.names === null) {
      existing.names = null
    } else {
      existing.names.add(name)
    }
  }

  add(path.dirname(paths.headPath), false, path.basename(paths.headPath))
  add(path.dirname(paths.indexPath), false, path.basename(paths.indexPath))
  add(paths.commonDir, false, 'packed-refs')
  add(path.join(paths.commonDir, 'refs', 'heads'), true)
  add(path.join(paths.commonDir, 'refs', 'remotes'), true)
  return [...targets.values()]
}

function readLooseFile(directory: string, name: string): string {
  try {
    return readFileSync(path.join(directory, name), 'utf8')
  } catch {
    return ''
  }
}

// Everything outside the index that decides whether a checkout exists, and its branch, upstream, ahead and
// behind counts, and target branch. Packed refs are not here, because a packed-refs change always refreshes.
function refInputsOf(checkoutCwd: string, { commonDir, headPath }: GitWatchPaths, { branch, upstreamRef }: CheckoutRefs): string {
  const refs = branch ? [`refs/heads/${branch}`] : []
  // Git shortens the upstream name, so it can stand for any of these.
  if (upstreamRef) refs.push(`refs/heads/${upstreamRef}`, `refs/remotes/${upstreamRef}`, `refs/${upstreamRef}`, `refs/remotes/${upstreamRef}/HEAD`)
  const values = refs.map((ref) => {
    const value = readLooseFile(commonDir, ref)
    return value.startsWith('ref: ') ? value + readLooseFile(commonDir, value.slice('ref: '.length).trim()) : value
  })
  const config = statSync(path.join(commonDir, 'config'), { throwIfNoEntry: false })
  return JSON.stringify([
    existsSync(checkoutCwd), refs, values, config?.ino, config?.mtimeMs, config?.size,
    readLooseFile(path.dirname(headPath), path.basename(headPath)),
    readLooseFile(commonDir, 'refs/remotes/origin/HEAD'),
    existsSync(path.join(commonDir, 'refs', 'heads', 'main')),
  ])
}

export class GitWatcher {
  private entries = new Map<string, WatchEntry>()

  constructor(private onChange: (checkoutCwd: string) => void) {}

  register(checkoutCwd: string): void {
    const existing = this.entries.get(checkoutCwd)
    if (existing) {
      existing.refCount++
      return
    }
    const entry: WatchEntry = { refCount: 1, watchers: [], debounce: null, retry: null, attachVersion: 0, paths: null, status: null, statusInputs: null, isReadRequired: false }
    this.entries.set(checkoutCwd, entry)
    void this._attach(checkoutCwd, entry)
  }

  deregister(checkoutCwd: string): void {
    const entry = this.entries.get(checkoutCwd)
    if (!entry) return
    entry.refCount--
    if (entry.refCount > 0) return
    this.entries.delete(checkoutCwd)
    if (entry.debounce) clearTimeout(entry.debounce)
    if (entry.retry) clearTimeout(entry.retry)
    for (const w of entry.watchers) {
      try {
        w.close()
      } catch {
      }
    }
  }

  /** Take this before a status read and give it to `statusRead`, so a ref that moves during the read still counts as a change. */
  refInputs(checkoutCwd: string): string | null {
    const entry = this.entries.get(checkoutCwd)
    if (!entry?.paths || !entry.status) return null
    try {
      return refInputsOf(checkoutCwd, entry.paths, entry.status)
    } catch {
      return null
    }
  }

  statusRead(checkoutCwd: string, status: CheckoutRefs | null, refInputs: string | null): void {
    const entry = this.entries.get(checkoutCwd)
    if (!entry) return
    entry.status = status && { branch: status.branch, upstreamRef: status.upstreamRef }
    entry.statusInputs = refInputs
  }

  dispose(): void {
    for (const entry of this.entries.values()) {
      if (entry.debounce) clearTimeout(entry.debounce)
      if (entry.retry) clearTimeout(entry.retry)
      for (const w of entry.watchers) {
        try {
          w.close()
        } catch {
        }
      }
    }
    this.entries.clear()
  }

  private async _attach(checkoutCwd: string, entry: WatchEntry): Promise<void> {
    const attachVersion = ++entry.attachVersion
    const paths = await this._resolveGitPaths(checkoutCwd)
    if (this.entries.get(checkoutCwd) !== entry || entry.attachVersion !== attachVersion) return
    if (!paths) {
      this._retryAttach(checkoutCwd, entry)
      return
    }

    for (const watcher of entry.watchers) watcher.close()
    entry.watchers = []
    entry.paths = paths
    for (const target of buildGitWatchTargets(paths)) {
      try {
        const w = watch(target.directory, { recursive: target.recursive }, (_eventType, filename) => {
          if (target.names && filename && !target.names.has(filename.toString())) return
          // The recursive targets hold the refs of every worktree of the repository.
          this._schedule(checkoutCwd, !target.recursive)
        })
        w.on('error', () => {
          this._retryAttach(checkoutCwd, entry)
        })
        entry.watchers.push(w)
      } catch {
      }
    }
    log.info('git_checkout_watching', { checkoutCwd, targets: entry.watchers.length })
  }

  private _retryAttach(checkoutCwd: string, entry: WatchEntry): void {
    if (this.entries.get(checkoutCwd) !== entry || entry.retry) return
    for (const watcher of entry.watchers) {
      try { watcher.close() } catch {  }
    }
    entry.watchers = []
    entry.retry = setTimeout(() => {
      entry.retry = null
      if (this.entries.get(checkoutCwd) === entry) void this._attach(checkoutCwd, entry)
    }, 500)
    entry.retry.unref()
  }

  private _schedule(checkoutCwd: string, isReadRequired: boolean): void {
    const entry = this.entries.get(checkoutCwd)
    if (!entry) return
    entry.isReadRequired ||= isReadRequired
    if (entry.debounce) clearTimeout(entry.debounce)
    entry.debounce = setTimeout(() => {
      entry.debounce = null
      const canSkip = !entry.isReadRequired && entry.statusInputs !== null && entry.statusInputs === this.refInputs(checkoutCwd)
      entry.isReadRequired = false
      if (!canSkip) this.onChange(checkoutCwd)
    }, DEBOUNCE_MS)
    entry.debounce.unref()
  }

  private async _resolveGitPaths(checkoutCwd: string): Promise<GitWatchPaths | null> {
    try {
      const output = await runAsync('git', ['rev-parse', '--git-common-dir', '--git-path', 'HEAD', '--git-path', 'index'], checkoutCwd)
      const [commonDirRaw, headPathRaw, indexPathRaw] = output.split('\n')
      if (!commonDirRaw || !headPathRaw || !indexPathRaw) return null
      const absolute = (value: string) => gitOutputPath(checkoutCwd, value)
      return {
        commonDir: absolute(commonDirRaw),
        headPath: absolute(headPathRaw),
        indexPath: absolute(indexPathRaw),
      }
    } catch {
      return null
    }
  }
}
