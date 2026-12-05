const GUARD_ARGS = ['-c', 'safe.bareRepository=explicit'] as const

export function withBareRepositoryGuard(command: string, args: readonly string[]): string[] {
  return command === 'git' ? [...GUARD_ARGS, ...args] : [...args]
}
