import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { StringDecoder } from 'node:string_decoder'
import type { CliEnvironment } from './cli-home'
import type { PtySession } from './cli-login'
import { WINDOWS_PTY_DRIVER } from './windows-pty-driver'


export interface PtyStart {
  binary: string
  args: readonly string[]
  env: CliEnvironment
  cwd: string
  onOutput(text: string): void
}

export interface PtyDeps {
  platform: string
  driverDirectory: string
}

const STOP_GRACE_MS = 2000
const WINDOWS_DRIVER_FILE = 'pty-driver.ps1'
const EXIT_NOTE = /(?:SOLUSPTY|TWGPTY) exit=(\d+)/

const MACOS_LINE = 'cat | { /usr/bin/script -q /dev/null "$@"; echo "SOLUSPTY exit=$?" >&2; kill -TERM 0; }'
const LINUX_LINE = 'cat | { script -qefc "$1" /dev/null; echo "SOLUSPTY exit=$?" >&2; kill -TERM 0; }'

function shellQuoted(argument: string): string {
  return `'${argument.replaceAll('\'', '\'\\\'\'')}'`
}

function shellCommand(platform: string, start: PtyStart): string[] {
  if (platform === 'darwin') return ['-c', MACOS_LINE, 'sh', start.binary, ...start.args]
  return ['-c', LINUX_LINE, 'sh', [start.binary, ...start.args].map(shellQuoted).join(' ')]
}

function windowsCommand(driver: string, start: PtyStart): string[] {
  const args = Buffer.from(JSON.stringify(start.args), 'utf8').toString('base64')
  return ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', driver, '-Exe', start.binary, '-Cols', '200', '-Rows', '50', '-ArgsB64', args]
}

function powershellPath(env: CliEnvironment): string {
  return join(env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
}

function plainTerminal(env: CliEnvironment): CliEnvironment {
  return { ...env, TERM: 'dumb', NO_COLOR: '1' }
}

export async function preparePty(deps: PtyDeps): Promise<void> {
  if (deps.platform !== 'win32') return
  const path = join(deps.driverDirectory, WINDOWS_DRIVER_FILE)
  const current = await readFile(path, 'utf8').catch(() => null)
  if (current !== WINDOWS_PTY_DRIVER) await writeFile(path, WINDOWS_PTY_DRIVER, 'utf8')
}

function sessionOf(child: ChildProcessWithoutNullStreams, onOutput: (text: string) => void, stopAll: (signal: 'SIGTERM' | 'SIGKILL') => void): PtySession {
  const decoder = new StringDecoder('utf8')
  let notes = ''
  child.stdout.on('data', (chunk: Buffer) => onOutput(decoder.write(chunk)))
  child.stderr.on('data', (chunk: Buffer) => { notes = (notes + chunk.toString('utf8')).slice(-1024) })
  child.stdin.on('error', () => undefined)
  let stopped = false
  const ended = new Promise<number | null>((resolve) => {
    child.once('error', () => resolve(null))
    child.once('close', (exitCode) => {
      if (stopped) return resolve(null)
      const reported = EXIT_NOTE.exec(notes)?.[1]
      resolve(reported === undefined ? exitCode : Number(reported))
    })
  })
  return {
    ended,
    write(keys) {
      if (child.stdin.writable) child.stdin.write(keys)
    },
    stop() {
      if (stopped) return
      stopped = true
      child.stdin.end()
      stopAll('SIGTERM')
      const kill = setTimeout(() => stopAll('SIGKILL'), STOP_GRACE_MS)
      void ended.then(() => clearTimeout(kill))
    },
  }
}

export function startInPty(start: PtyStart, deps: PtyDeps): PtySession {
  if (deps.platform === 'win32') {
    const driver = join(deps.driverDirectory, WINDOWS_DRIVER_FILE)
    const child = spawn(powershellPath(start.env), windowsCommand(driver, start), { cwd: start.cwd, env: start.env, shell: false, windowsHide: true })
    return sessionOf(child, start.onOutput, (signal) => { child.kill(signal) })
  }
  const child = spawn('/bin/sh', shellCommand(deps.platform, start), { cwd: start.cwd, env: plainTerminal(start.env), shell: false, detached: true })
  return sessionOf(child, start.onOutput, (signal) => {
    if (child.pid === undefined) return
    try {
      process.kill(-child.pid, signal)
    } catch {
    }
  })
}
