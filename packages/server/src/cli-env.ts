import { execSync, spawn } from 'child_process'
import { accessSync, constants, existsSync, readdirSync, readFileSync, realpathSync, statSync } from 'fs'
import { homedir } from 'os'
import { isAbsolute, join, relative, resolve, win32 } from 'path'
import { z } from 'zod'
import type { SetupAgent } from '@solus/contracts/types'
import { probeAntigravityPath, selectAntigravityPath } from './updates/antigravity-path'

let cachedPath: string | null = null
let warmPromise: Promise<string> | null = null
let loginEnvPathPromise: Promise<string | null> | null = null

const isWindows = process.platform === 'win32'
const PATH_SEPARATOR = isWindows ? ';' : ':'



const PATH_PROBE_COMMANDS = isWindows ? [] : [
  "/bin/zsh -ilc 'echo $PATH'",
  "/bin/zsh -lc 'echo $PATH'",
  "/bin/bash -ilc 'echo $PATH'",
  "/bin/bash -lc 'echo $PATH'",
]

function appendPathEntries(target: string[], seen: Set<string>, rawPath: string | undefined): void {
  if (!rawPath) return
  const entries = isWindows ? windowsPathFolders(rawPath) : rawPath.split(':').map((entry) => entry.trim())
  for (const p of entries) {
    const key = isWindows ? p.toLowerCase() : p
    if (!p || seen.has(key)) continue
    seen.add(key)
    target.push(p)
  }
}

function mergeCliPath(loginPath?: string): string {
  const ordered: string[] = []
  const seen = new Set<string>()
  appendPathEntries(ordered, seen, loginPath)
  appendPathEntries(ordered, seen, process.env.PATH)
  appendPathEntries(ordered, seen, isWindows ? windowsFallbackPath() : `${homedir()}/.local/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin`)
  return ordered.join(PATH_SEPARATOR)
}

function windowsFallbackPath(): string {
  const home = homedir()
  const appData = process.env.APPDATA ?? join(home, 'AppData', 'Roaming')
  const localAppData = process.env.LOCALAPPDATA ?? join(home, 'AppData', 'Local')
  return [
    join(appData, 'npm'),
    join(process.env.ProgramFiles ?? 'C:\\Program Files', 'nodejs'),
    join(home, '.local', 'bin'),
    join(home, '.bun', 'bin'),
    join(home, 'scoop', 'shims'),
    join(localAppData, 'Volta', 'bin'),
    join(localAppData, 'pnpm'),
  ].join(';')
}

function computeCliPathSync(): string {
  for (const cmd of PATH_PROBE_COMMANDS) {
    try {
      const discovered = execSync(cmd, { encoding: 'utf-8', timeout: 3000, killSignal: 'SIGKILL' }).trim()
      if (discovered) return mergeCliPath(discovered)
    } catch {
    }
  }
  return mergeCliPath()
}

interface ShellProbe {
  file: string
  args: readonly string[]
}

const DEFAULT_PATH_PROBES: readonly ShellProbe[] = isWindows ? [] : [
  { file: '/bin/zsh', args: ['-ilc', 'echo $PATH'] },
  { file: '/bin/zsh', args: ['-lc', 'echo $PATH'] },
  { file: '/bin/bash', args: ['-ilc', 'echo $PATH'] },
  { file: '/bin/bash', args: ['-lc', 'echo $PATH'] },
]

function probeProcess(file: string, args: readonly string[], timeoutMs: number): Promise<string | null> {
  return new Promise((resolve) => {
    const child = spawn(file, args, { stdio: ['ignore', 'pipe', 'ignore'] })
    let stdout = ''
    let exitCode: number | null = null
    const finish = (code: number | null): void => {
      clearTimeout(deadline)
      resolve(code === 0 && stdout.trim() ? stdout.trim() : null)
    }
    const deadline = setTimeout(() => {
      child.kill('SIGKILL')
      child.stdout.destroy()
      child.unref()
      finish(exitCode)
    }, timeoutMs)
    child.stdout.setEncoding('utf-8')
    child.stdout.on('data', (chunk: string) => { stdout += chunk })
    child.on('error', () => finish(null))
    child.on('exit', (code) => { exitCode = code })
    child.on('close', finish)
  })
}

