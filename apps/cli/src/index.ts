import { runHostCommand } from './lib/hosts'
import { runMcpCommand } from './lib/mcp'
import { superviseServer } from './lib/server-supervisor'
import { spawn } from 'child_process'
import type { ChildProcess } from 'child_process'
import { existsSync, mkdirSync } from 'fs'
import { dirname, join } from 'path'
import { createAdminHeaders, readSigningKey } from './lib/admin-auth'
import { parseMachineAddress, readCloudMachineRecord } from './lib/cloud-machine'
import { onboard, takeSetupLinkCode, type OnboardingDeps } from './lib/onboarding'
import { enrollCloudMachine } from './lib/cloud-machine-enrollment'
import { followFile, readLastLines } from './lib/logs'
import { setUpProvider } from './lib/provider-login'
import { isInteractive, terminalPrompter } from './lib/prompts'
import { renderQrAscii } from './lib/qr'
import { DESKTOP_USAGE, desktopRefusal, isDesktopCli } from './lib/desktop-commands'
import { defaultDataDir, defaultRuntimeDir, isProcessAlive, localConnectHost, readLockFile, runtimePaths, type RuntimePaths, type ServerLock } from './lib/runtime'
import { checkPolicyFile, showPolicy, systemPolicyShowDeps } from './lib/policy'
import { runUpdate } from './lib/remote-update-client'
import { runSetup, serviceEnvFor } from './lib/setup'
import { reportStatus } from './lib/status'
import { restartService, serviceStatus, startService, stopService, uninstallService } from './lib/service'
import { bestEndpoint, extractGitCredentialAction, formatPairBlock, hostForUrl, parseFlags, parsePort } from '@solus/contracts/entrypoint'
import { hostedPairLink } from '@solus/client-core/pairing'
import packageJson from '../../../package.json'

interface CommonOptions {
  dataDir: string
}

interface PairOptions extends CommonOptions {
  tailscale: boolean
  tailscaleServePort: number
}

interface StartOptions extends CommonOptions {
  host?: string
  port?: string
  remoteAccess?: 'off' | 'private' | 'any'
}

interface SetupOptions extends CommonOptions {
  /** A link code from Solus; connects the server once the service is healthy. */
  link?: string
  /** This machine's own HTTPS address: the internet reaches the server there, with no tunnel. */
  address?: string
  /** The account plane to sign in to when no code names one; the default is Solus Cloud. */
  cloudUrl?: string
}

interface LogsOptions extends CommonOptions {
  lines: number
}

interface AuthSessionCreateOptions extends CommonOptions {
  json: boolean
  deviceLabel?: string
}

interface GitCredentialOptions extends CommonOptions {
  delegationDeviceId?: string
  memberHome?: boolean
}

interface ChildExit {
  code: number | null
  signal: NodeJS.Signals | null
}

function waitForExit(child: ChildProcess): Promise<ChildExit> {
  return new Promise((resolve) => {
    child.once('exit', (code, signal) => resolve({ code, signal }))
  })
}

async function main(argv: string[]): Promise<void> {
  const [command, ...rest] = argv
  if (!command || command === '--help' || command === '-h') {
    printHelp()
    return
  }
  if (command === '--version' || command === '-v') {
    console.log(packageJson.version)
    return
  }
  const refusal = isDesktopCli() ? desktopRefusal(command) : null
  if (refusal) throw new Error(refusal)

  switch (command) {
    case 'start':
      await start(parseStartOptions(rest))
      return
    case 'logs':
      await logs(parseLogsOptions(rest))
      return
    case 'host':
      await runHostCommand(rest, console.log)
      return
    case 'pair':
      await pair(parsePairOptions(rest))
      return
    case 'mcp':
      await runMcpCommand(rest, console.log)
      return
    case 'auth':
      await auth(rest)
      return
    case 'git-credential':
      await gitCredential(rest)
      return
    case 'update':
      await update(parseCommonOptions(rest))
      return
    case 'setup':
      await setup(parseSetupOptions(rest))
      return
    case 'status':
      await status(parseCommonOptions(rest))
      return
    case 'service':
      await service(rest)
      return
    case 'policy':
      await policy(rest)
      return
    default:
      throw new Error(`Unknown command: ${command}`)
  }
}

