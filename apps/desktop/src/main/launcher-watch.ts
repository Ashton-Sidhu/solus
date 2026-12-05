interface LauncherWatchOptions {
  launcherPid: number
  readParentPid(): number
  onLauncherGone(): void
  intervalMs?: number
}

export function watchLauncher(options: LauncherWatchOptions): () => void {
  const timer = setInterval(() => {
    if (options.readParentPid() === options.launcherPid) return
    clearInterval(timer)
    options.onLauncherGone()
  }, options.intervalMs ?? 1_000)
  timer.unref()
  return () => clearInterval(timer)
}
