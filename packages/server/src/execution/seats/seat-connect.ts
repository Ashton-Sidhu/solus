import { execFile, spawn as nodeSpawn, type ChildProcess } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import type { Seat, SeatConnectStartResult, SeatProvider } from '@solus/contracts/seats'
import { isOlderVersion } from '@solus/contracts/version'
import { resolveHostAntigravity, launchOptions, launchProcess, launchedProcess, type LaunchedProcess, type LaunchOptions } from '../../cli-env'
import { ANTIGRAVITY_COMMAND, antigravityArgs, antigravitySignInUrl } from '../agents/acp/antigravity'
import { antigravityAuthOf, antigravityEnvironment, antigravitySignedIn, prepareAntigravityProfile } from '../agents/acp/antigravity-auth'
import { CodexAppServerClient } from '../agents/codex/codex-agent'
import { CodexSignIn } from './codex-sign-in'
import { EnterpriseAlreadySignedIn, startEnterpriseSignIn, type EnterpriseSignIn, type EnterpriseSignInOptions } from './antigravity-enterprise-sign-in'
import { ANTIGRAVITY_BROWSER_HELPER, BROWSER_LINK_FILE_VARIABLE } from './seat-manager'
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

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]'])

const CONNECTION_ENV_NAME = /^(?:HTTPS?_PROXY|ALL_PROXY|NO_PROXY|NODE_OPTIONS|NODE_EXTRA_CA_CERTS|SSL_CERT_(?:FILE|DIR)|(?:CLAUDE|ANTHROPIC|CODEX|OPENAI|GEMINI)_\w+)$/i
const TERMINAL_CODES_RE = new RegExp(`${ESC}\\[[0-9;]*m|${ESC}\\][^${BEL}${ESC}]*(?:${BEL}|${ESC}\\\\|$)`, 'g')

export type SpawnProcess = (command: string, args: string[], options: Parameters<typeof nodeSpawn>[2]) => ChildProcess
export type ReadVersion = (file: string, args: string[], env: NodeJS.ProcessEnv) => Promise<string | null>

