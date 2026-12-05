import { execFile, spawn, type ChildProcess } from 'node:child_process'
import { homedir, tmpdir } from 'node:os'
import { createInterface } from 'node:readline'
import { z } from 'zod'
import { appLogLineSchema, appSpanSchema, type AppCaller, type AppConfigValue, type AppLogLine, type AppPermissions, type AppProtocol, type AppRuntimeView, type AppSpan } from '@solus/contracts/apps'
import { launchedProcess } from '../cli-env'
import { createLogger } from '../logger'
import { resolveHomePath } from '../platform/paths'
import { StderrTail } from '../platform/stderr-tail'
import type { AppMigration } from './app-project'
import { appNode } from './app-node'
import { APP_RUNNER_SCRIPT } from './app-runner-script'
import type { StoredValue } from './app-storage'

const log = createLogger('apps', 'app-runners.ts')


const IDLE_MS = 5 * 60_000
const CALL_TIMEOUT_MS = 60_000
export const RUN_QUIET_MS = 75_000
const START_TIMEOUT_MS = 60_000
const STDERR_TAIL_CHARACTERS = 2000
const MAX_RESULT_BYTES = 1024 * 1024

export interface AppRun {
  appId: string
  version?: number
  signature: string
  code: string
  protocol: AppProtocol
  permissions: AppPermissions
  appFolder: string
  filesDir: string
  secrets: { [name: string]: string }
  config: { [name: string]: AppConfigValue }
  migrations: AppMigration[]
  operations: { name: string; kind: 'query' | 'mutation' }[]
  workflows: string[]
}

export interface AppExecution {
  extend(ms: number): void
}

export interface AppRunnerHost {
  request(method: string, input: StoredValue, execution: AppExecution): Promise<StoredValue>
  log(line: AppLogLine): void
  span(span: AppSpan): void
}

export interface AppRunnerCall {
  name: string
  input: StoredValue
  caller: AppCaller
  timeoutMs?: number
  host: AppRunnerHost
}

export interface AppRunnerStep {
  name: string
  state: 'running' | 'done' | 'failed' | 'sleeping'
  result: StoredValue
  attempts: number
  wakeAt: number | null
}

export interface AppRunnerWorkflow {
  workflow: string
  runId: string
  input: StoredValue
  steps: AppRunnerStep[]
  host: AppRunnerHost
}

export interface AppEmittedSignal {
  name: string
  payload: StoredValue
}

export interface AppRunnerResult {
  value: StoredValue
  changed: boolean
  signals: AppEmittedSignal[]
  suspended: boolean
}

export interface AppRunnersOptions {
  node?: string
  idleMs?: number
  callTimeoutMs?: number
}

const emittedSignalSchema = z.object({ name: z.string(), payload: z.json() })

const runnerMessageSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('ready'), applied: z.array(z.string()) }),
  z.object({ type: z.literal('failed'), message: z.string() }),
  z.object({
    type: z.literal('result'), id: z.number(), ok: z.boolean(), value: z.json().optional(), message: z.string().optional(), stack: z.string().nullable().optional(),
    changed: z.boolean(), signals: z.array(emittedSignalSchema).optional(), suspended: z.boolean().optional(), rssBytes: z.number().optional(),
  }),
  z.object({ type: z.literal('request'), id: z.number(), call: z.number().nullable(), method: z.string(), input: z.json() }),
  appLogLineSchema.extend({ type: z.literal('log'), call: z.number() }),
  appSpanSchema.extend({ type: z.literal('span'), call: z.number() }),
])

type RunnerLoad = Pick<AppRun, 'code' | 'protocol' | 'appFolder' | 'filesDir' | 'secrets' | 'config' | 'migrations' | 'operations' | 'workflows'> & { network: string[] }

type RunnerRequest =
  | ({ type: 'load' } & RunnerLoad)
  | { type: 'call'; id: number; name: string; input: StoredValue; caller: AppCaller }
  | { type: 'run'; id: number; workflow: string; runId: string; input: StoredValue; steps: AppRunnerStep[] }
  | { type: 'reply'; id: number; ok: true; value: StoredValue }
  | { type: 'reply'; id: number; ok: false; message: string }

