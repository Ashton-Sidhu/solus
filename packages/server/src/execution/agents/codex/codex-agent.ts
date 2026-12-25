import { EventEmitter } from 'events'
import { spawn, type ChildProcessWithoutNullStreams } from 'child_process'
import { join } from 'node:path'
import { findOnPath, hostCliEnv, warmCliPath, type LaunchOptions, launchedProcess } from '../../../cli-env'
import { solusPluginsDir } from '../plugins'
import { createLogger } from '../../../logger'
import { trackAgentProcess } from '../../../host/agent-memory'
import type {
  CodexResponseFor,
  CodexClientParams,
  CodexTypedMethod,
  JsonRpcId,
  JsonRpcMessage,
  JsonRpcResponse,
} from './codex-protocol'
import { CodexSkills } from './codex-skills'
import type { InitializeResponse } from './generated/InitializeResponse'

const log = createLogger('CodexAppServerClient', 'codex-agent.ts')
const REQUEST_TIMEOUT_MS = 120_000

const EXIT_STATUS_GRACE_MS = 250
const KILL_GRACE_MS = 5000
export const MIN_CODEX_VERSION = '0.159.0'

interface PendingRequest {
  resolve: (value: any) => void
  reject: (error: Error) => void
  timer: ReturnType<typeof setTimeout>
}

type JsonRpcResult = JsonRpcResponse['result']
type JsonRpcErrorData = NonNullable<JsonRpcResponse['error']>['data']

export class CodexRpcError extends Error {
  constructor(
    message: string,
    readonly code: number,
    readonly data?: JsonRpcErrorData,
  ) {
    super(message)
    this.name = 'CodexRpcError'
  }
}

export class CodexAppServerClient extends EventEmitter {
  private proc: ChildProcessWithoutNullStreams | null = null
  private buffer = ''
  private nextId = 1
  private pending = new Map<JsonRpcId, PendingRequest>()
  private startPromise: Promise<void> | null = null
  private didRestart = false
  private stopped = false
  private requests = 0
  private updateBarrier: Promise<void> | null = null
  private appServerVersion: string | undefined
  readonly skills = new CodexSkills(this)


  constructor(private readonly options: { codexHome?: string; launch?: LaunchOptions; binaryPath?: string; launchArgs?: string[] } = {}) {
    super()
  }

  get codexHome(): string | undefined {
    return this.options.codexHome
  }

  get version(): string | undefined {
    return this.appServerVersion
  }

  get hasStarted(): boolean {
    return !!this.proc || !!this.startPromise
  }

  get usesHostBinary(): boolean {
    return !this.options.launch?.user && (!this.options.binaryPath || this.options.binaryPath === 'codex')
  }

  get canStopForUpdate(): boolean {
    return !this.startPromise && this.requests === 0
  }

  pauseRequestsForUpdate(barrier: Promise<void> | null): void {
    this.updateBarrier = barrier
  }

  async request<M extends CodexTypedMethod>(method: M, params?: CodexClientParams<M>, timeoutMs?: number): Promise<CodexResponseFor<M>>
  async request<T = any, Params = never>(method: string, params?: Params, timeoutMs?: number): Promise<T>
  async request<T = any, Params = never>(method: string, params?: Params, timeoutMs = REQUEST_TIMEOUT_MS): Promise<T> {
    while (this.updateBarrier) await this.updateBarrier
    this.requests++
    try {
      await this.ensureStarted()
      return await this._send<T, Params>(method, params, timeoutMs)
    } finally {
      this.requests--
    }
  }

