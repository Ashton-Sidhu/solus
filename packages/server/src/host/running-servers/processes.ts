import { execFile } from 'node:child_process'
import { readFile, readlink } from 'node:fs/promises'
import { basename, win32 } from 'node:path'
import { z } from 'zod'
import { RUNNING_SERVER_PROVIDER_ENV, RUNNING_SERVER_SESSION_ENV, RUNNING_SERVER_TERMINAL_ENV } from '@solus/contracts/running-servers'
import { runAsync } from '../../git/exec'
import { createLogger } from '../../logger'
import { resolveResourceMonitorPath } from '../resource-monitor'

const log = createLogger('RunningServers', 'processes.ts')

type LaunchProvider = 'codex' | 'claude-code'

export interface ProcessFacts {
  pid: number
  parentPid: number
  groupId: number
  identity: string
  name: string
  sessionId: string | null
  terminalId: string | null
  commandId: string | null
  tagsRead?: boolean
  launchDirectory?: string
  workingDirectory?: string
  agentOwned?: boolean
  provider?: LaunchProvider
  protected: boolean
}

export function isAgentCommand(command: string): boolean {
  return agentCommandName(command) !== undefined
}

function agentCommandName(command: string): string | undefined {
  const words = command.match(/"[^"]*"|'[^']*'|\S+/g) ?? []
  const executable = words[0]?.replace(/^["']|["']$/g, '').replaceAll('\\', '/').split('/').at(-1) ?? ''
  const name = /^(codex|claude|solus|electron)(?:\.exe|\.js)?$/i.exec(executable)?.[1]
  if (name) return name.toLowerCase()
  if (!/^(?:node|bun)(?:\.exe)?$/i.test(executable)) return
  const script = words.slice(1).find((word) => !word.startsWith('-'))?.replace(/^["']|["']$/g, '').replaceAll('\\', '/') ?? ''
  const agentPackage = /\/(@anthropic-ai\/claude-code|@openai\/codex|node_modules\/claude)\/(?:.*\/)?(?:cli|codex|claude)(?:\.m?js)?$/i.exec(script)?.[1]
  if (agentPackage) return agentPackage.toLowerCase() === '@openai/codex' ? 'codex' : 'claude'
}

function isInteractiveShell(command: string): boolean {
  return /^(?:\S*[/\\])?(?:ba|z|fi|da|k)?sh(?:\s|$)/.test(command) && !/(?:^|\s)-[a-z]*c(?:\s|$)/.test(command)
}

export function parseProcessFacts(output: string, protectedPids: readonly number[] = [process.pid, process.ppid]): Map<number, ProcessFacts> {
  const facts = new Map<number, ProcessFacts>()
  for (const line of output.split('\n')) {
    const match = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+((?:\S+\s+){4}\S+)\s+(.+)$/.exec(line)
    if (!match) continue
    const pid = Number(match[1])
    facts.set(pid, { pid, parentPid: Number(match[2]), groupId: Number(match[3]), identity: match[4].trim(), name: basename(match[5].split(/\s+/)[0]), sessionId: null, terminalId: null, commandId: null, protected: protectedPids.includes(pid) || isAgentCommand(match[5]) || isInteractiveShell(match[5]) || Number(match[2]) === process.pid })
  }
  let ancestor = process.pid
  const seen = new Set<number>()
  while (facts.has(ancestor) && !seen.has(ancestor)) {
    seen.add(ancestor)
    const fact = facts.get(ancestor)!
    fact.protected = true
    ancestor = fact.parentPid
  }
  return facts
}

const windowsProcessSchema = z.object({ ProcessId: z.number(), ParentProcessId: z.number(), CreationDate: z.string().nullable(), Name: z.string(), CommandLine: z.string().nullable() })
export function parseWindowsProcesses(output: string): Map<number, ProcessFacts> {
  const rows = z.union([z.array(windowsProcessSchema), windowsProcessSchema]).parse(JSON.parse(output))
  const facts = new Map<number, ProcessFacts>()
  const agents = new Map<number, LaunchProvider>()
  const table = Array.isArray(rows) ? rows : [rows]
  const startedAt = new Map(table.map((row) => [row.ProcessId, Date.parse(row.CreationDate ?? '')]))
  for (const row of table) {
    // Windows keeps the parent id after the parent exits, and can then give that id to a newer process.
    const isReusedParent = (startedAt.get(row.ParentProcessId) ?? NaN) > (startedAt.get(row.ProcessId) ?? NaN)
    const parentPid = isReusedParent ? 0 : row.ParentProcessId
    const command = row.CommandLine ?? row.Name
    const agent = agentCommandName(command)
    if (agent === 'codex' || agent === 'claude') agents.set(row.ProcessId, agent === 'claude' ? 'claude-code' : agent)
    const sessionId = /SOLUS_SESSION_ID\s*=\s*['"]([\w-]+)['"]/.exec(command)?.[1] ?? null
    const terminalId = /SOLUS_TERMINAL_ID\s*=\s*['"]([\w-]+)['"]/.exec(command)?.[1] ?? null
    const launchDirectory = /SOLUS_TERMINAL_CWD\s*=\s*'((?:[^']|'')*)'/.exec(command)?.[1].replace(/''/g, "'")
    facts.set(row.ProcessId, { pid: row.ProcessId, parentPid, groupId: 0, identity: row.CreationDate ?? '', name: row.Name, sessionId, terminalId, commandId: null, launchDirectory, protected: [process.pid, process.ppid].includes(row.ProcessId) || parentPid === process.pid || agent !== undefined })
  }
  attributeWindowsAgents(facts, agents)
  return facts
}

function attributeWindowsAgents(facts: Map<number, ProcessFacts>, agents: Map<number, LaunchProvider>): void {
  for (const fact of facts.values()) {
    let parentPid = fact.parentPid
    let provider: LaunchProvider | undefined
    const seen = new Set([fact.pid])
    while (parentPid && !seen.has(parentPid)) {
      seen.add(parentPid)
      if (parentPid === process.pid) {
        fact.agentOwned = provider !== undefined
        fact.provider = provider
        break
      }
      provider ??= agents.get(parentPid)
      parentPid = facts.get(parentPid)?.parentPid ?? 0
    }
  }
}

export async function processFacts(): Promise<Map<number, ProcessFacts>> {
  if (process.platform === 'win32') {
    return parseWindowsProcesses(await runAsync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', 'Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,@{n="CreationDate";e={$_.CreationDate.ToUniversalTime().ToString("o")}},Name,CommandLine | ConvertTo-Json -Compress'], process.cwd(), { timeout: 5000, maxBuffer: 8 * 1024 * 1024 }))
  }
  return parseProcessFacts(await runAsync('ps', ['-Aww', '-o', 'pid=,ppid=,pgid=,lstart=,args='], process.cwd(), { timeout: 5000, maxBuffer: 8 * 1024 * 1024 }))
}

export async function readProcessTags(facts: Map<number, ProcessFacts>, pids: number[]): Promise<void> {
  const tag = (environment: string, separator: string, key: string) => environment.split(separator).find((entry) => entry.startsWith(`${key}=`))?.slice(key.length + 1) || null
  if (process.platform === 'linux') {
    await Promise.all(pids.map(async (pid) => {
      const fact = facts.get(pid)
      if (!fact) return
      const env = await readFile(`/proc/${pid}/environ`, 'utf8').catch(() => null)
      if (env === null) return
      fact.tagsRead = true
      fact.sessionId = tag(env, '\0', RUNNING_SERVER_SESSION_ENV)
      fact.provider = launchProvider(tag(env, '\0', RUNNING_SERVER_PROVIDER_ENV))
      fact.terminalId = tag(env, '\0', RUNNING_SERVER_TERMINAL_ENV)
      fact.commandId = tag(env, '\0', 'CODEX_TOOL_CALL_ID')
    }))
  } else if (process.platform === 'darwin' && pids.length) {
    const output = await runAsync('ps', ['-Eww', '-p', pids.join(','), '-o', 'pid=,command='], process.cwd(), { timeout: 5000, maxBuffer: 8 * 1024 * 1024 }).catch(() => '')
    for (const line of output.split('\n')) {
      const fact = facts.get(Number(/^\s*(\d+)/.exec(line)?.[1]))
      if (!fact) continue
      fact.tagsRead = true
      fact.sessionId = new RegExp(`(?:^|\\s)${RUNNING_SERVER_SESSION_ENV}=([^\\s]+)`).exec(line)?.[1] ?? null
      fact.provider = launchProvider(new RegExp(`(?:^|\\s)${RUNNING_SERVER_PROVIDER_ENV}=([^\\s]+)`).exec(line)?.[1])
      fact.terminalId = new RegExp(`(?:^|\\s)${RUNNING_SERVER_TERMINAL_ENV}=([^\\s]+)`).exec(line)?.[1] ?? null
      fact.commandId = /(?:^|\s)CODEX_TOOL_CALL_ID=([^\s]+)/.exec(line)?.[1] ?? null
    }
  } else if (process.platform === 'win32' && pids.length) applyWindowsOrigins(facts, await readWindowsOrigins(pids))
  inheritProcessTags(facts, pids)
}

const windowsOriginsSchema = z.array(z.object({
  pid: z.number(),
  startedAtUnixSeconds: z.number(),
  workingDirectory: z.string().nullable(),
  tags: z.tuple([z.string().nullable(), z.string().nullable(), z.string().nullable(), z.string().nullable()]).nullable(),
}))
type WindowsOrigin = z.output<typeof windowsOriginsSchema>[number]

async function readWindowsOrigins(pids: number[]): Promise<WindowsOrigin[]> {
  const path = resolveResourceMonitorPath()
  if (!path) return []
  try {
    const output = await new Promise<string>((resolve, reject) => {
      execFile(path, ['--origins', ...pids.map(String)], { timeout: 5000, maxBuffer: 8 * 1024 * 1024, windowsHide: true }, (error, stdout) => {
        if (error) reject(error)
        else resolve(stdout)
      }).stdin?.end()
    })
    return windowsOriginsSchema.parse(JSON.parse(output))
  } catch (error) {
    log.warn('windows_process_origins_failed', { error: error instanceof Error ? error.message : String(error) })
    return []
  }
}

export function applyWindowsOrigins(facts: Map<number, ProcessFacts>, origins: readonly WindowsOrigin[]): void {
  for (const origin of origins) {
    const fact = facts.get(origin.pid)
    if (!fact || Math.floor(Date.parse(fact.identity) / 1000) !== origin.startedAtUnixSeconds) continue
    if (origin.workingDirectory) fact.workingDirectory = win32.resolve(origin.workingDirectory)
    if (!origin.tags) continue
    const [sessionId, provider, terminalId, commandId] = origin.tags
    fact.tagsRead = true
    fact.sessionId = sessionId ?? fact.sessionId
    fact.provider = launchProvider(provider) ?? fact.provider
    fact.terminalId = terminalId ?? fact.terminalId
    fact.commandId = commandId
  }
}

function launchProvider(tag: string | null | undefined): LaunchProvider | undefined {
  if (tag === 'codex' || tag === 'claude-code') return tag
}

function inheritProcessTags(facts: Map<number, ProcessFacts>, pids: number[]): void {
  for (const pid of pids) {
    const fact = facts.get(pid)
    if (!fact || (fact.terminalId || (fact.sessionId && fact.provider))) continue
    const seen = new Set<number>([pid])
    let parent = facts.get(fact.parentPid)
    while (parent && !seen.has(parent.pid)) {
      seen.add(parent.pid)
      fact.provider ??= parent.provider
      if (!fact.sessionId && !fact.terminalId && (parent.sessionId || parent.terminalId)) {
        fact.sessionId = parent.sessionId
        fact.terminalId = parent.terminalId
        fact.launchDirectory = parent.launchDirectory
      }
      if (fact.terminalId || (fact.sessionId && fact.provider)) break
      parent = facts.get(parent.parentPid)
    }
  }
}

export async function workingDirectories(pids: number[]): Promise<Map<number, string>> {
  const directories = new Map<number, string>()
  if (process.platform === 'linux') {
    await Promise.all(pids.map(async (pid) => { const cwd = await readlink(`/proc/${pid}/cwd`).catch(() => null); if (cwd) directories.set(pid, cwd) }))
  } else if (process.platform !== 'win32' && pids.length) {
    const output = await runAsync('lsof', ['-a', '-p', pids.join(','), '-d', 'cwd', '-Fpn'], process.cwd(), { timeout: 5000 }).catch(() => '')
    let pid = 0
    for (const line of output.split('\n')) {
      if (line[0] === 'p') pid = Number(line.slice(1))
      if (line[0] === 'n' && pid) directories.set(pid, line.slice(1))
    }
  }
  return directories
}