export class AppOperationError extends Error {
  constructor(message: string, readonly changed: boolean, readonly appStack: string | null = null) {
    super(message)
    this.name = 'AppOperationError'
  }
}

interface PendingCall {
  resolve: (result: AppRunnerResult) => void
  reject: (error: Error) => void
  timer: ReturnType<typeof setTimeout>
  host: AppRunnerHost
  execution: AppExecution
}

function hostPath(entry: string): string {
  return entry === '*' ? '*' : resolveHomePath(entry)
}

export function runnerArguments(permissions: AppPermissions, appFolder: string, hasNetworkPermission: boolean): string[] {
  const write = [appFolder, ...permissions.files.write.map(hostPath)]
  const read = [...write, ...permissions.files.read.map(hostPath)]
  return [
    '--permission',
    ...read.map((path) => `--allow-fs-read=${path}`),
    ...write.map((path) => `--allow-fs-write=${path}`),
    ...(hasNetworkPermission && permissions.network.length > 0 ? ['--allow-net'] : []),
    '--max-old-space-size=512',
    '-e',
    APP_RUNNER_SCRIPT,
  ]
}

function runnerEnvironment(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { NODE_NO_WARNINGS: '1', HOME: homedir(), TMPDIR: tmpdir() }
  for (const name of ['PATH', 'LANG', 'TZ', 'SystemRoot', 'USERPROFILE']) {
    const value = process.env[name]
    if (value !== undefined) env[name] = value
  }
  return env
}

class Runner {
  readonly ready: Promise<string[]>
  private readonly pending = new Map<number, PendingCall>()
  private nextId = 1
  private readonly stderr: StderrTail
  private readonly startedAt = Date.now()
  private rssBytes: number | null = null
  private idleTimer: ReturnType<typeof setTimeout> | null = null
  private stopReason: string | null = null
  private hasEnded = false

  constructor(
    readonly signature: string,
    readonly appId: string,
    readonly version: number | undefined,
    private readonly child: ChildProcess,
    load: RunnerLoad,
    private readonly idleMs: number,
    private readonly onStopped: () => void,
  ) {
    let settle: { resolve: (applied: string[]) => void; reject: (error: Error) => void } | null = null
    this.ready = new Promise<string[]>((resolve, reject) => {
      settle = { resolve, reject }
    })
    const startTimer = setTimeout(() => this.stop('The app\'s backend did not start in time.'), START_TIMEOUT_MS)
    const started = (error: Error | null, applied: string[] = []) => {
      clearTimeout(startTimer)
      if (error) settle?.reject(error)
      else settle?.resolve(applied)
      settle = null
    }
    this.ready.catch(() => {})

    this.stderr = new StderrTail(child.stderr?.setEncoding('utf8') ?? null, STDERR_TAIL_CHARACTERS)
    if (child.stdout) {
      createInterface({ input: child.stdout }).on('line', (line) => {
        let message: z.infer<typeof runnerMessageSchema>
        try {
          message = runnerMessageSchema.parse(JSON.parse(line))
        } catch {
          return
        }
        if (message.type === 'ready') started(null, message.applied)
        else if (message.type === 'failed') started(new Error(message.message))
        else if (message.type === 'request') void this.answer(message.id, message.call, message.method, message.input)
        else if (message.type === 'log') this.pending.get(message.call)?.host.log(appLogLineSchema.parse(message))
        else if (message.type === 'span') this.pending.get(message.call)?.host.span(appSpanSchema.parse(message))
        else {
          if (message.rssBytes !== undefined) this.rssBytes = message.rssBytes
          if (Buffer.byteLength(line) > MAX_RESULT_BYTES) this.settle(message.id, new AppOperationError('The result is over 1 MiB. Return less, or page it.', message.changed))
          else if (message.ok) this.settle(message.id, { value: message.value ?? null, changed: message.changed, signals: message.signals ?? [], suspended: message.suspended === true })
          else this.settle(message.id, new AppOperationError(message.message || 'The operation failed.', message.changed, message.stack ?? null))
        }
      })
    }
    child.on('error', (error) => this.ended(`The app's backend could not start: ${error.message}`, started))
    child.on('exit', () => this.ended(this.exitReason(), started))
    child.stdin?.on('error', () => {
    })
    this.send({ type: 'load', ...load })
    this.restartIdleTimer()
  }

