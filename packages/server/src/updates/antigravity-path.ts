import { execFile } from 'node:child_process'
import { accessSync, closeSync, constants, openSync, readSync, realpathSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { promisify } from 'node:util'
import { compareVersions } from '@solus/contracts/version'
import { hostCliEnv, startableCommand } from '../cli-env'
import { readExecutableVersion } from './provider-versions'

const run = promisify(execFile)
export const ANTIGRAVITY_MINIMUM_VERSION = '1.5.1'
let probe: { key: string; compatible: boolean; pending: Promise<void>; expires: number } | undefined

function fingerprint(binary: string): string | null {
  try {
    const stat = statSync(binary)
    return JSON.stringify([binary, stat.dev, stat.ino, stat.size, stat.ctimeMs, process.env.PATH])
  } catch { return null }
}

export function readAntigravityCliVersion(binary: string, timeout = 5000): Promise<string | null> {
  return readExecutableVersion(binary, hostCliEnv({ AGY_CLI_DISABLE_AUTO_UPDATE: 'true' }), timeout)
}

export function compatibleAntigravityPath(existing: string): boolean {
  return probe?.compatible === true && probe.key === fingerprint(existing)
}

export function selectAntigravityPath(existing: string | null, managed: string | null): string | null {
  if (!existing || !managed) return existing ?? managed
  return compatibleAntigravityPath(existing) ? existing : managed
}

export async function probeAntigravityPath(existing: string | null): Promise<void> {
  if (!existing) return
  const key = fingerprint(existing)
  if (!key) return
  if (probe?.key === key && probe.expires > Date.now()) return probe.pending
  const entry = { key, compatible: false, pending: Promise.resolve(), expires: Infinity }
  probe = entry
  entry.pending = (async () => {
    try {
      const version = await readAntigravityCliVersion(existing)
      if (!version || compareVersions(version, ANTIGRAVITY_MINIMUM_VERSION) < 0) return
      const env = hostCliEnv({ AGY_CLI_DISABLE_AUTO_UPDATE: 'true' })
      const command = startableCommand(existing, env)
      await run(command.file, [...command.args, 'acp', '--help'], { env, timeout: 5000, maxBuffer: 65536, windowsHide: true })
      entry.compatible = true
    } catch {
      entry.compatible = false
    } finally {
      entry.expires = Date.now() + (entry.compatible ? 300000 : 30000)
    }
  })()
  await entry.pending
}

export function standaloneAntigravity(real: string): boolean {
  try {
    const expected = process.platform === 'win32'
      ? join(realpathSync(process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local')), 'agy', 'bin', 'agy.exe')
      : join(realpathSync(homedir()), '.local', 'bin', 'agy')
    if (process.platform === 'win32' ? expected.toLowerCase() !== real.toLowerCase() : expected !== real) return false
    accessSync(real, constants.X_OK | constants.W_OK)
    accessSync(dirname(real), constants.W_OK)
    const fd = openSync(real, 'r')
    try {
      const header = Buffer.alloc(4)
      if (readSync(fd, header, 0, 4, 0) !== 4) return false
      if (process.platform === 'win32') return header.readUInt16BE() === 0x4d5a
      if (process.platform === 'linux') return header.readUInt32BE() === 0x7f454c46
      return [0xfeedfacf, 0xcffaedfe, 0xcafebabe, 0xcafebabf].includes(header.readUInt32BE())
    } finally { closeSync(fd) }
  } catch { return false }
}

export async function updateStandaloneAntigravity(path: string): Promise<void> {
  const env = hostCliEnv()
  for (const name of Object.keys(env)) {
    if (name.toUpperCase() === 'AGY_CLI_DISABLE_AUTO_UPDATE') delete env[name]
  }
  const deadline = AbortSignal.timeout(120000)
  try {
    const update = run(path, ['update'], { env, signal: deadline, maxBuffer: 1024 * 1024, windowsHide: true })
    update.child.stdin?.end()
    await update
  } catch (error) {
    if (deadline.aborted) throw new Error('The Antigravity update timed out.')
    const detail = error instanceof Error ? error.message.slice(-1500) : String(error)
    throw new Error(`Antigravity could not update the PATH installation. ${detail}`)
  } finally { probe = undefined }
}
