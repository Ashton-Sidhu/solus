import { EventEmitter } from 'events'
import { spawn, type ChildProcessWithoutNullStreams } from 'child_process'
import { join } from 'node:path'
import { findOnPath, hostCliEnv, warmCliPath, type LaunchOptions, launchedProcess } from '../../../cli-env'
import { solusPluginsDir } from '../plugins'
import { createLogger } from '../../../logger'
import type {
  CodexResponseFor,
  CodexClientParams,
  CodexTypedMethod,
  JsonRpcId,
  JsonRpcMessage,
  JsonRpcResponse,
} from './codex-protocol'
import type { InitializeResponse } from './generated/InitializeResponse'

const log = createLogger('CodexAppServerClient', 'codex-agent.ts')
const REQUEST_TIMEOUT_MS = 120_000
// Node ends stdout before it reports the exit of a crashed process, so an
// output end waits this long for the exit status before it fails the client.
const EXIT_STATUS_GRACE_MS = 250
const KILL_GRACE_MS = 5000
/** The oldest Codex whose app-server protocol matches the one Solus speaks
 *  (the types in `generated/`). An older one rejects `thread/start` payloads. */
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

  /**
   * One app-server is one login: it reads `auth.json` from its home at start. A
   * member's seat therefore gets its own process with `CODEX_HOME` set to the
   * seat's directory (Step 2 plan §3.3); the host's own login passes nothing.
   */
  /**
   * A seat's app-server names its `codexHome` and the member's `env` from their
   * acting identity. With neither, it is the host's own: it may start inside any
   * caller's scope, so it takes the host environment by name.
   */
  constructor(private readonly options: { codexHome?: string; launch?: LaunchOptions; binaryPath?: string; launchArgs?: string[] } = {}) {
    super()
  }

  get codexHome(): string | undefined {
    return this.options.codexHome
  }

  /** True only after an explicit Codex operation has started the runtime. */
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

  /**
   * Writes without waiting for startup. Only the handshake inside `start()` may
   * use this: everything else has to go through `request`, or it reaches a
   * spawned but uninitialized app-server and is answered "Not initialized".
   */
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
    // The in-flight start is checked first. `start()` assigns `this.proc` the
    // moment it spawns, long before the `initialize` handshake lands, so
    // checking the process first let every concurrent caller through that
    // window — at boot the renderer asks for usage, sessions and skills at
    // once, and whichever lost the race was answered "Not initialized" and
    // showed the provider as unavailable.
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

  private async stopForUpdate(): Promise<void> {
    const proc = this.proc
    if (!proc) return
    this.stopped = true
    await new Promise<void>((resolve, reject) => {
      // Closing stdin also reaches Codex behind the Bun/npm shims on Windows.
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
    const isUpdateStart = expectedVersion !== undefined
    const codexHome = this.options.codexHome
    // A member's app-server never borrows the host's environment.
    if (codexHome && !this.options.launch) throw new Error('A Codex seat started without its member environment.')
    // The login-shell PATH, resolved off the main thread: a version-managed
    // codex lives on it, and asking synchronously here blocks every request.
    // Check it on every start so an install after boot works without a restart.
    if (!this.options.binaryPath && !findOnPath('codex', await warmCliPath())) {
      throw new Error('Codex was not found on this host. Install it through Solus setup, then try again.')
    }
    signal?.throwIfAborted()
    // A member's app-server runs from their launch options: where they are their own Linux user, as
    // them, with Codex's own `~/.codex`; elsewhere with their seat's directory as `CODEX_HOME`.
    const memberLaunch = codexHome ? this.options.launch : undefined
    const launch: LaunchOptions = memberLaunch
      ? memberLaunch.user ? memberLaunch : { ...memberLaunch, env: { ...memberLaunch.env, CODEX_HOME: codexHome } }
      : { env: hostCliEnv() }
    const run = launchedProcess(this.options.launch ?? launch, this.options.binaryPath ?? 'codex', [
      'app-server',
      // A thread that Solus unloads closes at once, so a resume after it loads the thread again
      // with new tools (docs/plans/project-mcp-servers.md); Codex's default waits 60 seconds.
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
    this.proc = proc
    this.buffer = ''

    proc.stdin.on('error', err => {
      log.warn('app_server_pipe_failed', { error: err.message })
      this.rejectAll(err)
    })
    proc.stdout.setEncoding('utf8')
    proc.stdout.on('data', (chunk) => this.onStdout(chunk))
    // stdout can close while the process keeps running. No response can arrive
    // after that, so the client fails as if the process exited.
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
      if (text) log.warn('app_server_stderr', { text })
    })
    proc.on('error', (err) => {
      log.error('app_server_start_failed', { error: err.message })
      // A process that never spawned emits no `exit`. Keeping it would mark the
      // client started forever, so the next request could not try again.
      if (this.proc === proc) this.proc = null
      this.rejectAll(err)
      if (!this.updateBarrier && this.listenerCount('error') > 0) this.emit('error', err)
    })
    proc.on('exit', (code, signal) => {
      // An output end already failed this process; a newer one may be running.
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

    // A Codex too old for the protocol Solus speaks fails every later request
    // with a decode error that names no cause. Refuse it here, with what to do.
    let incompatibility: string | null = null
    try {
      const result: InitializeResponse | undefined = await this._send('initialize', {
        clientInfo: { name: 'Solus', title: null, version: '0.7.0' },
        capabilities: { experimentalApi: true, optOutNotificationMethods: null },
      }, 15_000)
      incompatibility = codexVersionProblem(result?.userAgent)
      if (expectedVersion && codexAppServerVersion(result?.userAgent) !== expectedVersion) {
        incompatibility = `Codex did not start as version ${expectedVersion}.`
      }
    } catch (err) {
      log.warn('app_server_initialize_failed', { error: err instanceof Error ? err.message : String(err) })
      // Codex answered, and refused: its protocol is not the one Solus speaks.
      // A process that died or hung fails the next request on its own.
      if (isUpdateStart) throw err
      if (err instanceof CodexRpcError) {
        incompatibility = `Codex refused the Solus handshake (${err.message}). Update Codex to ${MIN_CODEX_VERSION} or later, then try again.`
      }
    }
    if (incompatibility) {
      log.warn('app_server_incompatible', { reason: incompatibility })
      if (isUpdateStart) throw new Error(incompatibility)
      // Stopped, so it does not restart; the next request spawns the binary
      // again, and an updated Codex works without restarting Solus.
      this.stopped = true
      this.proc = null
      stopProcess(proc)
      throw new Error(incompatibility)
    }

    // Point Codex at the app-bundled skills via the live API rather than config,
    // so every turn sees the Solus plugin's skills directory.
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
    // The retained tail never contains a newline (every complete line is
    // consumed below), so only the appended chunk needs scanning. Without this
    // a multi-MB frame arriving in small chunks re-scans the whole accumulated
    // buffer per chunk — O(n²) on large tool results — and the old
    // slice-per-line loop copied the remaining buffer once per line on top.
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
    // Commit the tail before dispatching so a handler that resets the buffer
    // (a process restart) is not clobbered after the loop.
    this.buffer = cursor === 0 ? data : data.slice(cursor)
    for (const line of lines) {
      try {
        // SAFETY: Codex app-server stdout is the generated JSON-RPC protocol transport.
        this.onMessage(JSON.parse(line) as JsonRpcMessage)
      } catch {
        log.warn('non_json_stdout_ignored', { line })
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

/** SIGTERM, then SIGKILL if the process has not exited after a grace period. */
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

/** Why this Codex cannot run Solus sessions, or null when it can. The version
 *  comes from the `initialize` user agent (`<originator>/<version> (...)`); a
 *  user agent with no version passes, so a format change never blocks Codex. */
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