  get isRunning(): boolean {
    return this.stopReason === null && !this.hasEnded
  }

  get isIdle(): boolean {
    return this.pending.size === 0
  }

  get status(): AppRuntimeView {
    return { running: this.isRunning, startedAt: this.startedAt, inFlight: this.pending.size, rssBytes: this.rssBytes }
  }

  call(call: AppRunnerCall, defaultTimeoutMs: number): Promise<AppRunnerResult> {
    const timeoutMs = call.timeoutMs ?? defaultTimeoutMs
    return this.execute(call.host, timeoutMs, `The operation ${call.name} did not answer in ${Math.round(timeoutMs / 1000)} seconds.`, (id) => ({ type: 'call', id, name: call.name, input: call.input, caller: call.caller }))
  }

  run(run: AppRunnerWorkflow): Promise<AppRunnerResult> {
    return this.execute(run.host, RUN_QUIET_MS, `The run of ${run.workflow} did nothing for too long.`, (id) => ({ type: 'run', id, workflow: run.workflow, runId: run.runId, input: run.input, steps: run.steps }))
  }

  private execute(host: AppRunnerHost, timeoutMs: number, lateReason: string, request: (id: number) => RunnerRequest): Promise<AppRunnerResult> {
    if (!this.isRunning) return Promise.reject(new Error('The app\'s backend stopped. Call it again.'))
    if (this.idleTimer) clearTimeout(this.idleTimer)
    this.idleTimer = null
    const id = this.nextId++
    return new Promise<AppRunnerResult>((resolve, reject) => {
      const late = () => this.stop(lateReason)
      const pending: PendingCall = {
        resolve, reject, host, timer: setTimeout(late, timeoutMs),
        execution: {
          extend: (ms) => {
            if (this.pending.get(id) !== pending) return
            clearTimeout(pending.timer)
            pending.timer = setTimeout(late, ms)
          },
        },
      }
      this.pending.set(id, pending)
      this.send(request(id))
    })
  }

  stop(reason = 'The app\'s backend was stopped.'): void {
    if (!this.isRunning) return
    this.stopReason = reason
    this.failPending(reason)
    this.child.kill()
  }

  private send(message: RunnerRequest): void {
    this.child.stdin?.write(`${JSON.stringify(message)}\n`)
  }

  private async answer(id: number, callId: number | null, method: string, input: StoredValue): Promise<void> {
    const call = callId === null ? undefined : this.pending.get(callId)
    if (!call) {
      this.send({ type: 'reply', id, ok: false, message: 'The call that asked is not in progress.' })
      return
    }
    try {
      this.send({ type: 'reply', id, ok: true, value: await call.host.request(method, input, call.execution) })
    } catch (error) {
      this.send({ type: 'reply', id, ok: false, message: error instanceof Error ? error.message : String(error) })
    }
  }

  private settle(id: number, outcome: AppRunnerResult | AppOperationError): void {
    const call = this.pending.get(id)
    if (!call) return
    this.pending.delete(id)
    clearTimeout(call.timer)
    if (outcome instanceof AppOperationError) call.reject(outcome)
    else call.resolve(outcome)
    if (this.pending.size === 0) this.restartIdleTimer()
  }

  private restartIdleTimer(): void {
    if (this.idleTimer) clearTimeout(this.idleTimer)
    this.idleTimer = setTimeout(() => this.stop(), this.idleMs)
    this.idleTimer.unref?.()
  }

  private exitReason(): string {
    const lastLine = this.stderr.tail?.trim().split('\n').pop()
    return lastLine ? `The app's backend stopped: ${lastLine}` : 'The app\'s backend stopped.'
  }

  private failPending(reason: string): void {
    for (const call of this.pending.values()) {
      clearTimeout(call.timer)
      call.reject(new Error(reason))
    }
    this.pending.clear()
  }

