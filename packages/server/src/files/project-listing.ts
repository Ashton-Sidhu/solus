export function directoriesHoldingFiles(files: readonly string[]): Set<string> {
  const holders = new Set<string>()
  for (const file of files) {
    let slash = file.lastIndexOf('/')
    while (slash > 0) {
      const directory = file.slice(0, slash)
      if (holders.has(directory)) break
      holders.add(directory)
      // oxlint-disable-next-line solus/host-path-separators
      slash = directory.lastIndexOf('/')
    }
  }
  return holders
}
