import { watch, type FSWatcher } from 'fs'
import path from 'path'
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
}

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

export class GitWatcher {
  private entries = new Map<string, WatchEntry>()

  constructor(private onChange: (checkoutCwd: string) => void) {}

  register(checkoutCwd: string): void {
    const existing = this.entries.get(checkoutCwd)
    if (existing) {
      existing.refCount++
      return
    }
    const entry: WatchEntry = { refCount: 1, watchers: [], debounce: null, retry: null, attachVersion: 0 }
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
    for (const target of buildGitWatchTargets(paths)) {
      try {
        const w = watch(target.directory, { recursive: target.recursive }, (_eventType, filename) => {
          if (target.names && filename && !target.names.has(filename.toString())) return
          this._schedule(checkoutCwd)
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

  private _schedule(checkoutCwd: string): void {
    const entry = this.entries.get(checkoutCwd)
    if (!entry) return
    if (entry.debounce) clearTimeout(entry.debounce)
    entry.debounce = setTimeout(() => {
      entry.debounce = null
      this.onChange(checkoutCwd)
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