function printHelp(): void {
  if (isDesktopCli()) {
    console.log(`solus ${packageJson.version}

${DESKTOP_USAGE}`)
    return
  }
  console.log(`solus ${packageJson.version}

Usage:
  solus setup [--data-dir PATH] [--link CODE] [--address URL] [--cloud-url URL]
                     --link: an enrollment code for an organization cloud machine.
                            Or put the code in SOLUS_LINK_CODE, which keeps it out of the process arguments
                     --address: the HTTPS address of this machine; without it the server gets a Cloudflare tunnel
  solus start [--data-dir PATH] [--host HOST] [--port PORT] [--remote-access off|private|any]
  solus status [--data-dir PATH]
  solus service <start|stop|restart|uninstall|status> [--data-dir PATH]
  solus logs [--data-dir PATH] [--lines N]
  solus host pair <url> [--code CODE | --code-file PATH] [--label NAME] [--data-dir PATH]
                     With no code, asks that host to approve this one and prints the check code
  solus host add-ssh <user@host> [--identity-file PATH] [--fix-key-permissions] [--json] [--data-dir PATH]
                     Adds a machine this host reaches over SSH; the key path is on this host
  solus host list [--json] [--data-dir PATH]
  solus host remove <installation-id> [--data-dir PATH]
  solus host approvals [--json] [--data-dir PATH]
  solus host approve <check-code> [--data-dir PATH]
  solus host deny <check-code> [--data-dir PATH]
  solus pair [--data-dir PATH] [--tailscale] [--tailscale-serve-port N]
  solus mcp [--data-dir PATH]
                     Prints the MCP addresses and the commands that connect Claude Code and Codex
  solus mcp code [--access read|write|full] [--data-dir PATH]
                     Prints a one-time pairing code that approves an outside app (default access: write)
  solus auth session create --json [--device-label LABEL] [--data-dir PATH]
  solus git-credential <get|store|erase> [--data-dir PATH] [--delegation DEVICE_ID | --member-home]
  solus update [--data-dir PATH]
  solus policy check FILE
  solus policy show [--data-dir PATH]
  solus --version
  solus --help`)
}

/** Starts the service, then enrolls with an organization code or prints pairing details. */
async function setup(opts: SetupOptions): Promise<void> {
  const paths = runtimePaths(opts.dataDir)
  await runSetup(paths, (line) => console.log(line))
  console.log('')
  await withOnboarding(paths, (deps) => onboard({ dataDir: opts.dataDir, cloudUrl: opts.cloudUrl, link: opts.link, address: opts.address }, deps))
}

async function withOnboarding(paths: RuntimePaths, run: (deps: OnboardingDeps) => Promise<void>): Promise<void> {
  const prompter = isInteractive() ? terminalPrompter() : null
  try {
    await run({
      prompter,
      log: (line) => console.log(line),
      enroll: enrollCloudMachine,
      cloudMachine: readCloudMachineRecord,
      pairLines: () => pairLines(paths, { dataDir: paths.dataDir, tailscale: false, tailscaleServePort: 443 }),
      setUpProvider,
    })
  } finally {
    prompter?.close()
  }
}

async function status(opts: CommonOptions): Promise<void> {
  await reportStatus(runtimePaths(opts.dataDir), (line) => console.log(line))
}

async function service(args: string[]): Promise<void> {
  const [subcommand, ...rest] = args
  const paths = runtimePaths(parseCommonOptions(rest).dataDir)
  const env = serviceEnvFor(paths)
  switch (subcommand) {
    case 'start':
      startService(env)
      console.log('Solus service started.')
      return
    case 'stop':
      stopService(env)
      console.log('Solus service stopped.')
      return
    case 'restart':
      restartService(env)
      console.log('Solus service restarted.')
      return
    case 'uninstall':
      uninstallService(env)
      console.log(`Solus service removed. Data in ${paths.dataDir} was kept.`)
      return
    case 'status': {
      const svc = serviceStatus(env)
      console.log(`Service: ${svc.installed ? (svc.active ? 'active' : svc.enabled ? 'enabled, not running' : 'installed, disabled') : 'not installed'}`)
      if (svc.detail) console.log(`  ${svc.detail}`)
      return
    }
    default:
      throw new Error('Unknown service command. Expected: solus service <start|stop|restart|uninstall|status>')
  }
}

