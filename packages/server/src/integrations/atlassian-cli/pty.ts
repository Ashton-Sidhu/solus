import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { StringDecoder } from 'node:string_decoder'
import type { CliEnvironment } from './cli-home'
import type { PtySession } from './cli-login'
import { WINDOWS_PTY_DRIVER } from './windows-pty-driver'

/**
 * Starts a program in a pseudo-terminal with plain pipes on the outside, with
 * no native module (docs/plans/atlassian-cli-server.md §8 decision 1). macOS
 * and Linux have `script(1)`; Windows gets a PowerShell script that calls its
 * pseudo-console API. Only `twg login` needs this: the CLI refuses to sign in
 * without a terminal, and on Windows it hangs with no output.
 *
 * Both ways report the program's exit code on standard error
 * (`… exit=<code>`), and the program's screen is all on standard output.
 */

export interface PtyStart {
  binary: string
  args: readonly string[]
  env: CliEnvironment
  cwd: string
  /** Each piece of the screen, as UTF-8 text with the terminal's control sequences. */
  onOutput(text: string): void
}

export interface PtyDeps {
  platform: string
  /** Where the Windows script is written: the host's `atlassian-cli` data folder. */
  driverDirectory: string
}

/** How long a stopped program gets to end before its processes are killed. */
const STOP_GRACE_MS = 2000
const WINDOWS_DRIVER_FILE = 'pty-driver.ps1'
const EXIT_NOTE = /(?:SOLUSPTY|TWGPTY) exit=(\d+)/

/**
 * macOS `script(1)` takes its input only from a terminal or a real pipe, and
 * Node gives a child a socket. So a shell puts `cat` and a pipe between them.
 * `script` then ends first: the line reports its exit code and ends its own
 * process group, because `cat` would wait for input for ever. The program and
 * its arguments are the shell's parameters, never part of the line.
 */
const MACOS_LINE = 'cat | { /usr/bin/script -q /dev/null "$@"; echo "SOLUSPTY exit=$?" >&2; kill -TERM 0; }'
/** util-linux `script` takes its command as one shell line, which is the first parameter here. */
const LINUX_LINE = 'cat | { script -qefc "$1" /dev/null; echo "SOLUSPTY exit=$?" >&2; kill -TERM 0; }'

/** One argument as a POSIX shell reads it back unchanged. */
function shellQuoted(argument: string): string {
  return `'${argument.replaceAll('\'', '\'\\\'\'')}'`
}

function shellCommand(platform: string, start: PtyStart): string[] {
  if (platform === 'darwin') return ['-c', MACOS_LINE, 'sh', start.binary, ...start.args]
  return ['-c', LINUX_LINE, 'sh', [start.binary, ...start.args].map(shellQuoted).join(' ')]
}

function windowsCommand(driver: string, start: PtyStart): string[] {
  // The arguments go as base64 JSON, so one that starts with "-" is not read as a parameter of the script.
  const args = Buffer.from(JSON.stringify(start.args), 'utf8').toString('base64')
  return ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', driver, '-Exe', start.binary, '-Cols', '200', '-Rows', '50', '-ArgsB64', args]
}

function powershellPath(env: CliEnvironment): string {
  return join(env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
}

/** A plain terminal for `script(1)`: the CLI then writes its screen with no colour, as in the test of §11. */
function plainTerminal(env: CliEnvironment): CliEnvironment {
  return { ...env, TERM: 'dumb', NO_COLOR: '1' }
}

/**
 * What a pseudo-terminal needs on this host before the first start: on
 * Windows, the script in the data directory, written unless that text is
 * there already.
 */
export async function preparePty(deps: PtyDeps): Promise<void> {
  if (deps.platform !== 'win32') return
  const path = join(deps.driverDirectory, WINDOWS_DRIVER_FILE)
  const current = await readFile(path, 'utf8').catch(() => null)
  if (current !== WINDOWS_PTY_DRIVER) await writeFile(path, WINDOWS_PTY_DRIVER, 'utf8')
}

/** `stopAll` ends every process the start made, through the handle or the process group of the child this module spawned. */
function sessionOf(child: ChildProcessWithoutNullStreams, onOutput: (text: string) => void, stopAll: (signal: 'SIGTERM' | 'SIGKILL') => void): PtySession {
  const decoder = new StringDecoder('utf8')
  let notes = ''
  child.stdout.on('data', (chunk: Buffer) => onOutput(decoder.write(chunk)))
  child.stderr.on('data', (chunk: Buffer) => { notes = (notes + chunk.toString('utf8')).slice(-1024) })
  // The program can end while a key is on its way to it.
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
      // The end of input ends the program under the Windows script.
      child.stdin.end()
      stopAll('SIGTERM')
      const kill = setTimeout(() => stopAll('SIGKILL'), STOP_GRACE_MS)
      void ended.then(() => clearTimeout(kill))
    },
  }
}

/** Starts the program, after `preparePty`. A program that cannot start ends at once with no exit code. */
export function startInPty(start: PtyStart, deps: PtyDeps): PtySession {
  if (deps.platform === 'win32') {
    const driver = join(deps.driverDirectory, WINDOWS_DRIVER_FILE)
    const child = spawn(powershellPath(start.env), windowsCommand(driver, start), { cwd: start.cwd, env: start.env, shell: false, windowsHide: true })
    return sessionOf(child, start.onOutput, (signal) => { child.kill(signal) })
  }
  // A process group of its own: the line ends the group when the program ends, and a stop ends the group.
  const child = spawn('/bin/sh', shellCommand(deps.platform, start), { cwd: start.cwd, env: plainTerminal(start.env), shell: false, detached: true })
  return sessionOf(child, start.onOutput, (signal) => {
    if (child.pid === undefined) return
    try {
      process.kill(-child.pid, signal)
    } catch {
      // The group ended by itself.
    }
  })
}
