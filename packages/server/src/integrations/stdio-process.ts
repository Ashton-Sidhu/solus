import { createHash } from 'node:crypto'
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio'
import { SdkError, SdkErrorCode } from '@modelcontextprotocol/client'
import type { Integration, IntegrationEnvValue, IntegrationLaunch, IntegrationProcessFacts, IntegrationStopReason } from '@solus/contracts/integration-types'
import { getCliPath } from '../cli-env'
import { createLogger } from '../logger'
import { resolveHomePath } from '../platform/paths'
import type { StderrTail } from '../platform/stderr-tail'

const log = createLogger('integrations', 'stdio-process.ts')


export const STDERR_TAIL_BYTES = 4096
const QUICK_END_MS = 10_000
const QUICK_END_WINDOW_MS = 5 * 60_000
const QUICK_ENDS_TO_FAIL = 3
export const STDIO_START_TIMEOUT_MS = 30 * 1000

export interface GatewayClock {
  setTimeout(callback: () => void, ms: number): ReturnType<typeof setTimeout>
  clearTimeout(timer: ReturnType<typeof setTimeout>): void
  now(): number
}

export const SYSTEM_CLOCK: GatewayClock = {
  setTimeout: (callback, ms) => setTimeout(callback, ms),
  clearTimeout: (timer) => clearTimeout(timer),
  now: () => Date.now(),
}

export interface StdioChild {
  pid: number | null
  stderr: StderrTail
  startedAt: number
  ended: boolean
}

export function stdioServerAddress(launch: Pick<IntegrationLaunch, 'command' | 'args'>): string {
  return `stdio:${createHash('sha256').update(JSON.stringify([launch.command, ...launch.args])).digest('hex').slice(0, 16)}`
}

export function stdioTransport(integration: Pick<Integration, 'launch'>, environment: IntegrationEnvValue[]): StdioClientTransport {
  const launch = integration.launch
  if (!launch) throw new Error('This command has no launch.')
  return new StdioClientTransport({
    command: launch.command,
    args: launch.args,
    env: { PATH: getCliPath(), ...Object.fromEntries(environment.map(({ name, value }) => [name, value])) },
    cwd: resolveHomePath(launch.cwd ?? '~'),
    stderr: 'pipe',
  })
}

function spawnFailure(cause: unknown): 'ENOENT' | 'EACCES' | 'ENOTDIR' | null {
  for (let current = cause, depth = 0; current instanceof Error && depth < 8; current = current.cause, depth++) {
    const code = 'code' in current ? current.code : undefined
    if (code === 'ENOENT' || code === 'EACCES' || code === 'ENOTDIR') return code
  }
  return null
}

function notStartedMessage(integration: Pick<Integration, 'launch'>, cause: unknown): string | null {
  const failure = spawnFailure(cause)
  if (!failure) return null
  const command = integration.launch?.command ?? 'The command'
  if (failure === 'EACCES') return `\`${command}\` cannot be run on this host: it is not a program the Solus server may start.`
  const cwd = integration.launch?.cwd
  return cwd
    ? `\`${command}\` is not installed on this host, or the folder ${cwd} does not exist.`
    : `\`${command}\` is not installed on this host, or it is not on the PATH of the Solus server.`
}

interface ProcessRecord {
  state: 'stopped' | 'failed'
  message?: string
  stopReason?: IntegrationStopReason
  stderrTail?: string
  startFailure?: IntegrationProcessFacts['startFailure']
  quickEnds: number[]
}

export class StdioProcessState {
  private record: ProcessRecord | null = null

  constructor(private readonly now: () => number) {}

  facts(): IntegrationProcessFacts {
    const record = this.record
    if (!record) return { state: 'stopped' }
    const facts: IntegrationProcessFacts = { state: record.state }
    if (record.message) facts.message = record.message
    if (record.stopReason) facts.stopReason = record.stopReason
    if (record.stderrTail) facts.stderrTail = record.stderrTail
    if (record.startFailure) facts.startFailure = record.startFailure
    return facts
  }

  refusal(): string | null {
    return this.record?.state === 'failed' ? this.record.message ?? 'This command failed. Press Start again.' : null
  }

  started(): void {
    if (this.record) {
      delete this.record.message
      delete this.record.stderrTail
    }
  }

  stopped(reason: IntegrationStopReason | undefined): void {
    if (this.record?.state === 'failed') return
    const next: ProcessRecord = { state: 'stopped', quickEnds: this.record?.quickEnds ?? [] }
    if (reason) next.stopReason = reason
    this.record = next
  }

  ended(startedAt: number, message: string, stderrTail: string | undefined): IntegrationProcessFacts['state'] {
    const now = this.now()
    const quickEnds = (this.record?.quickEnds ?? []).filter((at) => now - at <= QUICK_END_WINDOW_MS)
    if (now - startedAt <= QUICK_END_MS) quickEnds.push(now)
    const failed = quickEnds.length >= QUICK_ENDS_TO_FAIL
    this.record = {
      state: failed ? 'failed' : 'stopped',
      message: failed ? `${message} It ended ${QUICK_ENDS_TO_FAIL} times soon after it started, so Solus does not start it again until you press Start again.` : message,
      stderrTail,
      quickEnds,
    }
    return failed ? 'failed' : 'stopped'
  }

  startFailed(integration: Pick<Integration, 'id' | 'name' | 'launch'>, startedAt: number, stderr: StderrTail, cause: unknown): Error {
    const notStarted = notStartedMessage(integration, cause)
    const timedOut = cause instanceof SdkError && cause.code === SdkErrorCode.RequestTimeout
    const message = notStarted
      ?? (timedOut ? `${integration.name} did not answer as an MCP server within ${STDIO_START_TIMEOUT_MS / 1000} seconds.` : `${integration.name} ended before it answered as an MCP server.`)
    if (notStarted) this.record = { state: 'failed', message: notStarted, startFailure: spawnFailure(cause) === 'EACCES' ? 'not-runnable' : 'not-installed', quickEnds: [] }
    else this.ended(startedAt, message, stderr.tail)
    log.warn('integration_process_start_failed', { integrationId: integration.id, notInstalled: notStarted !== null, timedOut, stderrBytes: stderr.bytes })
    return new Error(this.refusal() ?? message)
  }

  clear(): void {
    this.record = null
  }
}
