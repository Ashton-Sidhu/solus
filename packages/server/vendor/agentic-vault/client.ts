import { execFile } from 'node:child_process'
import { isAbsolute, join } from 'node:path'
import { createHash } from 'node:crypto'
import { constants, type Stats } from 'node:fs'
import { lstat, open, realpath } from 'node:fs/promises'
import { request } from 'node:http'

export interface VaultClientOptions {
  binary?: string
  directory: string
  clientFile: string
}

const statuses = ['ok', 'approved', 'pending', 'denied', 'failed', 'unavailable', 'timeout', 'cancelled'] as const

export type PermissionMode = 'ask' | '15m' | 'always' | 'revoke'

export interface Permission {
  route: string
  mode: 'ask' | 'once' | 'timed' | 'always'
  expiresAt?: number
  askEveryTime?: boolean
  pendingChange?: { requestId: string; mode: PermissionMode; expiresAt: number }
}

export type VaultOperation =
  | { action: 'list' | 'permissions' }
  | { action: 'request' | 'http'; route: string }
  | { action: 'request_permission'; route: string; mode: PermissionMode }
  | { action: 'cancel_permission_request'; requestId: string }

export interface VaultResult {
  permissions?: Permission[]
  requestId?: string
  version: 1
  status: typeof statuses[number]
  routes?: string[]
  code?: number
  body?: string
  redacted?: boolean
  truncated?: boolean
}

export interface JobResult extends VaultResult {
  stdout: string
  stderr: string
  exitCode: number
  elapsedMs: number
}

function checkRoute(route: string): string {
  if (route.length > 2048 || route.split('/').some(part => !/^[a-zA-Z0-9._-]{1,128}$/.test(part) || part === '.' || part === '..')) throw new Error('Invalid vault route')
  return route
}

function parse(text: string): VaultResult {
  let result: VaultResult
  try {
    result = JSON.parse(text)
  } catch {
    throw new Error('Invalid vault response')
  }
  if (result?.version !== 1 || !statuses.includes(result.status)) throw new Error('Incompatible vault version or status')
  if (result.routes !== undefined) {
    if (!Array.isArray(result.routes) || result.routes.length > 4096 || result.routes.some(route => typeof route !== 'string')) throw new Error('Invalid routes')
    result.routes.forEach(checkRoute)
  }
  if (result.requestId !== undefined && !validId(result.requestId)) throw new Error('Invalid request ID')
  if (result.permissions !== undefined) {
    if (!Array.isArray(result.permissions) || result.permissions.length > 4096) throw new Error('Invalid permissions')
    for (const entry of result.permissions) {
      const change = entry?.pendingChange
      if (!entry || Object.keys(entry).some(key => !['route', 'mode', 'expiresAt', 'askEveryTime', 'pendingChange'].includes(key)) ||
          typeof entry.route !== 'string' || !['once', 'ask', 'timed', 'always'].includes(entry.mode) ||
          entry.askEveryTime !== undefined && typeof entry.askEveryTime !== 'boolean' ||
          entry.expiresAt !== undefined && !Number.isSafeInteger(entry.expiresAt) ||
          change !== undefined && (!change || Object.keys(change).some(key => !['requestId', 'mode', 'expiresAt'].includes(key)) || !validId(change.requestId) || !Number.isSafeInteger(change.expiresAt) ||
            !['ask', '15m', 'always', 'revoke'].includes(change.mode))) throw new Error('Invalid permission')
      checkRoute(entry.route)
    }
  }
  if (result.code !== undefined && (!Number.isInteger(result.code) || result.code < 100 || result.code > 599)) throw new Error('Invalid HTTP code')
  if (result.body !== undefined && (typeof result.body !== 'string' || result.body.length > 65536)) throw new Error('Invalid HTTP response')
  for (const flag of [result.redacted, result.truncated]) {
    if (flag !== undefined && typeof flag !== 'boolean') throw new Error('Invalid output flags')
  }
  return result
}

function validId(value: string): boolean {
  return typeof value === 'string' && /^[A-Z2-7]{26,52}$/.test(value)
}

export interface ClientContext {
  provider: string
  cwd: string
  projectId?: string | null
}

export async function clientDirectory(directory: string) {
  const dir = join(directory, 'clients')
  const info = await lstat(dir)
  if (!info.isDirectory() || info.uid !== process.getuid?.() || (info.mode & 0o077)) throw new Error('Unsafe vault client directory')
  return dir
}

export async function clientPath(directory: string, context: ClientContext): Promise<string> {
  const { provider, projectId, cwd } = context
  if (!isAbsolute(directory) || !provider || provider.includes('\0') || projectId?.includes('\0')) throw new Error('Invalid vault context')
  const dir = await clientDirectory(directory)
  function pathFor(subject: string): string {
    const id = createHash('sha256').update(subject).update('\0').update(provider).digest('hex')
    return join(dir, id)
  }
  if (projectId) {
    const path = pathFor('project\0' + projectId)
    try {
      await lstat(path)
      return path
    } catch (error) {
      if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) throw error
    }
  }
  if (!isAbsolute(cwd)) throw new Error('Use an absolute folder')
  return pathFor(await realpath(cwd))
}

function checkClient(info: Stats) {
  if (!info.isFile() || info.size !== 32 || (info.mode & 0o077) !== 0 || info.uid !== process.getuid?.()) throw new Error('Vault client unavailable')
}