  private ended(exitReason: string, started: (error: Error | null) => void): void {
    if (this.hasEnded) return
    this.hasEnded = true
    if (this.idleTimer) clearTimeout(this.idleTimer)
    const reason = this.stopReason ?? exitReason
    started(new Error(reason))
    this.failPending(reason)
    log.info('app_runner_stopped', { appId: this.appId })
    this.onStopped()
  }
}

export class AppRunners {
  private readonly runners = new Map<string, Runner>()
  private networkPermission: Promise<boolean> | null = null

  constructor(private readonly options: AppRunnersOptions = {}) {}

  async start(run: AppRun): Promise<string[]> {
    return (await this.runnerFor(run)).ready
  }

  async call(run: AppRun, call: AppRunnerCall): Promise<AppRunnerResult> {
    const runner = await this.runnerFor(run)
    await runner.ready
    return runner.call(call, this.options.callTimeoutMs ?? CALL_TIMEOUT_MS)
  }

  async runWorkflow(run: AppRun, workflow: AppRunnerWorkflow): Promise<AppRunnerResult> {
    const runner = await this.runnerFor(run)
    await runner.ready
    return runner.run(workflow)
  }

  status(appId: string): AppRuntimeView {
    let running = false
    let startedAt: number | null = null
    let inFlight = 0
    let rssBytes: number | null = null
    for (const runner of this.runners.values()) {
      if (runner.appId !== appId || !runner.isRunning) continue
      const view = runner.status
      running = true
      startedAt = startedAt === null ? view.startedAt : Math.min(startedAt, view.startedAt ?? startedAt)
      inFlight += view.inFlight
      if (view.rssBytes !== null) rssBytes = (rssBytes ?? 0) + view.rssBytes
    }
    return { running, startedAt, inFlight, rssBytes }
  }

  stop(appId: string, reason?: string): void {
    for (const runner of this.runners.values()) {
      if (runner.appId === appId) runner.stop(reason)
    }
  }

  stopIdle(appId: string, keepVersion?: number, reason?: string): void {
    for (const runner of this.runners.values()) {
      if (runner.appId === appId && runner.version !== keepVersion && runner.isIdle) runner.stop(reason)
    }
  }

  dispose(): void {
    for (const runner of this.runners.values()) runner.stop()
  }

  private node(): string {
    return this.options.node ?? appNode()
  }

  private hasNetworkPermission(): Promise<boolean> {
    this.networkPermission ??= new Promise((resolve) => {
      const probe = launchedProcess({ env: runnerEnvironment() }, this.node(), ['-p', 'process.allowedNodeEnvironmentFlags.has("--allow-net")'])
      execFile(probe.file, probe.args, { env: probe.env, timeout: 15_000 }, (error, stdout) => resolve(!error && stdout.trim() === 'true'))
    })
    return this.networkPermission
  }

  private async runnerFor(run: AppRun): Promise<Runner> {
    const key = run.version === undefined ? run.appId : `${run.appId}:v${run.version}`
    const current = this.runners.get(key)
    if (current?.signature === run.signature && current.isRunning) return current
    current?.stop('The app changed. Call it again.')
    const launch = launchedProcess({ env: runnerEnvironment() }, this.node(), runnerArguments(run.permissions, run.appFolder, await this.hasNetworkPermission()))
    const raced = this.runners.get(key)
    if (raced?.signature === run.signature && raced.isRunning) return raced
    const child = spawn(launch.file, launch.args, { env: launch.env, cwd: run.filesDir, stdio: ['pipe', 'pipe', 'pipe'] })
    const runner: Runner = new Runner(run.signature, run.appId, run.version, child, {
      code: run.code, protocol: run.protocol, network: run.permissions.network, appFolder: run.appFolder, filesDir: run.filesDir,
      secrets: run.secrets, config: run.config, migrations: run.migrations, operations: run.operations, workflows: run.workflows,
    }, this.options.idleMs ?? IDLE_MS, () => {
      if (this.runners.get(key) === runner) this.runners.delete(key)
    })
    this.runners.set(key, runner)
    log.info('app_runner_started', { appId: run.appId, version: run.version ?? null, pid: child.pid })
    return runner
  }
}