function probeShell(cmd: string, timeoutMs: number): Promise<string | null> {
  return probeProcess('/bin/sh', ['-c', cmd], timeoutMs)
}

export async function computeCliPathAsync(commands?: readonly string[], timeoutMs = 3000): Promise<string> {
  if (commands) {
    for (const cmd of commands) {
      const discovered = await probeShell(cmd, timeoutMs)
      if (discovered) return mergeCliPath(discovered)
    }
    return mergeCliPath()
  }
  for (const probe of DEFAULT_PATH_PROBES) {
    const discovered = await probeProcess(probe.file, probe.args, timeoutMs)
    if (discovered) return mergeCliPath(discovered)
  }
  return mergeCliPath()
}


const ENV_START = '__SOLUS_LOGIN_ENV_START__'
const ENV_END = '__SOLUS_LOGIN_ENV_END__'
const ENV_PROBE_SCRIPT = `printf "\\0${ENV_START}\\0"; env -0; printf "${ENV_END}\\0"`

const DEFAULT_ENV_PROBES: readonly ShellProbe[] = isWindows ? [] : [
  { file: '/bin/zsh', args: ['-ilc', ENV_PROBE_SCRIPT] },
  { file: '/bin/zsh', args: ['-lc', ENV_PROBE_SCRIPT] },
  { file: '/bin/bash', args: ['-ilc', ENV_PROBE_SCRIPT] },
  { file: '/bin/bash', args: ['-lc', ENV_PROBE_SCRIPT] },
]

const LOGIN_ENV_NAMES = new Set([
  'SSH_AUTH_SOCK',
  'NODE_EXTRA_CA_CERTS',
  'CODEX_HOME',
])

function isLoginEnvName(name: string): boolean {
  return name.startsWith('SOLUS_') || name.startsWith('OTEL_') || LOGIN_ENV_NAMES.has(name)
}

export function loginShellEnvToImport(output: string, env: NodeJS.ProcessEnv): Map<string, string> {
  return readLoginShellOutput(output, (name) => isLoginEnvName(name) && env[name] === undefined)
}

function readLoginShellOutput(output: string, include: (name: string) => boolean): Map<string, string> {
  const imported = new Map<string, string>()
  const fields = output.split('\0')
  const start = fields.indexOf(ENV_START)
  const end = fields.indexOf(ENV_END, start + 1)
  if (start < 0 || end < 0) return imported
  for (const entry of fields.slice(start + 1, end)) {
    const separator = entry.indexOf('=')
    if (separator <= 0) continue
    const name = entry.slice(0, separator)
    if (!include(name)) continue
    imported.set(name, entry.slice(separator + 1))
  }
  return imported
}

async function probeLoginEnvOutput(commands: readonly string[] | undefined, timeoutMs: number): Promise<string | null> {
  if (commands) {
    for (const cmd of commands) {
      const output = await probeShell(cmd, timeoutMs)
      if (output) return output
    }
    return null
  }
  for (const probe of DEFAULT_ENV_PROBES) {
    const output = await probeProcess(probe.file, probe.args, timeoutMs)
    if (output) return output
  }
  return null
}

export async function importLoginShellEnv(commands?: readonly string[], timeoutMs = 3000): Promise<string[]> {
  const probe = probeLoginEnvOutput(commands, timeoutMs)
  if (!commands) {
    loginEnvPathPromise = probe.then((output) => {
      if (!output) return null
      const loginPath = readLoginShellOutput(output, (name) => name === 'PATH').get('PATH')
      if (!loginPath) return null
      cachedPath = mergeCliPath(loginPath)
      return cachedPath
    }).catch(() => null)
  }
  const output = await probe
  if (!output) return []
  const loginPath = readLoginShellOutput(output, (name) => name === 'PATH').get('PATH')
  if (loginPath && !commands) cachedPath = mergeCliPath(loginPath)
  const imported = loginShellEnvToImport(output, process.env)
  for (const [name, value] of imported) process.env[name] = value
  return [...imported.keys()]
}

