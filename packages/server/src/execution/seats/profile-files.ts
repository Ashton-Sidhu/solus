import { createHash } from 'node:crypto'
import { lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { join } from 'node:path'
import type { ProcessUser } from '../../cli-env'
import { applyMemberFiles, type MemberFileChange } from './member-files'
import {
  AGENT_PROFILE_ENTRIES,
  AGENT_PROFILE_MAX_FILE_BYTES,
  AGENT_PROFILE_MAX_TOTAL_BYTES,
  type AgentProfileFileEntry,
  type AgentProfileSkip,
  isAgentProfilePath,
  PROFILE_PROVIDERS,
} from '@solus/contracts/agent-profile'
import type { SeatProvider } from '@solus/contracts/seats'


const MAX_DEPTH = 8
const SKIPPED_DIRECTORIES = new Set(['node_modules'])

export interface ProviderFileWrite {
  provider: SeatProvider
  home: string
  files: { path: string; content: Buffer; executable: boolean }[]
  skipped: Set<string>
  kept: AgentProfileSkip[]
  previous: string[]
}

export function sha256Hex(content: Buffer): string {
  return createHash('sha256').update(content).digest('hex')
}

export interface ProfileFilesRead {
  files: AgentProfileFileEntry[]
  skipped: AgentProfileSkip[]
}

export function readProfileFiles(homesFor: (provider: SeatProvider) => string[], registrySkills: ReadonlySet<string>): ProfileFilesRead {
  const files: AgentProfileFileEntry[] = []
  const skipped: AgentProfileSkip[] = []
  let totalBytes = 0
  for (const provider of PROFILE_PROVIDERS) {
    const taken = new Set<string>()
    for (const [index, home] of homesFor(provider).entries()) {
      for (const entry of AGENT_PROFILE_ENTRIES[provider]) {
        if (index > 0 && entry !== 'skills') continue
        walk(join(home, entry), entry, 0, new Set(), (path, absolutePath) => {
          if (taken.has(path) || !isAgentProfilePath(provider, path)) return
          if (entry === 'skills' && registrySkills.has(path.split('/')[1] ?? '')) return
          taken.add(path)
          let size: number
          let mode: number
          try {
            ({ size, mode } = statSync(absolutePath))
          } catch {
            skipped.push({ provider, path, reason: 'unreadable' })
            return
          }
          if (size > AGENT_PROFILE_MAX_FILE_BYTES) return void skipped.push({ provider, path, reason: 'file-too-large' })
          if (totalBytes + size > AGENT_PROFILE_MAX_TOTAL_BYTES) return void skipped.push({ provider, path, reason: 'profile-too-large' })
          let content: Buffer
          try {
            content = readFileSync(absolutePath)
          } catch {
            skipped.push({ provider, path, reason: 'unreadable' })
            return
          }
          totalBytes += size
          const file: AgentProfileFileEntry = { kind: 'file', provider, path, contentBase64: content.toString('base64'), hash: sha256Hex(content) }
          if (mode & 0o111) file.executable = true
          files.push(file)
        })
      }
    }
  }
  return { files, skipped }
}

export function planProfileFiles(options: {
  entries: AgentProfileFileEntry[]
  skipped: AgentProfileSkip[]
  homeFor: (provider: SeatProvider) => string
  previousFor: (provider: SeatProvider) => string[]
  ownerHost: boolean
}): ProviderFileWrite[] {
  let totalBytes = 0
  const writes = PROFILE_PROVIDERS.map((provider): ProviderFileWrite => ({
    provider,
    home: resolvedHome(options.homeFor(provider)),
    files: [],
    skipped: new Set(options.skipped.filter((skip) => skip.provider === provider).map((skip) => skip.path)),
    kept: [],
    previous: options.previousFor(provider).filter((path) => isAgentProfilePath(provider, path)),
  }))
  for (const file of options.entries) {
    if (!isAgentProfilePath(file.provider, file.path)) throw new Error(`"${file.path}" is not part of an agent profile.`)
    const write = writes.find((each) => each.provider === file.provider)!
    if (write.files.some((each) => each.path === file.path)) throw new Error(`"${file.path}" is in the profile twice.`)
    const content = Buffer.from(file.contentBase64, 'base64')
    if (content.length > AGENT_PROFILE_MAX_FILE_BYTES) throw new Error(`"${file.path}" is larger than an agent profile file may be.`)
    totalBytes += content.length
    if (totalBytes > AGENT_PROFILE_MAX_TOTAL_BYTES) throw new Error('The agent profile is larger than a host accepts.')
    write.files.push({ path: file.path, content, executable: file.executable === true })
  }
  if (options.ownerHost) for (const write of writes) keepHostFiles(write)
  for (const { home, files, previous } of writes) {
    const paths = new Set(files.map((file) => file.path))
    for (const path of paths) {
      const folder = [...ancestorsOf(path)].find((ancestor) => paths.has(ancestor))
      if (folder) throw new Error(`"${folder}" is both a file and a folder in the profile.`)
      refuseLinks(home, path)
    }
    for (const stale of previous) refuseLinks(home, stale)
  }
  return writes
}

export function writeProfileFiles(write: ProviderFileWrite, user: ProcessUser | null): string[] {
  const { home, files, skipped, previous } = write
  const kept = new Set(files.map((file) => file.path))
  const retained = previous.filter((path) => !kept.has(path) && skipped.has(path))
  const changes: MemberFileChange[] = []
  for (const stale of previous) {
    if (kept.has(stale) || skipped.has(stale)) continue
    changes.push({ kind: 'remove', path: join(home, stale) }, ...emptyParentRemovals(home, stale))
  }
  for (const file of files) {
    changes.push({ kind: 'write', path: join(home, file.path), content: file.content, mode: file.executable ? 0o700 : 0o600 })
  }
  try {
    applyMemberFiles(user, changes)
  } catch (error) {
    throw new Error(`Could not copy your profile into your seat: ${error instanceof Error ? error.message : String(error)}. Copy again to finish.`)
  }
  return [...kept, ...retained]
}

function walk(
  absolutePath: string,
  path: string,
  depth: number,
  visited: Set<string>,
  onFile: (path: string, absolutePath: string) => void,
): void {
  let stats: ReturnType<typeof statSync>
  try {
    stats = statSync(absolutePath)
  } catch {
    return
  }
  if (stats.isFile()) return onFile(path, absolutePath)
  if (!stats.isDirectory() || depth >= MAX_DEPTH) return
  const real = realpathSync(absolutePath)
  if (visited.has(real)) return
  visited.add(real)
  let names: string[]
  try {
    names = readdirSync(absolutePath).sort()
  } catch {
    return
  }
  for (const name of names) {
    if (name.startsWith('.') || SKIPPED_DIRECTORIES.has(name)) continue
    walk(join(absolutePath, name), `${path}/${name}`, depth + 1, visited, onFile)
  }
}

function emptyParentRemovals(home: string, path: string): MemberFileChange[] {
  const segments = path.split('/')
  const removals: MemberFileChange[] = []
  for (let depth = segments.length - 1; depth > 1; depth--) removals.push({ kind: 'removeEmptyFolder', path: join(home, ...segments.slice(0, depth)) })
  return removals
}

export function resolvedHome(home: string): string {
  mkdirSync(home, { recursive: true, mode: 0o700 })
  return realpathSync(home)
}

function keepHostFiles(write: ProviderFileWrite): void {
  const owned = new Set(write.previous)
  write.files = write.files.filter((file) => {
    if (owned.has(file.path)) return true
    const onPath = [file.path, ...ancestorsOf(file.path)]
    const held = onPath.some((path) => {
      try {
        const stats = lstatSync(join(write.home, path))
        return path === file.path || stats.isSymbolicLink()
      } catch {
        return false
      }
    })
    if (held) write.kept.push({ provider: write.provider, path: file.path, reason: 'kept-on-host' })
    return !held
  })
}

function* ancestorsOf(path: string): Generator<string> {
  const segments = path.split('/')
  for (let depth = segments.length - 1; depth > 0; depth--) yield segments.slice(0, depth).join('/')
}

function refuseLinks(home: string, path: string): void {
  const segments = path.split('/')
  for (let depth = 1; depth <= segments.length; depth++) {
    let isLink: boolean
    try {
      isLink = lstatSync(join(home, ...segments.slice(0, depth))).isSymbolicLink()
    } catch {
      return
    }
    if (isLink) throw new Error(`"${segments.slice(0, depth).join('/')}" in your seat is a link, so the profile is not copied through it.`)
  }
}
