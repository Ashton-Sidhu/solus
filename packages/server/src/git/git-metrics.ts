import type { GitPolicy } from './git-process'


const GIT_OPERATIONS = new Set([
  'add', 'branch', 'cat-file', 'check-ref-format', 'checkout', 'clean', 'clone',
  'commit', 'config', 'diff', 'diff-index', 'fetch', 'for-each-ref', 'hash-object',
  'init', 'log', 'ls-files', 'ls-remote', 'merge', 'merge-base', 'pull', 'push',
  'read-tree', 'remote', 'reset', 'rev-list', 'rev-parse', 'show', 'stash',
  'status', 'symbolic-ref', 'update-index', 'update-ref', 'worktree', 'write-tree',
])

const OPTIONS_WITH_VALUE = new Set(['-c', '-C', '--git-dir', '--work-tree', '--namespace'])

export type GitOutcome = 'ok' | 'error' | 'aborted'

export interface GitCommandMeasurement {
  policy: GitPolicy['name']
  operation: string
  outcome: GitOutcome
  durationMs: number
}

export type GitCommandMeter = (measurement: GitCommandMeasurement) => void

let meter: GitCommandMeter | null = null

export function useGitCommandMeter(next: GitCommandMeter | null): void {
  meter = next
}

export function gitOperation(args: readonly string[]): string {
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]
    if (OPTIONS_WITH_VALUE.has(arg)) {
      i++
      continue
    }
    if (arg.startsWith('-')) continue
    return GIT_OPERATIONS.has(arg) ? arg : 'other'
  }
  return 'other'
}

export function recordGitCommand(policy: GitPolicy['name'], args: readonly string[], outcome: GitOutcome, startedAt: number): void {
  meter?.({ policy, operation: gitOperation(args), outcome, durationMs: performance.now() - startedAt })
}

export function gitCommandSeries({ policy, operation, outcome }: GitCommandMeasurement) {
  const storage = policy === 'storage'
  return {
    duration: { name: storage ? 'git_storage_command_duration' : 'git_command_duration', labels: { operation } },
    count: { name: storage ? 'git_storage_commands_total' : 'git_commands_total', labels: { operation, outcome } },
  }
}