export async function readLoginShellVariables(names: string[]): Promise<Map<string, string>> {
  const requested = new Set(names)
  if (requested.size) {
    const output = await probeLoginEnvOutput(undefined, 3000)
    if (output) return readLoginShellOutput(output, (name) => requested.has(name))
  }
  return new Map()
}

export function warmCliPath(): Promise<string> {
  if (cachedPath) return Promise.resolve(cachedPath)
  if (!warmPromise) {
    warmPromise = (async () => {
      if (loginEnvPathPromise) {
        const fromLogin = await loginEnvPathPromise
        if (fromLogin) return fromLogin
      }
      if (cachedPath) return cachedPath
      const computed = await computeCliPathAsync()
      cachedPath = computed
      return computed
    })()
  }
  return warmPromise
}

export function getCliPath(): string {
  if (cachedPath) return cachedPath
  cachedPath = computeCliPathSync()
  return cachedPath
}

export function findOnPath(bin: string, path: string, includeManaged = true): string | null {
  const managed = includeManaged && isManagedAgentCommand(bin) ? agentExecutables[bin].binary : null
  if (managed && bin === 'agy') return selectAntigravityPath(findOnPath(bin, path, false), managed)
  if (managed) return managed
  if (isWindows) return findWindowsCommand(bin, path, process.env.PATHEXT)
  for (const dir of path.split(':')) {
    if (!dir) continue
    const candidate = join(dir, bin)
    try {
      accessSync(candidate, constants.X_OK)
      if (bin === 'agy' && (!isAbsolute(candidate) || !statSync(candidate).isFile())) continue
      return candidate
    } catch {
    }
  }
  return null
}

export function configuredAntigravityPath(configured: string, home: string | undefined, path: string): string | null {
  const binary = home && configured.startsWith('~/') ? join(home, configured.slice(2)) : configured
  if (!isAbsolute(binary)) return /[\\/]/.test(binary) ? null : findOnPath(binary, path, false)
  try {
    accessSync(binary, constants.X_OK)
    return statSync(binary).isFile() ? binary : null
  } catch { return null }
}

export async function resolveHostAntigravity(): Promise<string | null> {
  const path = await warmCliPath()
  const existing = findOnPath('agy', path, false)
  const managed = agentExecutables.agy.binary
  if (managed) await probeAntigravityPath(existing)
  return selectAntigravityPath(existing, managed)
}

export function hostCliEnv(extraEnv?: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    ...extraEnv,
  }
  if (isWindows) for (const name of Object.keys(env)) if (name.toUpperCase() === 'PATH') delete env[name]
  env.PATH = getCliPath()
  delete env.CLAUDECODE
  return env
}

export function startableCommand(file: string, env: NodeJS.ProcessEnv): ResolvedCommand {
  if (isManagedAgentCommand(file)) file = findOnPath(file, env.PATH ?? getCliPath()) ?? file
  if (!isWindows || (/[\\/]/.test(file) && !/\.(?:cmd|bat)$/i.test(file))) return { file, args: [] }
  const path = Object.entries(env).find(([name]) => name.toUpperCase() === 'PATH')?.[1] ?? getCliPath()
  return resolveWindowsCommand(file, path, env.PATHEXT ?? process.env.PATHEXT) ?? { file, args: [] }
}





export interface ResolvedCommand {
  file: string
  args: string[]
}

export interface CommandFiles {
  names(dir: string): ReadonlySet<string> | null
  read(file: string): string | null
  exists(file: string): boolean
}

const STARTABLE_EXTENSIONS = new Set(['.com', '.exe', '.bat', '.cmd'])
const DEFAULT_PATHEXT = '.COM;.EXE;.BAT;.CMD'
const GIT_BINARY_FOLDERS = ['mingw64\\bin', 'ucrt64\\bin']

const listings = new Map<string, { mtimeMs: number; names: ReadonlySet<string> }>()

