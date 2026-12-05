import { spawn } from 'node:child_process'
import { delimiter, join } from 'node:path'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { resolveHomePath } from '../platform/paths'
import { withBareRepositoryGuard } from '../git/bare-repository-guard'

export interface DeviceCommandResult {
  code: number
  stdout: string
  stderr: string
}

export interface DeviceCommandOptions {
  timeoutMs?: number
  stdin?: string
  env?: NodeJS.ProcessEnv
  cwd?: string
  onOutput?: (line: string) => void
}

export type DeviceCommandRunner = (
  command: string,
  args: readonly string[],
  options?: DeviceCommandOptions,
) => Promise<DeviceCommandResult>

const MAX_OUTPUT_CHARS = 512 * 1024

export const runDeviceCommand: DeviceCommandRunner = (command, args, options = {}) =>
  new Promise((resolve) => {
    let stdout = ''
    let stderr = ''
    let settled = false
    const finish = (result: DeviceCommandResult) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve(result)
    }
    const child = spawn(command, withBareRepositoryGuard(command, args), {
      cwd: resolveHomePath(options.cwd ?? homedir()),
      env: options.env ?? process.env,
      stdio: [options.stdin === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'],
      shell: false,
    })
    const timer = setTimeout(() => {
      child.kill('SIGKILL')
      finish({ code: 124, stdout, stderr: `${stderr}\ntimed out` })
    }, options.timeoutMs ?? 20_000)
    const stdoutLines = options.onOutput ? outputLines(options.onOutput) : null
    const stderrLines = options.onOutput ? outputLines(options.onOutput) : null
    child.stdout?.on('data', (chunk: Buffer) => {
      const text = chunk.toString()
      if (stdout.length < MAX_OUTPUT_CHARS) stdout += text
      stdoutLines?.(text)
    })
    child.stderr?.on('data', (chunk: Buffer) => {
      const text = chunk.toString()
      if (stderr.length < MAX_OUTPUT_CHARS) stderr += text
      stderrLines?.(text)
    })
    child.once('error', (error) => finish({ code: 127, stdout, stderr: error.message }))
    child.once('close', (code) => finish({ code: code ?? 1, stdout, stderr }))
    if (options.stdin !== undefined) child.stdin?.end(options.stdin)
  })

export function outputLines(onLine: (line: string) => void): (text: string) => void {
  let pending = ''
  return (text) => {
    const parts = (pending + text).split(/\r\n|\r|\n/)
    pending = parts.pop() ?? ''
    for (const part of parts) onLine(part)
  }
}

const MIN_NODE: readonly [number, number] = [22, 12]

export function nodeVersionSupported(version: string): boolean {
  const match = /^v?(\d+)\.(\d+)/.exec(version.trim())
  if (!match) return false
  const major = Number(match[1])
  const minor = Number(match[2])
  return major > MIN_NODE[0] || (major === MIN_NODE[0] && minor >= MIN_NODE[1])
}

export async function resolveNodeRuntime(
  env: NodeJS.ProcessEnv,
  run: DeviceCommandRunner,
): Promise<{ nodePath: string; version: string } | { error: string }> {
  const candidates = [
    ...(env.PATH ?? '').split(delimiter).filter(Boolean).map((dir) => join(dir, 'node')),
    '/opt/homebrew/bin/node',
    '/usr/local/bin/node',
    '/usr/bin/node',
  ]
  const seen = new Set<string>()
  let found: string | null = null
  for (const candidate of candidates) {
    if (seen.has(candidate) || !existsSync(candidate)) continue
    seen.add(candidate)
    const result = await run(candidate, ['--version'], { timeoutMs: 5_000, env })
    if (result.code !== 0) continue
    const version = result.stdout.trim()
    if (nodeVersionSupported(version)) return { nodePath: candidate, version }
    found ??= version
  }
  return {
    error: found
      ? `Device support needs Node.js 22.12 or newer; found ${found}.`
      : 'Device support needs Node.js 22.12 or newer on this host. Install Node.js and try again.',
  }
}

export function boundedDetail(text: string, max = 300): string {
  const line = text.split('\n').map((part) => part.trim()).find(Boolean) ?? ''
  return line.length > max ? `${line.slice(0, max - 1)}…` : line
}
