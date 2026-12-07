import { execFile, spawn as nodeSpawn, type ChildProcess } from 'node:child_process'
import { delimiter, join } from 'node:path'
import type { Seat, SeatConnectStartResult, SeatProvider } from '@solus/contracts/seats'
import { isOlderVersion } from '@solus/contracts/version'
import { resolveHostAntigravity, launchOptions, launchProcess, launchedProcess, type LaunchedProcess, type LaunchOptions } from '../../cli-env'
import { ANTIGRAVITY_COMMAND, antigravityArgs, antigravitySignInUrl } from '../agents/acp/antigravity'
import { antigravityAuthOf, antigravityEnvironment, antigravitySignedIn, prepareAntigravityProfile } from '../agents/acp/antigravity-auth'
import { EnterpriseAlreadySignedIn, startEnterpriseSignIn, type EnterpriseSignIn, type EnterpriseSignInOptions } from './antigravity-enterprise-sign-in'
import { ANTIGRAVITY_BROWSER_HELPER } from './seat-manager'
import type { AntigravityBrowserSignIn } from '@solus/contracts/seats'
import { resolveHomePath } from '../../platform/paths'
import { createLogger } from '../../logger'
import { parseProviderVersion } from '../../updates/provider-versions'
import { providerLoginConnected, seatEnv } from './seat-login'
import { seatKey, seatProviderLabel, type SeatStore } from './seat-manager'

const log = createLogger('main', 'seat-connect')

const CONNECT_TIMEOUT_MS = 15 * 60_000
const VERIFICATION_TIMEOUT_MS = 60_000
const VERSION_TIMEOUT_MS = 10_000
const CLAUDE_AUTH_LOGIN_VERSION = '2.1.41'
const ESC = String.fromCharCode(27)
const BEL = String.fromCharCode(7)

const CONNECTION_ENV_NAME = /^(?:HTTPS?_PROXY|ALL_PROXY|NO_PROXY|NODE_OPTIONS|NODE_EXTRA_CA_CERTS|SSL_CERT_(?:FILE|DIR)|(?:CLAUDE|ANTHROPIC|CODEX|OPENAI|GEMINI)_\w+)$/i
const TERMINAL_CODES_RE = new RegExp(`${ESC}\\[[0-9;]*m|${ESC}\\][^${BEL}${ESC}]*(?:${BEL}|${ESC}\\\\|$)`, 'g')

export type SpawnProcess = (command: string, args: string[], options: Parameters<typeof nodeSpawn>[2]) => ChildProcess
export type ReadVersion = (file: string, args: string[], env: NodeJS.ProcessEnv) => Promise<string | null>

export interface InstanceConnectTarget {
  id: string
  home: string
  binaryPath: string
  launch: LaunchOptions
  changed: (state: 'connecting' | 'connected' | 'failed', error?: string) => Promise<void>
  verify: () => Promise<boolean>
}

export class SeatConnector {
  private readonly active = new Map<string, ActiveConnect>()
  private readonly enterprise = new Map<string, EnterpriseSignIn>()
  private readonly spawnProcess: SpawnProcess
  private readonly verifyLogin: (provider: SeatProvider, home: string | null) => Promise<boolean>
  private readonly readVersion: ReadVersion

  constructor(private readonly deps: {
    seats: SeatStore
    spawnProcess?: SpawnProcess
    verifyLogin?: (provider: SeatProvider, home: string | null) => Promise<boolean>
    readVersion?: ReadVersion
    connectTimeoutMs?: number
    verificationTimeoutMs?: number
    startEnterprise?: (options: EnterpriseSignInOptions) => Promise<EnterpriseSignIn>
  }) {
    this.spawnProcess = deps.spawnProcess ?? nodeSpawn
    this.verifyLogin = deps.verifyLogin ?? providerLoginConnected
    this.readVersion = deps.readVersion ?? readLaunchVersion
  }

