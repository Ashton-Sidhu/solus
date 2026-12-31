import { resolve, sep } from 'path'
import type { Plugin } from 'vite'

/**
 * Vite adds a watcher for each imported file outside its root, and adds it again on each transform. On macOS,
 * chokidar keeps every one of those listeners and runs all of them for every file event in the repository. One
 * listener for each source folder replaces them, and any other file is added once.
 */
export function watchFolders(folders: string[]): Plugin {
  return {
    name: 'solus-watch-folders',
    apply: 'serve',
    configureServer({ watcher }) {
      const add = watcher.add.bind(watcher)
      const covered = folders.map((folder) => resolve(folder) + sep)
      const added = new Set<string>()
      watcher.add = (paths) => {
        const missing = [paths].flat().map((path) => resolve(path))
          .filter((path) => !added.has(path) && !covered.some((folder) => path.startsWith(folder)))
        for (const path of missing) added.add(path)
        return missing.length ? add(missing) : watcher
      }
      // chokidar drops the listener of a deleted file, so the next transform must be able to add it again.
      watcher.on('unlink', (path) => added.delete(resolve(path)))
      add(folders)
    },
  }
}