/** Managed policy for administrators (plans/030 §7). */
async function policy(args: string[]): Promise<void> {
  const [subcommand, ...rest] = args
  if (subcommand === 'check') {
    const [file, ...extra] = rest
    if (!file || file.startsWith('-') || extra.length) throw new Error('Usage: solus policy check FILE')
    process.exitCode = checkPolicyFile(file, (line) => console.log(line))
    return
  }
  if (subcommand === 'show') {
    const paths = runtimePaths(parseCommonOptions(rest).dataDir)
    process.exitCode = await showPolicy(systemPolicyShowDeps(paths), (line) => console.log(line))
    return
  }
  throw new Error('Unknown policy command. Expected: solus policy <check FILE|show>')
}

/** The linking steps of `solus setup`, for a server that is already running. */
async function start(opts: StartOptions): Promise<void> {
  const paths = runtimePaths(opts.dataDir)
  mkdirSync(paths.dataDir, { recursive: true })
  mkdirSync(dirname(paths.logFile), { recursive: true })

  process.exitCode = await superviseServer({
    runtimeDir: defaultRuntimeDir(),
    dataDir: opts.dataDir,
    env: serverEnv(opts),
    restartOnCrash: process.env.SOLUS_SUPERVISOR_RESTARTS === '1',
  })
}


async function logs(opts: LogsOptions): Promise<void> {
  const paths = runtimePaths(opts.dataDir)
  if (!existsSync(paths.logFile)) {
    console.log(`No log file yet: ${paths.logFile}`)
    return
  }
  const { text, end } = readLastLines(paths.logFile, opts.lines)
  process.stdout.write(text)
  // The file watch keeps the process alive until Ctrl+C, as `tail -f` does.
  followFile(paths.logFile, end, (chunk) => process.stdout.write(chunk))
}

async function pair(opts: PairOptions): Promise<void> {
  if (readCloudMachineRecord(opts.dataDir)) throw new Error('A cloud host has no pairing code. Members of its organization reach it through Solus.')
  console.log((await pairLines(runtimePaths(opts.dataDir), opts)).join('\n'))
}

async function pairLines(paths: RuntimePaths, opts: PairOptions): Promise<string[]> {
  const lock = readLockFile(paths.lockFile)
  if (!lock || !isProcessAlive(lock.pid)) throw new Error('Solus server is not running')

  const signingKey = readSigningKey(paths.dataDir)
  if (!signingKey) throw new Error(`No server signing key found at ${join(paths.dataDir, 'server-keys.json')}`)

  let serveUrl: string | null = null
  if (opts.tailscale) {
    const serveResponse = await fetch(`${serverBaseUrl(lock)}/pair/serve`, {
      method: 'POST',
      headers: { ...createAdminHeaders(signingKey), 'Content-Type': 'application/json' },
      body: JSON.stringify({ port: opts.tailscaleServePort }),
    })
    const result = await serveResponse.json() as { url?: string; error?: string }
    if (!serveResponse.ok || !result.url) throw new Error(result.error ?? 'Tailscale HTTPS did not start.')
    serveUrl = result.url
  }

  const response = await fetch(`${serverBaseUrl(lock)}/pair/open`, {
    method: 'POST',
    headers: { ...createAdminHeaders(signingKey) },
  })
  const body = await response.json().catch(() => ({}))
  if (!response.ok) {
    throw new Error(`Could not create pair token: ${body?.error ?? response.statusText}`)
  }

  const endpoint = bestEndpoint(Array.isArray(body.endpoints) ? body.endpoints : []) ?? {
    host: localConnectHost(lock.host),
    port: lock.port,
  }
  const baseUrl = `http://${hostForUrl(endpoint.host)}:${endpoint.port}`
  if (serveUrl) {
    let ready = false
    for (let attempt = 0; attempt < 5; attempt++) {
      try {
        const probe = await fetch(`${serveUrl}/health`, { signal: AbortSignal.timeout(2500) })
        const health = await probe.json() as { installationId?: string }
        if (probe.ok && health.installationId === body.installationId) { ready = true; break }
      } catch { /* The first certificate can take time. */ }
      if (attempt < 4) await new Promise((resolve) => setTimeout(resolve, 1000))
    }
    if (!ready) throw new Error('Tailscale HTTPS did not answer as this host. Check `tailscale serve status`, then try again.')
  }
  const pairUrl = serveUrl ? hostedPairLink(serveUrl, body.token) : `${baseUrl}/pair#token=${body.token}`
  return [
    'Pair a client with this server',
    ...formatPairBlock(pairUrl, body.code, Number(body.expiresAt), body.fingerprint),
    ...(isLoopbackHost(endpoint.host)
      ? ['', 'This address works only on this computer. Use a network address or Tailscale to connect from another device.']
      : []),
    '',
    renderQrAscii(pairUrl),
    '',
    'Run `solus pair` for a new code.',
    ...(serveUrl ? [`To remove this mapping, run \`tailscale serve --https=${opts.tailscaleServePort} --set-path=/ off\`.`] : []),
  ]
}