  private _send<T = any, Params = never>(method: string, params?: Params, timeoutMs = REQUEST_TIMEOUT_MS): Promise<T> {
    const proc = this.proc
    if (!proc || proc.killed || !proc.stdin.writable) throw new Error('Codex app-server is not running')

    const id = this.nextId++
    const payload = { jsonrpc: '2.0', id, method }
    if (params !== undefined) Object.assign(payload, { params })

    const promise = new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        reject(new Error(`Codex app-server request timed out: ${method}`))
      }, timeoutMs)
      this.pending.set(id, { resolve, reject, timer })
    })

    proc.stdin.write(`${JSON.stringify(payload)}\n`)
    return promise
  }

  respond(id: JsonRpcId, result: JsonRpcResult): void {
    const proc = this.proc
    if (!proc || proc.killed || !proc.stdin.writable) return
    proc.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, result })}\n`)
  }

  async ensureStarted(): Promise<void> {
    if (this.startPromise) return this.startPromise
    if (this.proc && !this.proc.killed) return

    this.startPromise = this.start()
      .finally(() => { this.startPromise = null })
    return this.startPromise
  }

  shutdown(): void {
    this.stopped = true
    this.rejectAll(new Error('Codex app-server stopped'))
    if (this.proc) stopProcess(this.proc)
    this.proc = null
  }

  async restartForUpdate(expectedVersion: string | null, signal: AbortSignal): Promise<void> {
    signal.throwIfAborted()
    await this.stopForUpdate()
    this.didRestart = false
    try {
      await this.start(expectedVersion, signal)
    } catch (error) {
      await this.stopForUpdate()
      throw error
    }
  }

  async stopForUpdate(): Promise<void> {
    const proc = this.proc
    if (!proc) return
    this.stopped = true
    await new Promise<void>((resolve, reject) => {
      const stop = setTimeout(() => stopProcess(proc), KILL_GRACE_MS)
      const deadline = setTimeout(() => {
        proc.off('close', closed)
        reject(new Error('The Codex process did not stop.'))
      }, 2 * KILL_GRACE_MS + 1000)
      const closed = () => { clearTimeout(stop); clearTimeout(deadline); resolve() }
      proc.once('close', closed)
      proc.stdin.end()
    })
  }

  private async start(expectedVersion?: string | null, signal?: AbortSignal): Promise<void> {
    this.stopped = false
    this.skills.reset()
    const isUpdateStart = expectedVersion !== undefined
    const codexHome = this.options.codexHome
    if (codexHome && !this.options.launch) throw new Error('A Codex seat started without its member environment.')
    if (!this.options.binaryPath && !findOnPath('codex', await warmCliPath())) {
      throw new Error('Codex was not found on this host. Install it through Solus setup, then try again.')
    }
    signal?.throwIfAborted()
    const memberLaunch = codexHome ? this.options.launch : undefined
    const launch: LaunchOptions = memberLaunch
      ? memberLaunch.user ? memberLaunch : { ...memberLaunch, env: { ...memberLaunch.env, CODEX_HOME: codexHome } }
      : { env: hostCliEnv() }
    const run = launchedProcess(this.options.launch ?? launch, this.options.binaryPath ?? 'codex', [
      'app-server',
      '-c',
      'thread_unload_delay_secs=0',
      '--listen',
      'stdio://',
      '--enable',
      'default_mode_request_user_input',
      ...(this.options.launchArgs ?? []),
    ])
    const proc = spawn(run.file, run.args, {
      env: run.env,
      stdio: ['pipe', 'pipe', 'pipe'],
    })
    trackAgentProcess(proc, 'codex')
    this.proc = proc
    this.buffer = ''

    proc.stdin.on('error', err => {
      log.warn('app_server_pipe_failed', { error: err.message })
      this.rejectAll(err)
    })
    proc.stdout.setEncoding('utf8')
    proc.stdout.on('data', (chunk) => this.onStdout(chunk))
    let outputEnded = false
    proc.stdout.once('end', () => {
      if (this.proc !== proc) return
      const timer = setTimeout(() => {
        if (this.proc !== proc) return
        log.warn('app_server_output_ended', { pid: proc.pid })
        outputEnded = true
        this.proc = null
        this.rejectAll(new Error('Codex app-server output ended'))
        stopProcess(proc)
        if (!this.updateBarrier) this.emit('exit', null, null)
      }, EXIT_STATUS_GRACE_MS)
      proc.once('exit', () => clearTimeout(timer))
    })
    proc.stderr.setEncoding('utf8')
    proc.stderr.on('data', (chunk) => {
      const text = String(chunk).trim()
      if (text && !text.includes('oaiusercontent.com')) log.warn('app_server_stderr', { text })
    })
    proc.on('error', (err) => {
      log.error('app_server_start_failed', { error: err.message })
      if (this.proc === proc) this.proc = null
      this.rejectAll(err)
      if (!this.updateBarrier && this.listenerCount('error') > 0) this.emit('error', err)
    })
    proc.on('exit', (code, signal) => {
      if (outputEnded || this.proc !== proc) return
      log.warn('app_server_exited', { code, signal })
      this.proc = null
      const err = new Error(`Codex app-server exited code=${code} signal=${signal}`)
      this.rejectAll(err)
      if (!this.updateBarrier) this.emit('exit', code, signal)
      if (!this.updateBarrier && !this.stopped && !this.didRestart) {
        this.didRestart = true
        this.ensureStarted().catch((restartErr) => {
          log.warn('app_server_restart_failed', { error: restartErr instanceof Error ? restartErr.message : String(restartErr) })
          if (this.listenerCount('error') > 0) this.emit('error', restartErr)
        })
      }
    })

    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Timed out starting Codex app-server')), 5000)
      proc.once('spawn', () => {
        clearTimeout(timer)
        resolve()
      })
      proc.once('error', (err) => {
        clearTimeout(timer)
        reject(err)
      })
    })

    let incompatibility: string | null = null
    try {
      const result: InitializeResponse | undefined = await this._send('initialize', {
        clientInfo: { name: 'Solus', title: null, version: '0.7.0' },
        capabilities: { experimentalApi: true, optOutNotificationMethods: null },
      }, 15_000)
      incompatibility = codexVersionProblem(result?.userAgent)
      this.appServerVersion = codexAppServerVersion(result?.userAgent)
      if (expectedVersion && this.appServerVersion !== expectedVersion) {
        incompatibility = `Codex did not start as version ${expectedVersion}.`
      }
    } catch (err) {
      log.warn('app_server_initialize_failed', { error: err instanceof Error ? err.message : String(err) })
      if (isUpdateStart) throw err
      if (err instanceof CodexRpcError) {
        incompatibility = `Codex refused the Solus handshake (${err.message}). Update Codex to ${MIN_CODEX_VERSION} or later, then try again.`
      }
    }
    if (incompatibility) {
      log.warn('app_server_incompatible', { reason: incompatibility })
      if (isUpdateStart) throw new Error(incompatibility)
      this.stopped = true
      this.proc = null
      stopProcess(proc)
      throw new Error(incompatibility)
    }

    try {
      await this._send('skills/extraRoots/set', {
        extraRoots: [join(solusPluginsDir(), 'skills')],
      }, 15_000)
    } catch (err) {
      log.warn('skills_extra_roots_set_failed', { error: err instanceof Error ? err.message : String(err) })
    }
    signal?.throwIfAborted()
    if (isUpdateStart && this.proc !== proc) throw new Error('Codex exited during startup.')
  }

  private onStdout(chunk: string): void {
    const data = this.buffer ? this.buffer + chunk : chunk
    const lines: string[] = []
    let cursor = 0
    let idx = data.indexOf('\n', this.buffer.length)
    while (idx !== -1) {
      const line = data.slice(cursor, idx).trim()
      cursor = idx + 1
      if (line) lines.push(line)
      idx = data.indexOf('\n', cursor)
    }
    this.buffer = cursor === 0 ? data : data.slice(cursor)
    for (const line of lines) {
      try {
        this.onMessage(JSON.parse(line) as JsonRpcMessage)
      } catch {
        log.warn('non_json_stdout_ignored', { bytes: Buffer.byteLength(line) })
      }
    }
  }

  private onMessage(message: JsonRpcMessage): void {
    if ('id' in message && ('result' in message || 'error' in message)) {
      this.onResponse(message)
      return
    }
    if ('method' in message && 'id' in message) {
      this.emit('server-request', message)
      return
    }
    if ('method' in message) {
      this.emit('notification', message)
    }
  }

  private onResponse(response: JsonRpcResponse): void {
    const pending = this.pending.get(response.id)
    if (!pending) return
    this.pending.delete(response.id)
    clearTimeout(pending.timer)
    if (response.error) {
      pending.reject(new CodexRpcError(
        response.error.message,
        response.error.code,
        response.error.data,
      ))
    } else {
      pending.resolve(response.result)
    }
  }

  private rejectAll(error: Error): void {
    for (const [id, pending] of this.pending) {
      clearTimeout(pending.timer)
      pending.reject(error)
      this.pending.delete(id)
    }
  }
}

function stopProcess(proc: ChildProcessWithoutNullStreams): void {
  proc.kill('SIGTERM')
  const timer = setTimeout(() => {
    if (proc.exitCode === null && proc.signalCode === null) proc.kill('SIGKILL')
  }, KILL_GRACE_MS)
  timer.unref()
  proc.once('exit', () => clearTimeout(timer))
}

let sharedClient: CodexAppServerClient | null = null

export function getCodexAppServerClient(): CodexAppServerClient {
  if (!sharedClient) sharedClient = new CodexAppServerClient()
  return sharedClient
}

export function codexVersionProblem(userAgent: string | undefined): string | null {
  const version = userAgent?.match(/\/(\d+)\.(\d+)\.(\d+)/)
  if (!version) return null
  const found = version.slice(1, 4).map(Number)
  const minimum = MIN_CODEX_VERSION.split('.').map(Number)
  const index = found.findIndex((part, i) => part !== minimum[i])
  if (index === -1 || found[index]! > minimum[index]!) return null
  return `Codex ${found.join('.')} does not work with this Solus. Update Codex to ${MIN_CODEX_VERSION} or later, then try again.`
}

function codexAppServerVersion(userAgent: string | undefined): string | undefined {
  return userAgent?.match(/\/(\d+\.\d+\.\d+(?:-[\w.\-]+)?)(?=\s|$)/)?.[1]
}
