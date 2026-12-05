import { execFileSync, spawn, type ChildProcess } from 'node:child_process'
import { Readable, type Writable } from 'node:stream'
import { z } from 'zod'
import { launchedProcess, type LaunchOptions } from '../cli-env'
import { withBareRepositoryGuard } from './bare-repository-guard'
import { recordGitCommand } from './git-metrics'


export interface GitPolicy {
  readonly name: 'project' | 'storage'
  readonly args: readonly string[]
  readonly keepsOutput: boolean
  launchOptions(args: readonly string[], env?: NodeJS.ProcessEnv): LaunchOptions | Promise<LaunchOptions>
  failureMessage(failure: GitFailure, args: readonly string[], commandLine: string): string
}

export interface SyncGitPolicy extends GitPolicy {
  launchOptionsSync(args: readonly string[], env?: NodeJS.ProcessEnv): LaunchOptions
}

export interface GitRun {
  cwd?: string
  env?: NodeJS.ProcessEnv
  signal?: AbortSignal
  timeout?: number
  outputLimit: number
  input?: string | Buffer | Readable
  output?: Writable
  onDiagnosticLine?: (line: string) => void
}

export type GitFailureReason = 'failed' | 'stopped' | 'timeout' | 'output-limit' | 'not-started'

export interface GitFailure {
  reason: GitFailureReason
  code: number | null
  signal: string | null
  stdout: string
  stderr: string
}

export class GitProcessError extends Error implements GitFailure {
  readonly reason: GitFailureReason
  readonly code: number | null
  readonly signal: string | null
  readonly stdout: string
  readonly stderr: string

  constructor(message: string, failure: GitFailure, cause?: unknown) {
    super(message, { cause })
    this.name = 'GitProcessError'
    this.reason = failure.reason
    this.code = failure.code
    this.signal = failure.signal
    this.stdout = failure.stdout
    this.stderr = failure.stderr
  }
}

const DIAGNOSTIC_TAIL_CHARS = 8_192

export async function runGit(policy: GitPolicy, args: readonly string[], run: GitRun): Promise<Buffer> {
  const launched = launchedProcess(await policy.launchOptions(args, run.env), 'git', withBareRepositoryGuard('git', [...policy.args, ...args]))
  const startedAt = performance.now()
  return new Promise<Buffer>((resolve, reject) => {
    const stdout: Buffer[] = []
    let stdoutBytes = 0
    let stderr = ''
    let stderrBytes = 0
    let partialLine = ''
    let child: ChildProcess | null = null
    let reason: GitFailureReason | null = null
    let timer: ReturnType<typeof setTimeout> | undefined
    let isSettled = false

    const stop = (why: GitFailureReason) => {
      reason ??= why
      child?.stdout?.destroy()
      child?.stderr?.destroy()
      child?.kill()
    }
    const settle = () => {
      isSettled = true
      clearTimeout(timer)
      run.signal?.removeEventListener('abort', stopForCaller)
    }
    const fail = (why: GitFailureReason, code: number | null, signal: string | null, cause?: unknown) => {
      if (isSettled) return
      settle()
      recordGitCommand(policy.name, args, run.signal?.aborted ? 'aborted' : 'error', startedAt)
      const failure: GitFailure = {
        reason: why, code: why === 'failed' ? code : null, signal,
        stdout: policy.keepsOutput ? Buffer.concat(stdout).toString('utf8') : '',
        stderr: !policy.keepsOutput ? '' : why === 'not-started' && cause instanceof Error ? cause.message : stderr,
      }
      reject(new GitProcessError(policy.failureMessage(failure, args, [launched.file, ...launched.args].join(' ')), failure, cause))
    }
    const stopForCaller = () => {
      stop('stopped')
      fail('stopped', null, null)
    }

    if (run.signal?.aborted) return stopForCaller()
    try {
      child = spawn(launched.file, launched.args, { cwd: run.cwd, env: launched.env, stdio: ['pipe', 'pipe', policy.keepsOutput || run.onDiagnosticLine ? 'pipe' : 'ignore'] })
    } catch (cause) {
      return fail('not-started', null, null, cause)
    }
    run.signal?.addEventListener('abort', stopForCaller, { once: true })
    if (run.timeout) timer = setTimeout(() => stop('timeout'), run.timeout)

    if (run.output) child.stdout?.pipe(run.output, { end: false })
    else child.stdout?.on('data', (part: Buffer) => {
      stdoutBytes += part.length
      if (stdoutBytes > run.outputLimit) stop('output-limit')
      else stdout.push(part)
    })
    child.stderr?.setEncoding('utf8')
    child.stderr?.on('data', (text: string) => {
      if (run.onDiagnosticLine) {
        stderr = (stderr + text).slice(-DIAGNOSTIC_TAIL_CHARS)
        const lines = (partialLine + text).split(/[\r\n]/)
        partialLine = lines.pop() ?? ''
        for (const line of lines) if (line) run.onDiagnosticLine(line)
        return
      }
      stderrBytes += Buffer.byteLength(text)
      if (stderrBytes > run.outputLimit) stop('output-limit')
      else stderr += text
    })
    child.stdin?.on('error', () => {})
    if (run.input instanceof Readable) {
      run.input.once('error', () => stop('failed'))
      if (child.stdin) run.input.pipe(child.stdin)
    } else child.stdin?.end(run.input)

    child.once('error', (cause) => fail(reason ?? 'not-started', null, null, cause))
    child.once('close', (code, signal) => {
      if (partialLine) run.onDiagnosticLine?.(partialLine)
      if (code !== 0 || (reason !== null && reason !== 'timeout')) return fail(reason ?? 'failed', code, signal)
      if (isSettled) return
      settle()
      recordGitCommand(policy.name, args, 'ok', startedAt)
      resolve(Buffer.concat(stdout))
    })
  })
}

const syncResultSchema = z.object({
  status: z.number().nullable().catch(null),
  signal: z.string().nullable().catch(null),
  code: z.string().optional().catch(undefined),
  stdout: z.string().catch(''),
  stderr: z.string().catch(''),
})

export function runGitSync(policy: SyncGitPolicy, args: readonly string[], run: Pick<GitRun, 'cwd' | 'env' | 'timeout' | 'outputLimit'>): string {
  const launched = launchedProcess(policy.launchOptionsSync(args, run.env), 'git', withBareRepositoryGuard('git', [...policy.args, ...args]))
  const startedAt = performance.now()
  try {
    const stdout = execFileSync(launched.file, launched.args, { cwd: run.cwd, encoding: 'utf-8', timeout: run.timeout, maxBuffer: run.outputLimit, env: launched.env })
    recordGitCommand(policy.name, args, 'ok', startedAt)
    return stdout
  } catch (cause) {
    recordGitCommand(policy.name, args, 'error', startedAt)
    const result = syncResultSchema.parse(cause)
    const failure: GitFailure = {
      reason: result.code === 'ETIMEDOUT' ? 'timeout' : result.code === 'ENOBUFS' ? 'output-limit' : result.status !== null || result.signal ? 'failed' : 'not-started',
      code: result.code === undefined ? result.status : null,
      signal: result.signal,
      stdout: policy.keepsOutput ? result.stdout : '',
      stderr: !policy.keepsOutput ? '' : result.stderr || (result.status === null && cause instanceof Error ? cause.message : ''),
    }
    throw new GitProcessError(policy.failureMessage(failure, args, [launched.file, ...launched.args].join(' ')), failure, cause)
  }
}