  async start(seat: Seat, provider: SeatProvider, target?: InstanceConnectTarget, antigravity?: AntigravityBrowserSignIn): Promise<SeatConnectStartResult> {
    const key = connectKey(seat, provider, target?.id)
    await this.cancel(seat, provider, target?.id)
    const home = target?.home ?? this.deps.seats.homeFor(seat, provider)
    const signIn = provider === 'antigravity' && !target ? antigravity ?? savedBrowserSignIn(home) : null
    if (signIn?.method === 'oauth-business') return this.startEnterprise(seat, key, home, signIn)
    const seatHome = target ? home : seat.kind === 'host-login' ? null : home
    const spec = loginCommand(provider, home)
    const run = target ? launchedProcess(target.launch, target.binaryPath, spec.args)
      : provider === 'antigravity' ? await antigravityLoginProcess(home, spec.args)
      : launchProcess(spec.command, spec.args, { FORCE_COLOR: '0', ...seatEnv(provider, seatHome) })
    const { env } = run
    env.PATH = `${this.deps.seats.shimBinDir()}${delimiter}${env.PATH ?? ''}`
    delete env.CLAUDE_CODE_OAUTH_TOKEN
    delete env.ANTHROPIC_API_KEY
    delete env.OPENAI_API_KEY

    await this.refuseOldClaude(seat, provider, run, spec.args.length, target)

    const cwd = resolveHomePath(home)
    const child = this.spawnProcess(run.file, run.args, {
      cwd,
      stdio: ['pipe', 'pipe', 'pipe'],
      detached: process.platform !== 'win32',
      env,
    })
    const entry: ActiveConnect = {
      child, output: '', verification: null, settle: () => {}, done: Promise.resolve(),
      startedAt: Date.now(), firstOutputAt: null, outputBytes: 0, stoppedBy: null,
    }
    entry.done = new Promise<void>((resolve) => { entry.settle = resolve })
    this.active.set(key, entry)
    void (target ? target.changed('connecting') : this.deps.seats.markConnecting(seat, provider))
    log.info('seat_connect_started', {
      seat: seatKey(seat), provider, command: spec.display, file: run.file, args: run.args, cwd, pid: child.pid,
      envNames: Object.keys(env).filter((name) => CONNECTION_ENV_NAME.test(name)).sort(),
    })

    let resolveVerification: (result: SeatConnectStartResult) => void = () => {}
    let rejectVerification: (error: Error) => void = () => {}
    const verification = new Promise<SeatConnectStartResult>((resolve, reject) => {
      resolveVerification = resolve
      rejectVerification = reject
    })
    const onOutput = (chunk: Buffer | string) => {
      entry.firstOutputAt ??= Date.now()
      entry.outputBytes += chunk.length
      entry.output = `${entry.output}${chunk.toString()}`.slice(-8_192)
      if (entry.verification) return
      const text = entry.output.replace(TERMINAL_CODES_RE, '')
      const googleUrl = provider === 'antigravity' ? antigravitySignInUrl(text) : null
      const parsed = googleUrl ? { url: googleUrl, requiresCodeInput: true } : provider === 'antigravity' ? null : parseAgentSignInVerification(text)
      if (!parsed) return
      const result: SeatConnectStartResult = {
        verificationUrl: parsed.url,
        requiresCodeInput: parsed.requiresCodeInput === true || provider !== 'codex',
      }
      if (parsed.code) result.userCode = parsed.code
      entry.verification = result
      resolveVerification(result)
    }
    child.stdout?.on('data', onOutput)
    child.stderr?.on('data', onOutput)

    const timeout = setTimeout(() => {
      log.warn('seat_connect_timed_out', { seat: seatKey(seat), provider })
      entry.stoppedBy = 'timeout'
      terminateProcessTree(child, 'SIGTERM')
    }, this.deps.connectTimeoutMs ?? CONNECT_TIMEOUT_MS)
    timeout.unref()

    const acceptedOnExit = signIn?.method === 'oauth-personal'
    const finish = async (outcome: ConnectOutcome): Promise<void> => {
      clearTimeout(timeout)
      if (this.active.get(key) === entry) this.active.delete(key)
      const tail = entry.output.replace(TERMINAL_CODES_RE, '').trim().split(/\r?\n/).filter(Boolean).slice(-3).join('\n')
      log.info('seat_connect_ended', { seat: seatKey(seat), provider, pid: child.pid, ...endedFacts(entry, outcome) })
      const stopped = 'error' in outcome ? null : stoppedMessage(provider, entry.stoppedBy, outcome.signal)
      try {
        if ('error' in outcome) {
          await (target ? target.changed('failed', outcome.error.message) : this.deps.seats.markFailed(seat, provider, outcome.error.message))
          rejectVerification(outcome.error)
        } else if (stopped) {
          await (target ? target.changed('failed', stopped) : this.deps.seats.markFailed(seat, provider, stopped))
          rejectVerification(new Error(stopped))
        } else if (outcome.code !== 0) {
          const message = `${seatProviderLabel(provider)} sign-in exited with code ${outcome.code ?? 'unknown'}${tail ? `:\n${tail}` : ''}`
          await (target ? target.changed('failed', message) : this.deps.seats.markFailed(seat, provider, message))
          rejectVerification(new Error(message))
        } else if (!acceptedOnExit && !(target ? await target.verify() : signIn ? antigravitySignedIn(home, signIn) : await this.verifyLogin(provider, seatHome))) {
          const message = `${seatProviderLabel(provider)} sign-in finished, but no credential was saved for your seat.`
          await (target ? target.changed('failed', message) : this.deps.seats.markFailed(seat, provider, message))
          rejectVerification(new Error(message))
        } else {
          const record = acceptedOnExit ? { ...signIn, verifiedAt: Date.now() } : signIn ?? undefined
          await (target ? target.changed('connected') : this.deps.seats.markConnected(seat, provider, 'login', record))
        }
      } finally {
        entry.settle()
      }
    }
    child.once('error', (error) => void finish({ error }))
    child.once('close', (code, signal) => void finish({ code, signal }))

    const startTimeout = new Promise<never>((_, reject) => {
      const waitedMs = this.deps.verificationTimeoutMs ?? VERIFICATION_TIMEOUT_MS
      const timer = setTimeout(() => {
        entry.stoppedBy = 'no-link'
        log.warn('seat_connect_no_link', {
          seat: seatKey(seat), provider, pid: child.pid, waitedMs, outputBytes: entry.outputBytes,
          output: entry.output.replace(TERMINAL_CODES_RE, '').trim().slice(-2_000),
        })
        reject(new Error(`${seatProviderLabel(provider)} did not print a sign-in link.`))
      }, waitedMs)
      timer.unref()
      void entry.done.then(() => clearTimeout(timer))
    })
    try {
      return await Promise.race([verification, startTimeout])
    } catch (error) {
      terminateProcessTree(child, 'SIGTERM')
      throw error
    }
  }