function isLoopbackHost(host: string): boolean {
  const bare = hostForUrl(host).replace(/^\[|\]$/g, '')
  return bare === 'localhost' || bare === '::1' || bare.startsWith('127.')
}

async function auth(args: string[]): Promise<void> {
  if (args[0] !== 'session' || args[1] !== 'create') {
    throw new Error('Unknown auth command. Expected: solus auth session create')
  }
  const opts = parseAuthSessionCreateOptions(args.slice(2))
  const paths = runtimePaths(opts.dataDir)
  const childArgs = [
    paths.serverEntry,
    'auth', 'session', 'create',
    '--data-dir', opts.dataDir,
    ...(opts.json ? ['--json'] : []),
    ...(opts.deviceLabel ? ['--device-label', opts.deviceLabel] : []),
  ]
  const child = spawn(paths.nodePath, childArgs, { stdio: 'inherit' })
  const { code, signal } = await waitForExit(child)
  if (signal) process.exitCode = 1
  else process.exitCode = code ?? 1
}

async function gitCredential(args: string[]): Promise<void> {
  // Git appends the operation to the configured helper command, so it can trail flags.
  const { action, args: optionArgs } = extractGitCredentialAction(args, (value) => {
    if (value === 'get' || value === 'store' || value === 'erase') return value
    throw new Error('Unknown git-credential action. Expected: solus git-credential <get|store|erase>')
  })
  const opts = parseGitCredentialOptions(optionArgs)
  const paths = runtimePaths(opts.dataDir)
  const child = spawn(
    paths.nodePath,
    [
      paths.serverEntry,
      'git-credential', action,
      '--data-dir', opts.dataDir,
      ...(opts.delegationDeviceId ? ['--delegation', opts.delegationDeviceId] : []),
      ...(opts.memberHome ? ['--member-home'] : []),
    ],
    { stdio: 'inherit' },
  )
  const { code, signal } = await waitForExit(child)
  if (signal) process.exitCode = 1
  else process.exitCode = code ?? 1
}

async function update(opts: CommonOptions): Promise<void> {
  await runUpdate(runtimePaths(opts.dataDir), (line) => console.log(line))
}

function parseStartOptions(args: string[]): StartOptions {
  const opts: StartOptions = { dataDir: defaultDataDir() }
  parseFlags(args, {
    '--data-dir': { value: (value) => { opts.dataDir = value } },
    '--host': { value: (value) => { opts.host = value } },
    '--port': { value: (value) => { opts.port = String(parsePort(value, '--port')) } },
    '--remote-access': { value: (value) => {
      if (value !== 'off' && value !== 'private' && value !== 'any') throw new Error('--remote-access requires off, private, or any')
      opts.remoteAccess = value
    } },
  }, (arg) => new Error(`Unknown start option: ${arg}`))
  return opts
}