export const diskCommandFiles: CommandFiles = {
  names(dir) {
    let mtimeMs: number
    try {
      mtimeMs = statSync(dir).mtimeMs
    } catch {
      listings.delete(dir)
      return null
    }
    const cached = listings.get(dir)
    if (cached?.mtimeMs === mtimeMs) return cached.names
    try {
      const names = new Set(readdirSync(dir).map((name) => name.toLowerCase()))
      listings.set(dir, { mtimeMs, names })
      return names
    } catch {
      return null
    }
  },
  read(file) {
    try {
      return readFileSync(file, 'utf8')
    } catch {
      return null
    }
  },
  exists: existsSync,
}

export function windowsPathFolders(path: string): string[] {
  const seen = new Set<string>()
  const folders: string[] = []
  for (const entry of path.split(';')) {
    const folder = entry.trim().replace(/^"(.*)"$/, '$1').trim()
    const key = folder.toLowerCase()
    if (!folder || seen.has(key)) continue
    seen.add(key)
    folders.push(folder)
  }
  return folders
}

export function findWindowsCommand(name: string, path: string, pathext = DEFAULT_PATHEXT, files: CommandFiles = diskCommandFiles): string | null {
  if (win32.isAbsolute(name)) return files.exists(name) ? name : null
  const lowerName = name.toLowerCase()
  const extensions = pathext.split(';').map((extension) => extension.trim().toLowerCase()).filter((extension) => STARTABLE_EXTENSIONS.has(extension))
  const wanted = STARTABLE_EXTENSIONS.has(win32.extname(lowerName)) ? [lowerName] : extensions.map((extension) => lowerName + extension)
  for (const folder of windowsPathFolders(path)) {
    const names = files.names(folder)
    if (!names) continue
    const hit = wanted.find((candidate) => names.has(candidate))
    if (hit) return win32.join(folder, hit)
  }
  return null
}

export function resolveWindowsCommand(name: string, path: string, pathext = DEFAULT_PATHEXT, files: CommandFiles = diskCommandFiles): ResolvedCommand | null {
  const found = findWindowsCommand(name, path, pathext, files)
  if (!found) return null
  const extension = win32.extname(found).toLowerCase()
  if (extension === '.exe' || extension === '.com') return { file: realGitBinary(found, files), args: [] }
  const text = files.read(found)
  const target = text ? shimTarget(text, win32.dirname(found)) : null
  if (!target || !files.exists(target)) return null
  if (/\.(exe|com)$/i.test(target)) return { file: target, args: [] }
  const besideShim = win32.join(win32.dirname(found), 'node.exe')
  const node = files.exists(besideShim) ? besideShim : findWindowsCommand('node', path, pathext, files)
  return node ? { file: node, args: [target] } : null
}

export function shimTarget(text: string, shimFolder: string): string | null {
  const folder = `${shimFolder}\\`
  const fill = (value: string) => value.replace(/%~dp0|%dp0%/gi, folder)
  const variables = new Map<string, string>()
  const lines = text.split(/\r?\n/)
  for (const line of lines) {
    const set = /^\s*@?set\s+"([^=]+)=([^"]*)"/i.exec(line)
    const variable = set?.[1].toLowerCase()
    if (set && variable && !variables.has(variable)) variables.set(variable, fill(set[2]))
  }
  const launch = lines.findLast((line) => line.includes('%*'))
  if (!launch) return null
  const quoted = [...launch.matchAll(/"([^"]+)"/g)].map((match) =>
    fill(match[1]).replace(/%([^%]+)%/g, (whole, variable: string) => variables.get(variable.toLowerCase()) ?? whole))
  const target = quoted.findLast((value) => win32.isAbsolute(value) && !value.includes('%'))
  return target ? win32.normalize(target) : null
}

function realGitBinary(file: string, files: CommandFiles): string {
  if (!/\\cmd\\git\.exe$/i.test(file)) return file
  const root = win32.dirname(win32.dirname(file))
  for (const folder of GIT_BINARY_FOLDERS) {
    const real = win32.join(root, folder, 'git.exe')
    if (files.exists(real)) return real
  }
  return file
}

