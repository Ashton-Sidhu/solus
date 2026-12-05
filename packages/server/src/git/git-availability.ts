import { execFileSync } from 'child_process'
import { existsSync } from 'fs'
import { join } from 'path'
import { findOnPath, getCliPath } from '../cli-env'

const RECHECK_MS = 60_000
const MACOS_GIT_STUB = '/usr/bin/git'

let isUsable = false
let checkedAt = 0

export class GitUnavailableError extends Error {
  constructor() {
    super('git is not installed on this host.')
    this.name = 'GitUnavailableError'
  }
}

export function isGitUsable(options: { recheck?: boolean; now?: number } = {}): boolean {
  if (isUsable) return true
  const now = options.now ?? Date.now()
  if (!options.recheck && checkedAt && now - checkedAt < RECHECK_MS) return false
  checkedAt = now
  isUsable = probeGit(process.platform, getCliPath())
  return isUsable
}

export function probeGit(
  platform: NodeJS.Platform,
  path: string,
  developerDirectory: () => string | null = macDeveloperDirectory,
): boolean {
  const gitPath = findOnPath('git', path)
  if (!gitPath) return false
  if (platform !== 'darwin' || gitPath !== MACOS_GIT_STUB) return true
  const directory = developerDirectory()
  return !!directory && existsSync(join(directory, 'usr', 'bin', 'git'))
}

function macDeveloperDirectory(): string | null {
  try {
    return execFileSync('xcode-select', ['-p'], { encoding: 'utf8', timeout: 3000, stdio: ['ignore', 'pipe', 'ignore'] }).trim() || null
  } catch {
    return null
  }
}

export function resetGitUsableForTests(): void {
  isUsable = false
  checkedAt = 0
}