function parseCommonOptions(args: string[]): CommonOptions {
  const opts: CommonOptions = { dataDir: defaultDataDir() }
  parseFlags(args, {
    '--data-dir': { value: (value) => { opts.dataDir = value } },
  }, (arg) => new Error(`Unknown option: ${arg}`))
  return opts
}

function parsePairOptions(args: string[]): PairOptions {
  const opts: PairOptions = { dataDir: defaultDataDir(), tailscale: false, tailscaleServePort: 443 }
  parseFlags(args, {
    '--data-dir': { value: (value) => { opts.dataDir = value } },
    '--tailscale': { set: () => { opts.tailscale = true } },
    '--tailscale-serve-port': { value: (value) => {
      const port = parsePort(value, '--tailscale-serve-port')
      if (port === 0) throw new Error('The Tailscale HTTPS port must be from 1 to 65535.')
      opts.tailscaleServePort = port
      opts.tailscale = true
    } },
  }, (arg) => new Error(`Unknown pair option: ${arg}`))
  return opts
}

function parseSetupOptions(args: string[]): SetupOptions {
  const opts: SetupOptions = { dataDir: defaultDataDir() }
  parseFlags(args, {
    '--data-dir': { value: (value) => { opts.dataDir = value } },
    '--link': { value: (value) => { opts.link = value.trim() } },
    '--address': { value: (value) => { opts.address = parseMachineAddress(value) } },
    '--cloud-url': { value: (value) => { opts.cloudUrl = value } },
  }, (arg) => new Error(`Unknown setup option: ${arg}`))
  opts.link = takeSetupLinkCode(opts.link, process.env)
  return opts
}

function parseGitCredentialOptions(args: string[]): GitCredentialOptions {
  const opts: GitCredentialOptions = { dataDir: defaultDataDir() }
  parseFlags(args, {
    '--data-dir': { value: (value) => { opts.dataDir = value } },
    '--delegation': {
      value: (value) => {
        if (!value) throw new Error('--delegation requires a device ID')
        opts.delegationDeviceId = value
      },
      missingValueMessage: '--delegation requires a device ID',
    },
    '--member-home': { set: () => { opts.memberHome = true } },
  }, (arg) => new Error(`Unknown git-credential option: ${arg}`))
  return opts
}

function parseAuthSessionCreateOptions(args: string[]): AuthSessionCreateOptions {
  const opts: AuthSessionCreateOptions = { dataDir: defaultDataDir(), json: false }
  parseFlags(args, {
    '--json': { set: () => { opts.json = true } },
    '--data-dir': { value: (value) => { opts.dataDir = value } },
    '--device-label': { value: (value) => { opts.deviceLabel = value } },
  }, (arg) => new Error(`Unknown auth session create option: ${arg}`))
  return opts
}

function parseLogsOptions(args: string[]): LogsOptions {
  const opts: LogsOptions = { dataDir: defaultDataDir(), lines: 100 }
  parseFlags(args, {
    '--data-dir': { value: (value) => { opts.dataDir = value } },
    '--lines': { value: (value) => { opts.lines = parsePositiveInt(value, '--lines') } },
  }, (arg) => new Error(`Unknown logs option: ${arg}`))
  return opts
}

function parsePositiveInt(value: string, flag: string): number {
  const parsed = Number(value)
  if (!Number.isInteger(parsed) || parsed <= 0) throw new Error(`${flag} requires a positive integer`)
  return parsed
}

function serverEnv(opts: StartOptions): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    SOLUS_DATA_DIR: opts.dataDir,
  }
  if (opts.host) env.SOLUS_HOST = opts.host
  if (opts.port) env.SOLUS_PORT = opts.port
  if (opts.remoteAccess) env.SOLUS_REMOTE_ACCESS = opts.remoteAccess
  return env
}

function serverBaseUrl(lock: ServerLock): string {
  return `http://${hostForUrl(localConnectHost(lock.host))}:${lock.port}`
}

main(process.argv.slice(2)).catch((err) => {
  console.error(err instanceof Error ? err.message : String(err))
  process.exit(1)
})