export async function validateClientFile(path: string) {
  checkClient(await lstat(path))
}

async function clientKey(path: string): Promise<Buffer> {
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    checkClient(await file.stat())
    const key = await file.readFile()
    if (key.length === 32) return key
    key.fill(0)
    throw new Error('Invalid vault client')
  } finally {
    await file.close()
  }
}

export class VaultClient {
  readonly #options: VaultClientOptions

  constructor(options: VaultClientOptions) {
    if (!isAbsolute(options.directory) || !isAbsolute(options.clientFile) || options.binary !== undefined && !isAbsolute(options.binary)) throw new Error('Use absolute vault paths')
    this.#options = { ...options }
  }

  async call(operation: VaultOperation, signal?: AbortSignal): Promise<VaultResult> {
    signal?.throwIfAborted()
    const { directory, clientFile } = this.#options
    if (!['list', 'request', 'http', 'permissions', 'request_permission', 'cancel_permission_request'].includes(operation.action)) throw new Error('Invalid operation')
    if (operation.action === 'request_permission' && !['ask', '15m', 'always', 'revoke'].includes(operation.mode)) throw new Error('Invalid permission mode')
    const payload = { version: 1, action: operation.action,
      route: 'route' in operation ? checkRoute(operation.route) : undefined,
      mode: operation.action === 'request_permission' ? operation.mode : undefined,
      requestId: operation.action === 'cancel_permission_request' ? operation.requestId : undefined }
    if (payload.requestId !== undefined && !validId(payload.requestId)) throw new Error('Invalid request ID')
    const key = await clientKey(clientFile)
    try {
      const text = await new Promise<string>((resolve, reject) => {
        const deadline = AbortSignal.timeout(25_000)
        const req = request({
          socketPath: join(directory, 'agent.sock'), path: '/v1/agent', method: 'POST', agent: false,
          signal: signal ? AbortSignal.any([signal, deadline]) : deadline,
          headers: { Host: 'vault.local', Authorization: 'Bearer ' + key.toString('base64url'), 'Content-Type': 'application/json' },
        }, res => {
          if (res.statusCode !== 200) {
            res.destroy()
            reject(new Error('Vault refused the operation'))
            return
          }
          let body = ''
          res.setEncoding('utf8')
          res.on('data', (chunk: string) => {
            body += chunk
            if (body.length > 512 * 1024) res.destroy(new Error('Vault response too large'))
          })
          res.on('error', reject)
          res.on('end', () => resolve(body))
        })
        req.on('error', reject)
        req.end(JSON.stringify(payload))
      })
      const result = parse(text)
      if (Object.keys(result).some(k => !['version', 'status', 'routes', 'code', 'body', 'redacted', 'truncated', 'requestId', 'permissions'].includes(k))) {
        throw new Error('Unexpected vault response')
      }
      return result
    } finally {
      key.fill(0)
    }
  }

  permissions(signal?: AbortSignal) {
    return this.call({ action: 'permissions' }, signal)
  }

  requestPermission(route: string, mode: PermissionMode, signal?: AbortSignal) {
    return this.call({ action: 'request_permission', route, mode }, signal)
  }

  cancelPermissionRequest(requestId: string, signal?: AbortSignal) {
    return this.call({ action: 'cancel_permission_request', requestId }, signal)
  }

  #job(args: string[], signal?: AbortSignal): Promise<VaultResult> {
    const { binary, directory, clientFile } = this.#options
    if (!binary) throw new Error('Set the vault binary to run a job')
    return new Promise((resolve, reject) => {
      execFile(binary, ['--dir', directory, '--client-file', clientFile, ...args],
        { timeout: 70_000, signal, maxBuffer: 1024 * 1024, encoding: 'utf8' },
        (err, stdout) => {
          if (err) return reject(new Error(signal?.aborted ? 'Vault operation cancelled' : 'Vault command failed'))
          try { resolve(parse(stdout)) } catch (error) { reject(error) }
        })
    })
  }

  async list(signal?: AbortSignal): Promise<string[]> {
    const result = await this.call({ action: 'list' }, signal)
    if (result.status !== 'ok') throw new Error(result.status)
    return result.routes ?? []
  }

  request(route: string, signal?: AbortSignal) {
    return this.call({ action: 'request', route }, signal)
  }

  http(route: string, signal?: AbortSignal) {
    return this.call({ action: 'http', route }, signal)
  }

  async run(route: string, argv: readonly string[], signal?: AbortSignal): Promise<JobResult> {
    if (!argv.length || !argv[0] || argv.some(arg => typeof arg !== 'string' || arg.includes('\0'))) throw new Error('Invalid command')
    const result = await this.#job(['run', '--profile', checkRoute(route), '--', ...argv], signal)
    if (!('stdout' in result) || typeof result.stdout !== 'string' ||
        !('stderr' in result) || typeof result.stderr !== 'string' ||
        !('exitCode' in result) || typeof result.exitCode !== 'number' || !Number.isInteger(result.exitCode) ||
        !('elapsedMs' in result) || typeof result.elapsedMs !== 'number' || !Number.isSafeInteger(result.elapsedMs)) {
      throw new Error('Invalid job response')
    }
    return { ...result, stdout: result.stdout, stderr: result.stderr, exitCode: result.exitCode, elapsedMs: result.elapsedMs }
  }
}