export interface ProcessUser {
  uid: number
}

export interface LaunchOptions {
  env: NodeJS.ProcessEnv
  user?: ProcessUser
}

export interface LaunchedProcess {
  file: string
  args: string[]
  env: NodeJS.ProcessEnv
}

let memberSwitch: string | null = null

export function useMemberSwitch(path: string | null): void {
  memberSwitch = path
}

export function launchedProcess(launch: LaunchOptions, file: string, args: readonly string[]): LaunchedProcess {
  if (!launch.user) {
    const command = startableCommand(file, launch.env)
    return { file: command.file, args: [...command.args, ...args], env: launch.env }
  }
  if (!memberSwitch) throw new Error('This host names no member switch, so it cannot start a process as you.')
  return { file: memberSwitch, args: [String(launch.user.uid), '--', file, ...args], env: launch.env }
}

export function memberUserOfCommand(command: readonly string[]): ProcessUser | null {
  if (!memberSwitch || command[0] !== memberSwitch || command[2] !== '--') return null
  const uid = Number(command[1])
  return Number.isInteger(uid) ? { uid } : null
}

let actingLaunch: ((extraEnv?: NodeJS.ProcessEnv) => LaunchOptions) | null = null

export function useActingLaunch(source: (extraEnv?: NodeJS.ProcessEnv) => LaunchOptions): void {
  actingLaunch = source
}

export function launchOptions(extraEnv?: NodeJS.ProcessEnv): LaunchOptions {
  if (!actingLaunch) throw new Error('Solus started a process before its acting identities were loaded. This is a bug: report it with the server log.')
  return actingLaunch(extraEnv)
}

export function launchProcess(file: string, args: readonly string[], extraEnv?: NodeJS.ProcessEnv): LaunchedProcess {
  return launchedProcess(launchOptions(extraEnv), file, args)
}

const selectionSchema = z.object({ release: z.string(), binary: z.string(), version: z.string(), enabled: z.boolean().optional() }).strict()
export type AgentSelection = z.infer<typeof selectionSchema>

export function isInside(directory: string, path: string): boolean {
  let parent = resolve(directory)
  let target = resolve(path)
  try { parent = realpathSync(parent) } catch {  }
  try { target = realpathSync(target) } catch {  }
  const child = relative(parent, target)
  return child !== '' && child !== '..' && !child.startsWith(`..${process.platform === 'win32' ? '\\' : '/'}`) && !isAbsolute(child)
}

export class AgentExecutable {
  readonly agent: SetupAgent
  private readonly rootOverride?: string

  constructor(agent: SetupAgent, rootOverride?: string) {
    this.agent = agent
    this.rootOverride = rootOverride
  }

  get root(): string {
    return this.rootOverride ?? join(process.env.SOLUS_DATA_DIR || join(homedir(), '.solus'), 'agents', this.agent)
  }

  get selection(): AgentSelection | null {
    try {
      const selection = selectionSchema.parse(JSON.parse(readFileSync(join(this.root, 'current.json'), 'utf8')))
      const release = join(this.root, 'releases', selection.release)
      if (!isInside(join(this.root, 'releases'), release) || !isInside(release, join(release, selection.binary))) return null
      return selection
    } catch { return null }
  }

  get binary(): string | null {
    const selection = this.selection
    if (!selection || selection.enabled === false) return null
    const binary = join(this.root, 'releases', selection.release, selection.binary)
    try { accessSync(binary, constants.X_OK); return binary } catch { return null }
  }

  owns(binary: string): boolean {
    return isInside(join(this.root, 'releases'), binary)
  }
}

export const agentExecutables = {
  claude: new AgentExecutable('claude'),
  codex: new AgentExecutable('codex'),
  agy: new AgentExecutable('agy'),
} satisfies Record<SetupAgent, AgentExecutable>

function isManagedAgentCommand(command: string): command is SetupAgent {
  return Object.hasOwn(agentExecutables, command)
}