  private async refuseOldClaude(seat: Seat, provider: SeatProvider, run: LaunchedProcess, loginArgCount: number, target?: InstanceConnectTarget): Promise<void> {
    if (provider !== 'claude-code') return
    const version = await this.readVersion(run.file, [...run.args.slice(0, run.args.length - loginArgCount), '--version'], run.env)
    if (!version || !isOlderVersion(version, CLAUDE_AUTH_LOGIN_VERSION)) return
    const message = `Claude Code ${version} is too old to sign in from Solus. Update it to ${CLAUDE_AUTH_LOGIN_VERSION} or later with \`claude update\`.`
    log.warn('seat_connect_cli_too_old', { seat: seatKey(seat), provider, version, file: run.file })
    await (target ? target.changed('failed', message) : this.deps.seats.markFailed(seat, provider, message))
    throw new Error(message)
  }

  private async startEnterprise(seat: Seat, key: string, profile: string, signIn: Extract<AntigravityBrowserSignIn, { method: 'oauth-business' }>): Promise<SeatConnectStartResult> {
    void this.deps.seats.markConnecting(seat, 'antigravity')
    const record = { method: 'oauth-business' as const, gcpProject: signIn.gcpProject, gcpLocation: signIn.gcpLocation }
    let flow: EnterpriseSignIn
    try {
      flow = await (this.deps.startEnterprise ?? startEnterpriseSignIn)({
        profile,
        gcpProject: signIn.gcpProject,
        gcpLocation: signIn.gcpLocation,
        launch: launchOptions(),
        browserHelper: join(this.deps.seats.shimBinDir(), ANTIGRAVITY_BROWSER_HELPER),
        shimBin: this.deps.seats.shimBinDir(),
      })
    } catch (error) {
      if (error instanceof EnterpriseAlreadySignedIn) await this.deps.seats.markConnected(seat, 'antigravity', 'login', { ...record, verifiedAt: Date.now() })
      else await this.deps.seats.markFailed(seat, 'antigravity', error instanceof Error ? error.message : String(error))
      throw error
    }
    this.enterprise.set(key, flow)
    log.info('seat_connect_started', { seat: seatKey(seat), provider: 'antigravity', command: 'agy acp authenticate oauth-business' })
    flow.done.then(
      () => this.deps.seats.markConnected(seat, 'antigravity', 'login', { ...record, verifiedAt: Date.now() }),
      (error: Error) => this.deps.seats.markFailed(seat, 'antigravity', error.message),
    ).catch(() => {}).finally(() => {
      if (this.enterprise.get(key) === flow) this.enterprise.delete(key)
    })
    return { verificationUrl: flow.verificationUrl, requiresCodeInput: true, input: 'redirect-url' }
  }

