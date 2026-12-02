import { spawn } from 'node:child_process'
import { z } from 'zod'
import { createLogger } from '../../logger'
import type { CliEnvironment } from './cli-home'

const log = createLogger('integrations', 'atlassian-cli/cli-run.ts')

/**
 * One call of the Atlassian CLI (docs/plans/atlassian-cli-server.md §12.2):
 * started with no shell and an exact environment, stopped by a time limit, an
 * output limit, or the caller's signal, and answered as one of four kinds.
 */

/** As much output as the other Solus servers read from a vendor in one call. */
export const CLI_OUTPUT_LIMIT_BYTES = 5 * 1024 * 1024
export const CLI_DEFAULT_TIMEOUT_MS = 60_000
/** How long a stopped process gets to end before it is killed. */
const STOP_GRACE_MS = 2000
const DIAGNOSTICS_TAIL_BYTES = 8 * 1024

const jsonSchema = z.json()
export type CliJson = z.infer<typeof jsonSchema>

/** The CLI's own error answer on standard output. */
const errorEnvelopeSchema = z.object({
  ok: z.literal(false),
  error: z.object({ code: z.string(), message: z.string(), statusCode: z.number().optional() }),
})

export interface CliCall {
  binary: string
  /** Every argument of the process, in order. */
  args: readonly string[]
  /** The whole environment: the process gets nothing else. */
  env: CliEnvironment
  /** The CLI home. Calls with the same `cwd` run one at a time. */
  cwd: string
  signal: AbortSignal
  timeoutMs?: number
  /** The command path, for the log. Never the arguments: they can hold the person's content. */
  command: string
}

export type CliFailureReason = 'timeout' | 'stopped' | 'output-limit' | 'not-started' | 'not-json'

/** What the process wrote and how it ended, before anything reads it as JSON. */
export type CliOutput =
  | { kind: 'ended'; stdout: string; stderr: string; exitCode: number | null }
  | { kind: 'failed'; reason: Exclude<CliFailureReason, 'not-json'> }

export type CliAnswer =
  /** The command's JSON answer. */
  | { kind: 'data'; json: CliJson }
  /** The CLI's own error answer, with its code. */
  | { kind: 'cli-error'; code: string; message: string; statusCode?: number }
  /** A plain-text error, which the CLI prints for an unknown command or option. */
  | { kind: 'usage-error'; text: string }
  | { kind: 'failed'; reason: CliFailureReason }

/**
 * Calls of one CLI home run one at a time. The OAuth refresh token rotates,
 * and two processes that renew it together is not a tested case.
 */
const queues = new Map<string, Promise<void>>()

function inTurn<T>(key: string, work: () => Promise<T>): Promise<T> {
  const previous = queues.get(key) ?? Promise.resolve()
  const result = previous.then(work)
  const settled = result.then(() => undefined, () => undefined)
  queues.set(key, settled)
  void settled.then(() => { if (queues.get(key) === settled) queues.delete(key) })
  return result
}

function startProcess(call: CliCall): Promise<CliOutput> {
  if (call.signal.aborted) return Promise.resolve({ kind: 'failed', reason: 'stopped' })
  return new Promise((resolve) => {
    const child = spawn(call.binary, [...call.args], {
      cwd: call.cwd,
      env: call.env,
      shell: false,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    const stdout: Buffer[] = []
    let stdoutBytes = 0
    let stderr = ''
    let failure: Exclude<CliFailureReason, 'not-json'> | null = null
    let killTimer: ReturnType<typeof setTimeout> | null = null

    // Stops the child this call started, through its own handle: never a search by name.
    const stop = (reason: Exclude<CliFailureReason, 'not-json'>) => {
      if (failure) return
      failure = reason
      child.kill('SIGTERM')
      killTimer = setTimeout(() => child.kill('SIGKILL'), STOP_GRACE_MS)
    }
    const onAbort = () => stop('stopped')
    const timeout = setTimeout(() => stop('timeout'), call.timeoutMs ?? CLI_DEFAULT_TIMEOUT_MS)
    call.signal.addEventListener('abort', onAbort, { once: true })

    const finish = (output: CliOutput) => {
      clearTimeout(timeout)
      if (killTimer) clearTimeout(killTimer)
      call.signal.removeEventListener('abort', onAbort)
      resolve(output)
    }

    child.stdout.on('data', (chunk: Buffer) => {
      stdoutBytes += chunk.length
      if (stdoutBytes > CLI_OUTPUT_LIMIT_BYTES) return stop('output-limit')
      stdout.push(chunk)
    })
    child.stderr.on('data', (chunk: Buffer) => {
      stderr = (stderr + chunk.toString('utf8')).slice(-DIAGNOSTICS_TAIL_BYTES)
    })
    child.once('error', () => finish({ kind: 'failed', reason: 'not-started' }))
    child.once('close', (exitCode) => {
      if (failure) return finish({ kind: 'failed', reason: failure })
      finish({ kind: 'ended', stdout: Buffer.concat(stdout).toString('utf8'), stderr, exitCode })
    })
  })
}

/** Runs one call in its home's turn and gives what the process wrote. */
export async function runCliProcess(call: CliCall): Promise<CliOutput> {
  const startedAt = Date.now()
  const output = await inTurn(call.cwd, () => startProcess(call))
  log.info('atlassian_cli_call', {
    command: call.command,
    outcome: output.kind === 'ended' ? 'ended' : output.reason,
    exitCode: output.kind === 'ended' ? output.exitCode : null,
    bytes: output.kind === 'ended' ? output.stdout.length : 0,
    durationMs: Date.now() - startedAt,
  })
  return output
}

/**
 * A plain-text error without the host's paths: the CLI adds a line that names
 * where its binary is, and its messages can name the CLI home.
 */
function withoutHostPaths(text: string, call: Pick<CliCall, 'binary' | 'cwd'>): string {
  return text
    .split('\n')
    .filter((line) => !line.startsWith('(Running twg '))
    .join('\n')
    .replaceAll(call.binary, 'twg')
    .replaceAll(call.cwd, '<cli home>')
    .trim()
}

/** Reads what a process wrote as one of the four answers. */
export function cliAnswerOf(output: CliOutput, call: Pick<CliCall, 'binary' | 'cwd'>): CliAnswer {
  if (output.kind === 'failed') return output
  const text = output.stdout.trim()
  if (!text) {
    const diagnostics = withoutHostPaths(output.stderr, call)
    if (diagnostics) return { kind: 'usage-error', text: diagnostics }
    return output.exitCode === 0 ? { kind: 'data', json: null } : { kind: 'usage-error', text: `The Atlassian CLI ended with code ${output.exitCode ?? 'unknown'} and no message.` }
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return { kind: 'failed', reason: 'not-json' }
  }
  const envelope = errorEnvelopeSchema.safeParse(parsed)
  if (envelope.success) {
    const { code, message, statusCode } = envelope.data.error
    const answer: CliAnswer = { kind: 'cli-error', code, message: withoutHostPaths(message, call) }
    if (statusCode !== undefined) answer.statusCode = statusCode
    return answer
  }
  const json = jsonSchema.safeParse(parsed)
  return json.success ? { kind: 'data', json: json.data } : { kind: 'failed', reason: 'not-json' }
}

/** One call of a command that answers with JSON. */
export async function runCli(call: CliCall): Promise<CliAnswer> {
  return cliAnswerOf(await runCliProcess(call), call)
}
