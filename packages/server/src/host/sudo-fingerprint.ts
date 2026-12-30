import { execFile } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { userInfo } from 'node:os'
import { basename, isAbsolute, join } from 'node:path'
import { promisify } from 'node:util'
import { launchProcess } from '../cli-env'
import { createLogger } from '../logger'

const log = createLogger('main', 'sudo-fingerprint.ts')

const execFileAsync = promisify(execFile)

const PAM_FOLDERS = ['/etc/pam.d', '/usr/lib/pam.d', '/usr/etc/pam.d']
const PAM_AUTH_LINE = /^-?auth\s+(\[[^\]]*\]|\S+)\s+(\S+)/i
const ENROLLED_FINGER = /^\s*-\s*#\d+:/m

async function readPamService(service: string): Promise<string | null> {
  for (const path of isAbsolute(service) ? [service] : PAM_FOLDERS.map((folder) => join(folder, service))) {
    try {
      return await readFile(path, 'utf8')
    } catch {
    }
  }
  return null
}

/** The auth modules of a PAM service in the order that PAM runs them, with its includes in place. */
async function authModules(service: string, parents: readonly string[] = []): Promise<string[]> {
  if (parents.includes(service)) return []
  const text = await readPamService(service)
  const modules: string[] = []
  for (const raw of (text ?? '').replaceAll('\\\n', ' ').split('\n')) {
    const line = raw.replace(/#.*/, '').trim()
    const [, control, target] = PAM_AUTH_LINE.exec(line) ?? []
    const included = /^@include\s+(\S+)/.exec(line)?.[1] ?? (/^(?:include|substack)$/i.test(control ?? '') ? target : undefined)
    if (included) modules.push(...await authModules(included, [...parents, service]))
    else if (target) modules.push(basename(target))
  }
  return modules
}

/** A reader set after the password module is a fallback for an empty password, so a command that has the password skips it. */
async function sudoAsksReaderFirst(): Promise<boolean> {
  const modules = await authModules('sudo')
  const reader = modules.indexOf('pam_fprintd.so')
  const password = modules.indexOf('pam_unix.so')
  return reader !== -1 && (password === -1 || reader < password)
}

/**
 * Whether sudo on this host waits for a finger before it reads a password from stdin.
 * Call it in the acting scope of the host's own login. A check that fails answers no,
 * because a wrong notice asks for a touch that nothing reads.
 */
export async function sudoWaitsForFinger(): Promise<boolean> {
  if (process.platform !== 'linux') return false
  try {
    if (!await sudoAsksReaderFirst()) return false
    const run = launchProcess('fprintd-list', [userInfo().username], { LC_ALL: 'C' })
    const { stdout } = await execFileAsync(run.file, run.args, { env: run.env, timeout: 5_000 })
    return ENROLLED_FINGER.test(stdout)
  } catch (error) {
    log.info('fingerprint_reader_unavailable', { error: error instanceof Error ? error.message : String(error) })
    return false
  }
}