export interface SeatConnectOptions {
  antigravity?: AntigravityBrowserSignIn
  browserOnHost?: boolean
  email?: string
}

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
  private readonly codex = new Map<string, { flow: CodexSignIn; done: Promise<void> }>()
  private readonly enterprise = new Map<string, EnterpriseSignIn>()
  private readonly spawnProcess: SpawnProcess
  private readonly verifyLogin: (provider: SeatProvider, home: string | null) => Promise<boolean>
  private readonly readVersion: ReadVersion
  private readonly readLoginHelp: ReadVersion
  private readonly emailFlags = new Map<string, Promise<boolean | null>>()

  constructor(private readonly deps: {
    seats: SeatStore
    spawnProcess?: SpawnProcess
    verifyLogin?: (provider: SeatProvider, home: string | null) => Promise<boolean>
    readVersion?: ReadVersion
    readLoginHelp?: ReadVersion
    connectTimeoutMs?: number
    verificationTimeoutMs?: number
    startEnterprise?: (options: EnterpriseSignInOptions) => Promise<EnterpriseSignIn>
  }) {
    this.spawnProcess = deps.spawnProcess ?? nodeSpawn
    this.verifyLogin = deps.verifyLogin ?? providerLoginConnected
    this.readVersion = deps.readVersion ?? readLaunchVersion
    this.readLoginHelp = deps.readLoginHelp ?? readLaunchHelp
  }

  async start(seat: Seat, provider: SeatProvider, target?: InstanceConnectTarget, options: SeatConnectOptions = {}): Promise<SeatConnectStartResult> {
    try {
      return await this.launchSignIn(seat, provider, target, options)
    } catch (error) {
      log.warn('seat_connect_start_failed', { seat: seatKey(seat), provider, instance: !!target, error: error instanceof Error ? error.message : String(error) })
      throw error
    }
  }

  private async launchSignIn(seat: Seat, provider: SeatProvider, target: InstanceConnectTarget | undefined, options: SeatConnectOptions): Promise<SeatConnectStartResult> {
    const { antigravity } = options
    const key = connectKey(seat, provider, target?.id)
    if (provider === 'codex') return this.startCodex(seat, key, target, options.browserOnHost === true)
    await this.cancel(seat, provider, target?.id)
    const home = target?.home ?? this.deps.seats.homeFor(seat, provider)
    const signIn = provider === 'antigravity' && !target ? antigravity ?? savedBrowserSignIn(home) : null
    if (signIn?.method === 'oauth-business') return this.startEnterprise(seat, key, home, signIn)
    const seatHome = target ? home : seat.kind === 'host-login' ? null : home
    const spec = loginCommand(provider, home)
    const login = await loginProcess(provider, spec, home, seatHome, target)
    const { env } = login
    env.PATH = `${this.deps.seats.shimBinDir()}${delimiter}${env.PATH ?? ''}`
    delete env.CLAUDE_CODE_OAUTH_TOKEN
    delete env.ANTHROPIC_API_KEY
    delete env.OPENAI_API_KEY

    const version = await this.refuseOldClaude(seat, provider, login, spec.args.length, target)
    const { run, loggedArgs, linkFile, emailState } = await this.claudeRelay(seat, provider, target, login, spec.args.length, version, options)

    const cwd = resolveHomePath(home)
    const child = this.spawnProcess(run.file, run.args, {
      cwd,
      stdio: ['pipe', 'pipe', 'pipe'],
      detached: process.platform !== 'win32',
      env,
    })
    const entry: ActiveConnect = {
      child, output: '', verification: null, settle: () => {}, done: Promise.resolve(),
      startedAt: Date.now(), firstOutputAt: null, linkAt: null, outputBytes: 0, codesSubmitted: 0, stoppedBy: null,
    }
    entry.done = new Promise<void>((resolve) => { entry.settle = resolve })
    this.active.set(key, entry)
    void (target ? target.changed('connecting') : this.deps.seats.markConnecting(seat, provider))
    log.info('seat_connect_started', {
      seat: seatKey(seat), provider, command: spec.display, file: run.file, args: loggedArgs, cwd, pid: child.pid,
      email: emailState, browserOnHost: !!linkFile,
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
      const result = verificationResult(parsed, linkFile)
      entry.verification = result
      entry.linkAt = Date.now()
      log.info('seat_connect_link_ready', { seat: seatKey(seat), provider, pid: child.pid, ...linkFacts(entry, result, linkFile) })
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
      if (linkFile) rmSync(linkFile, { force: true })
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

  private async startCodex(seat: Seat, key: string, target: InstanceConnectTarget | undefined, browserOnHost: boolean): Promise<SeatConnectStartResult> {
    while (this.codex.has(key)) await this.cancel(seat, 'codex', target?.id)
    const home = target?.home ?? (seat.kind === 'host-login' ? null : this.deps.seats.homeFor(seat, 'codex'))
    const launch = target?.launch ?? launchOptions(seatEnv('codex', home))
    const env = { ...launch.env }
    delete env.OPENAI_API_KEY
    delete env.CODEX_API_KEY
    const client = new CodexAppServerClient({ launch: { ...launch, env }, binaryPath: target?.binaryPath ?? 'codex' })
    const flow = new CodexSignIn()
    const done = (async () => {
      try {
        await (target ? target.changed('connecting') : this.deps.seats.markConnecting(seat, 'codex'))
        await flow.run(client, browserOnHost, this.deps.connectTimeoutMs ?? CONNECT_TIMEOUT_MS)
        await (target ? target.changed('connected') : this.deps.seats.markConnected(seat, 'codex', 'login'))
      } catch (error) {
        flow.verification.reject(error)
        const message = error instanceof Error ? error.message : 'Codex sign-in failed.'
        await (target ? target.changed('failed', message) : this.deps.seats.markFailed(seat, 'codex', message))
      }
    })().finally(() => this.codex.delete(key))
    this.codex.set(key, { flow, done })
    void done.catch((error) => log.warn('codex_sign_in_state_failed', { error: String(error) }))
    return flow.verification.promise
  }

  private async claudeRelay(
    seat: Seat,
    provider: SeatProvider,
    target: InstanceConnectTarget | undefined,
    login: LaunchedProcess,
    loginArgCount: number,
    version: string | null,
    options: SeatConnectOptions,
  ): Promise<{ run: LaunchedProcess; loggedArgs: string[]; linkFile: string | null; emailState?: LoginEmailState }> {
    if (provider !== 'claude-code' || target) return { run: login, loggedArgs: login.args, linkFile: null }
    const { email, state: emailState } = await this.loginEmail(seat, options.email, login, loginArgCount, version)
    const run = email ? { ...login, args: [...login.args, '--email', email] } : login
    const linkFile = options.browserOnHost ? join(tmpdir(), `solus-browser-link-${randomUUID()}`) : null
    if (linkFile) run.env[BROWSER_LINK_FILE_VARIABLE] = linkFile
    return { run, loggedArgs: login.args, linkFile, emailState }
  }

  private async loginEmail(seat: Seat, requested: string | undefined, run: LaunchedProcess, loginArgCount: number, version: string | null): Promise<{ email: string | null; state: LoginEmailState }> {
    const machineEmail = (await this.deps.seats.claudeLogin(seat).catch(() => null))?.email
    const email = machineEmail ?? requested
    if (!email) return { email: null, state: 'none' }
    if (!EMAIL_RE.test(email)) return { email: null, state: 'invalid' }
    const base = run.args.slice(0, run.args.length - loginArgCount)
    const key = `${run.file}\n${base.join(' ')}\n${version ?? ''}`
    let supported = this.emailFlags.get(key)
    if (!supported) {
      supported = this.readLoginHelp(run.file, [...base, 'auth', 'login', '--help'], run.env).then((help) => help === null ? null : help.includes('--email'))
      this.emailFlags.set(key, supported)
    }
    const flag = await supported
    if (flag === null) this.emailFlags.delete(key)
    if (!flag) return { email: null, state: flag === null ? 'help-unreadable' : 'flag-unsupported' }
    return { email, state: machineEmail ? 'machine-login' : 'account' }
  }

  private async refuseOldClaude(seat: Seat, provider: SeatProvider, run: LaunchedProcess, loginArgCount: number, target?: InstanceConnectTarget): Promise<string | null> {
    if (provider !== 'claude-code') return null
    const version = await this.readVersion(run.file, [...run.args.slice(0, run.args.length - loginArgCount), '--version'], run.env)
    if (!version || !isOlderVersion(version, CLAUDE_AUTH_LOGIN_VERSION)) return version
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
    if (!entry || !stdin?.writable) {
      log.warn('seat_connect_code_not_waiting', { seat: seatKey(seat), provider, active: !!entry })
      throw new Error(`${seatProviderLabel(provider)} sign-in is not waiting for a code.`)
    }
    stdin.write(`${coerceAgentSignInCode(code)}\n`)
    entry.codesSubmitted += 1
    log.info('seat_connect_code_submitted', {
      seat: seatKey(seat), provider, pid: entry.child.pid, attempt: entry.codesSubmitted,
      sinceLinkMs: entry.linkAt === null ? null : Date.now() - entry.linkAt,
    })
  }

  async cancel(seat: Seat, provider: SeatProvider, instanceId?: string): Promise<boolean> {
    const key = connectKey(seat, provider, instanceId)
    const codex = this.codex.get(key)
    if (codex) {
      codex.flow.cancel()
      await codex.done
      return true
    }
    const flow = this.enterprise.get(key)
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
    const codex = [...this.codex.values()]
    for (const { flow } of codex) flow.cancel()
    for (const flow of this.enterprise.values()) flow.cancel()
    const entries = [...this.active.values()]
    for (const entry of entries) {
      entry.stoppedBy = 'shutdown'
      terminateProcessTree(entry.child, 'SIGTERM')
    }
    await Promise.all([...codex, ...entries].map((entry) => entry.done))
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
  linkAt: number | null
  outputBytes: number
  codesSubmitted: number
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
    flow: entry.verification ? signInFlowOf(entry.verification) : null,
    codesSubmitted: entry.codesSubmitted,
  }
}

type LoginEmailState = 'machine-login' | 'account' | 'none' | 'invalid' | 'flag-unsupported' | 'help-unreadable'

function signInFlowOf(result: SeatConnectStartResult): 'host-callback' | 'device-code' | 'paste-code' | 'browser' {
  if (result.finishesInBrowser) return 'host-callback'
  if (result.userCode) return 'device-code'
  return result.requiresCodeInput ? 'paste-code' : 'browser'
}

function linkFacts(entry: ActiveConnect, result: SeatConnectStartResult, linkFile: string | null) {
  const facts = { flow: signInFlowOf(result), linkMs: (entry.linkAt ?? entry.startedAt) - entry.startedAt }
  if (!linkFile || result.finishesInBrowser) return facts
  return { ...facts, callbackFallback: existsSync(linkFile) ? 'not-loopback' : 'no-browser-link' }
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

function readLaunchHelp(file: string, args: string[], env: NodeJS.ProcessEnv): Promise<string | null> {
  return new Promise((resolve) => {
    execFile(file, args, { env, timeout: VERSION_TIMEOUT_MS, windowsHide: true, maxBuffer: 64 * 1024 }, (error, stdout) => {
      resolve(error ? null : String(stdout))
    })
  })
}

async function loginProcess(
  provider: SeatProvider,
  spec: { command: string; args: string[] },
  home: string,
  seatHome: string | null,
  target: InstanceConnectTarget | undefined,
): Promise<LaunchedProcess> {
  if (target) return launchedProcess(target.launch, target.binaryPath, spec.args)
  if (provider === 'antigravity') return antigravityLoginProcess(home, spec.args)
  return launchProcess(spec.command, spec.args, { FORCE_COLOR: '0', ...seatEnv(provider, seatHome) })
}

function verificationResult(
  parsed: { url: string; code?: string },
  linkFile: string | null,
): SeatConnectStartResult {
  const hostLink = linkFile ? callbackLinkIn(linkFile) : null
  const result: SeatConnectStartResult = hostLink
    ? { verificationUrl: hostLink, requiresCodeInput: false, finishesInBrowser: true }
    : { verificationUrl: parsed.url, requiresCodeInput: true }
  if (parsed.code) result.userCode = parsed.code
  return result
}

export function callbackLinkIn(file: string): string | null {
  let link: string
  try {
    link = readFileSync(file, 'utf8').trim()
  } catch {
    return null
  }
  try {
    const redirect = new URL(new URL(link).searchParams.get('redirect_uri') ?? '')
    return redirect.protocol === 'http:' && LOOPBACK_HOSTS.has(redirect.hostname) ? link : null
  } catch {
    return null
  }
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

function loginCommand(provider: Exclude<SeatProvider, 'codex'>, home: string) {
  switch (provider) {
    case 'claude-code': return { command: 'claude', args: ['auth', 'login'], display: 'claude auth login' }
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