  async submitCode(seat: Seat, provider: SeatProvider, code: string, instanceId?: string): Promise<void> {
    const flow = this.enterprise.get(connectKey(seat, provider, instanceId))
    if (flow) return flow.submit(code)
    const entry = this.active.get(connectKey(seat, provider, instanceId))
    const stdin = entry?.child.stdin
    if (!stdin?.writable) throw new Error(`${seatProviderLabel(provider)} sign-in is not waiting for a code.`)
    stdin.write(`${coerceAgentSignInCode(code)}\n`)
  }

  async cancel(seat: Seat, provider: SeatProvider, instanceId?: string): Promise<boolean> {
    const flow = this.enterprise.get(connectKey(seat, provider, instanceId))
    if (flow) {
      flow.cancel()
      await flow.done.catch(() => {})
      return true
    }
    const entry = this.active.get(connectKey(seat, provider, instanceId))
    if (!entry) return false
    entry.stoppedBy = 'cancel'
    terminateProcessTree(entry.child, 'SIGTERM')
    await entry.done
    return true
  }

  async stopAll(): Promise<void> {
    for (const flow of this.enterprise.values()) flow.cancel()
    const entries = [...this.active.values()]
    for (const entry of entries) {
      entry.stoppedBy = 'shutdown'
      terminateProcessTree(entry.child, 'SIGTERM')
    }
    await Promise.all(entries.map((entry) => entry.done))
  }
}

interface ActiveConnect {
  child: ChildProcess
  output: string
  verification: SeatConnectStartResult | null
  settle: () => void
  done: Promise<void>
  startedAt: number
  firstOutputAt: number | null
  outputBytes: number
  stoppedBy: 'no-link' | 'timeout' | 'cancel' | 'shutdown' | null
}

type ConnectOutcome = { code: number | null; signal: NodeJS.Signals | null } | { error: Error }

function endedFacts(entry: ActiveConnect, outcome: ConnectOutcome) {
  return {
    ...('error' in outcome ? { error: outcome.error.message } : { code: outcome.code, signal: outcome.signal }),
    stoppedBy: entry.stoppedBy,
    elapsedMs: Date.now() - entry.startedAt,
    firstOutputMs: entry.firstOutputAt === null ? null : entry.firstOutputAt - entry.startedAt,
    outputBytes: entry.outputBytes,
    linkFound: entry.verification !== null,
  }
}

function stoppedMessage(provider: SeatProvider, stoppedBy: ActiveConnect['stoppedBy'], signal: NodeJS.Signals | null): string | null {
  if (stoppedBy === 'no-link') return `${seatProviderLabel(provider)} did not print a sign-in link.`
  return stoppedBy || signal ? 'Sign-in was cancelled.' : null
}

function readLaunchVersion(file: string, args: string[], env: NodeJS.ProcessEnv): Promise<string | null> {
  return new Promise((resolve) => {
    execFile(file, args, { env, timeout: VERSION_TIMEOUT_MS, windowsHide: true, maxBuffer: 64 * 1024 }, (error, stdout) => {
      resolve(error ? null : parseProviderVersion(stdout))
    })
  })
}

function savedBrowserSignIn(profile: string): AntigravityBrowserSignIn {
  const auth = antigravityAuthOf(profile)
  return auth.method === 'oauth-business' && auth.gcpProject && auth.gcpLocation
    ? { method: 'oauth-business', gcpProject: auth.gcpProject, gcpLocation: auth.gcpLocation }
    : { method: 'oauth-personal' }
}

function connectKey(seat: Seat, provider: SeatProvider, instanceId?: string): string {
  return `${seatKey(seat)}\n${provider}${instanceId ? `\n${instanceId}` : ''}`
}

function loginCommand(provider: SeatProvider, home: string) {
  switch (provider) {
    case 'claude-code': return { command: 'claude', args: ['auth', 'login'], display: 'claude auth login' }
    case 'codex': return { command: 'codex', args: ['login', '--device-auth'], display: 'codex login --device-auth' }
    case 'antigravity': return { command: ANTIGRAVITY_COMMAND, args: antigravityArgs(home, { login: true }), display: 'agy acp --login' }
  }
}

async function antigravityLoginProcess(profile: string, args: string[]): Promise<LaunchedProcess> {
  const base = launchOptions()
  prepareAntigravityProfile(profile, { method: 'oauth-personal' }, base.user ?? null)
  const binary = base.user ? null : await resolveHostAntigravity()
  return launchedProcess({ ...base, env: antigravityEnvironment(base.env, profile, { method: 'oauth-personal' }) }, binary ?? ANTIGRAVITY_COMMAND, args)
}

export function parseAgentSignInVerification(output: string): { url: string; code?: string; requiresCodeInput?: boolean } | null {
  const text = output.replace(TERMINAL_CODES_RE, '')
  const urls = [...text.matchAll(/https?:\/\/[^\s<>"')\]]+/gi)]
  const lastUrl = urls.at(-1)
  const url = lastUrl?.[0]?.replace(/[.,;:]+$/, '')
  const codePatterns = [
    /enter\s+(?:this\s+)?(?:one[- ]time\s+)?code(?:[ \t]*\([^)\r\n]*\))?[ \t]*(?:is|:)?[ \t]*\r?\n[ \t]*([A-Z0-9][A-Z0-9-]{3,31})/i,
    /(?:verification|device)\s+code\s*(?:is|:)\s*([A-Z0-9][A-Z0-9-]{3,31})/i,
    /\bcode\s*(?:is|:)\s*([A-Z0-9][A-Z0-9-]{3,31})/i,
  ]
  const code = codePatterns
    .map((pattern) => pattern.exec(text)?.[1])
    .find((candidate): candidate is string => !!candidate)
  if (url && code) return { url, code }
  const isUrlComplete = !!lastUrl && lastUrl.index + lastUrl[0].length < text.length
  if (url && isUrlComplete && /browser\s+didn['’]?t\s+open,\s*visit/i.test(text)) {
    return { url, requiresCodeInput: true }
  }
  return null
}

export function coerceAgentSignInCode(value: string): string {
  const code = value.trim()
  if (!code) throw new Error('Sign-in code is required.')
  if (code.length > 4_096 || [...code].some((character) => character === '\r' || character === '\n' || character === '\0')) {
    throw new Error('Sign-in code is invalid.')
  }
  return code
}

export function terminateProcessTree(child: ChildProcess, signal: NodeJS.Signals): void {
  if (process.platform === 'win32' && child.pid) {
    execFile('taskkill', ['/T', '/F', '/PID', String(child.pid)], { windowsHide: true }, () => {})
    return
  }
  if (child.pid) {
    try {
      process.kill(-child.pid, signal)
      return
    } catch {
    }
  }
  child.kill(signal)
}
