import { supervisorMessageSchema, type SupervisorMessage } from '@solus/contracts/server-update'
import packageJson from '../../../package.json'
import { join } from 'path'
import { createLogger, flushLogs, logProcessCrashes } from '@solus/server/logger'
import { shutdownAnalytics } from '@solus/server/analytics'
import { shutdownOtel } from '@solus/server/otel'
import { coerceGitCredentialAction, runGitCredentialHelper, useServerEntry, type GitCredentialAction, type GitCredentialSource } from '@solus/server/providers/github/git-credential'
import { bestEndpoint, extractGitCredentialAction, formatPairBlock, hostForUrl, parseFlags, parsePort } from '@solus/contracts/entrypoint'
import { LINK_CODE_ENV, type HostRegistration } from '@solus/contracts/uplink'

const log = createLogger('main', 'standalone')

interface StandaloneArgs {
  command: 'serve' | 'auth-session-create' | 'git-credential'
  dataDir?: string
  host?: string
  port?: number
  remoteAccess?: 'off' | 'private' | 'any'
  json?: boolean
  deviceLabel?: string
  credentialAction?: GitCredentialAction
  delegationDeviceId?: string
  memberHome?: boolean
}

function parseArgs(argv: string[]): StandaloneArgs {
  const portValue = process.env.SOLUS_PORT
  const out: StandaloneArgs = {
    command: 'serve',
    host: process.env.SOLUS_HOST || undefined,
    port: portValue == null || portValue.trim() === '' ? undefined : parsePort(portValue, 'SOLUS_PORT'),
    remoteAccess: parseRemoteAccess(process.env.SOLUS_REMOTE_ACCESS),
  }

  if (argv[0] === 'auth' && argv[1] === 'session' && argv[2] === 'create') {
    out.command = 'auth-session-create'
    argv = argv.slice(3)
  } else if (argv[0] === 'git-credential') {
    out.command = 'git-credential'
    // Git appends the operation to the configured helper command, so it can trail flags.
    const extracted = extractGitCredentialAction(argv.slice(1), coerceGitCredentialAction)
    out.credentialAction = extracted.action
    argv = extracted.args
  }

  parseFlags(argv, {
    '--json': { set: () => { out.json = true } },
    '--device-label': {
      value: (value) => {
        if (!value) throw new Error('--device-label requires a value')
        out.deviceLabel = value
      },
    },
    '--data-dir': {
      value: (value) => {
        if (!value) throw new Error('--data-dir requires a path')
        out.dataDir = value
      },
      missingValueMessage: '--data-dir requires a path',
    },
    '--delegation': {
      value: (value) => {
        if (!value) throw new Error('--delegation requires a device ID')
        out.delegationDeviceId = value
      },
      missingValueMessage: '--delegation requires a device ID',
    },
    '--member-home': { set: () => { out.memberHome = true } },
    '--remote-access': { value: (value) => { out.remoteAccess = parseRemoteAccess(value) } },
  }, (arg) => new Error(`Unknown argument: ${arg}`))

  return out
}

function parseRemoteAccess(value: string | undefined): StandaloneArgs['remoteAccess'] {
  if (value === undefined || value === '') return undefined
  if (value === 'off' || value === 'private' || value === 'any') return value
  throw new Error('Remote access requires off, private, or any')
}

async function applyRemoteAccessFlag(mode: StandaloneArgs['remoteAccess']): Promise<void> {
  if (!mode) return
  const { setRemoteAccess } = await import('@solus/server/host/settings')
  setRemoteAccess(mode)
}

/** The Solus git helper runs this same entry, so git needs no `solus` on PATH. */
function nameServerEntry(): void {
  if (process.argv[1]) useServerEntry({ runtime: process.execPath, entry: process.argv[1] })
}

/** Whose credential one helper invocation serves: a member's home, a paired device, or the host. */
function credentialSourceOf(args: StandaloneArgs): GitCredentialSource {
  if (args.memberHome) return { kind: 'member-home' }
  if (args.delegationDeviceId) return { kind: 'delegation', deviceId: args.delegationDeviceId }
  return { kind: 'host' }
}

/**
 * On a fresh host with a boot link code, begin enrollment before importing bootCore so
 * ES256 key generation and POST /v1/hosts/enroll overlap with loading bootCore and plugins.
 */
async function startEarlyBootEnrollment(): Promise<{ pending: Promise<HostRegistration | null> | undefined }> {
  if (!process.env[LINK_CODE_ENV]?.trim()) return { pending: undefined }
  const [
    { existsSync },
    { solusDir },
    { otherServerOnDataFolder },
    { readBootLinkCode },
    { enrollAtBoot, readStoredCloudMachine },
    { adoptRegistration },
    { getInstallationId },
    { hostDisplayName },
    { hostOperatingSystem },
  ] = await Promise.all([
    import('fs'),
    import('@solus/server/platform/paths'),
    import('@solus/server/host/server-lock'),
    import('@solus/server/host/boot-link-code'),
    import('@solus/server/host/host-registration'),
    import('@solus/server/host/machine-kind'),
    import('@solus/server/admission/auth'),
    import('@solus/server/platform/host-display-name'),
    import('@solus/server/platform/host-operating-system'),
  ])
  // Only enroll ahead of bootCore when no other server holds the folder and no SQLite DB exists yet;
  // an existing DB defers to bootServer so `hasSessionRecords()` checks it after opening.
  if (await otherServerOnDataFolder() || existsSync(join(solusDir(), 'solus.db'))) return { pending: undefined }
  const code = readBootLinkCode()
  if (!code) return { pending: undefined }
  adoptRegistration(readStoredCloudMachine())
  let dispatchStarted!: () => void
  const requestDispatched = new Promise<void>((resolve) => { dispatchStarted = resolve })
  const fetchAndSignal = (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    dispatchStarted()
    return fetch(input, init)
  }
  const enrollment = enrollAtBoot({
    code,
    machine: { installationId: getInstallationId(), label: hostDisplayName(), os: hostOperatingSystem() },
    holdsWork: async () => false,
    fetchImpl: fetchAndSignal,
  })
  // Suppress unhandled rejection if bootCore throws before bootServer awaits startupEnrollment.
  const settled = enrollment.catch(() => {})
  await Promise.race([requestDispatched, settled])
  await new Promise<void>((resolve) => setImmediate(resolve))
  // Return inside an object so the async function does not unwrap and await `enrollment`.
  return { pending: enrollment }
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2))
  if (args.dataDir) process.env.SOLUS_DATA_DIR = args.dataDir

  if (args.command === 'git-credential') {
    await runGitCredentialHelper(args.credentialAction ?? 'get', process.stdin, process.stdout, credentialSourceOf(args))
    return
  }
  nameServerEntry()

  if (args.command === 'auth-session-create') {
    const auth = await import('@solus/server/admission/auth')
    const result = auth.issueSshBootstrapCredential((args.deviceLabel ?? 'Solus desktop').slice(0, 64))
    process.stdout.write(args.json ? `${JSON.stringify(result)}\n` : `${result.sessionToken}\n`)
    return
  }

  // Before any secret is read: the key store of the OS, or files (docs/plans/password-vault.md §4.2).
  const { chooseSecretStore } = await import('@solus/server/platform/secrets')
  log.info('secret_store_chosen', { protection: chooseSecretStore() })

  await applyRemoteAccessFlag(args.remoteAccess)

  // Branch before importing bootCore: a workspace service owns no execution runtime.
  if (process.env.SOLUS_API === '1') {
    const { bootSolusApi } = await import('@solus/server/boot-solus-api')
    const service = await bootSolusApi({ host: args.host, port: args.port, staticDir: join(__dirname, '../client') })
    process.stdout.write(`Solus API reachable at http://${hostForUrl(service.host)}:${service.port}\n`)
    const stopService = installShutdownHandlers(service, null)
    if (process.send && process.env.SOLUS_UPDATE_SUPERVISED === '1') {
      process.once('disconnect', stopService)
      process.send({ type: 'solus:ready', version: packageJson.version })
    }
    return
  }

  const { pending: startupEnrollment } = await startEarlyBootEnrollment()

  const [{ bootCore }, auth, { listReachableEndpoints }, { machineKind }, { isApiMode }] = await Promise.all([
    import('@solus/server/boot-core'),
    import('@solus/server/admission/auth'),
    import('@solus/server/transport/endpoints'),
    import('@solus/server/host/machine-kind'),
    import('@solus/server/host/api-mode'),
  ])

  let stopForUpdate: (() => void) | undefined
  const initialSupport = supervisorMessageSchema.safeParse({
    type: 'solus:update-status',
    support: JSON.parse(process.env.SOLUS_UPDATE_SUPPORT || 'null'),
  })
  const updateSupervisor = process.send && process.env.SOLUS_UPDATE_SUPERVISED === '1'
    && initialSupport.success && initialSupport.data.type === 'solus:update-status'
    ? {
      support: initialSupport.data.support,
      send: (message: SupervisorMessage) => {
        if (!process.connected || !process.send) throw new Error('The update supervisor disconnected.')
        process.send(message, (error) => { if (error) log.error('update_supervisor_send_failed', { error: error.message }) })
      },
      subscribe: (listener: (message: SupervisorMessage) => void) => {
        const receive = (raw: Parameters<typeof supervisorMessageSchema.safeParse>[0]) => {
          const parsed = supervisorMessageSchema.safeParse(raw)
          if (parsed.success) listener(parsed.data)
        }
        process.on('message', receive)
        return () => { process.off('message', receive) }
      },
      shutdown: () => stopForUpdate?.(),
    } : undefined
  const core = await bootCore({
    updateSupervisor,
    host: args.host,
    port: args.port,
    staticDir: join(__dirname, '../client'),
    startupEnrollment,
  })

  // This process is not Electron, so it has no Chromium of its own to host a
  // browser page in. Playwright's is the only browser available here, and it is
  // optional: without it the server behaves exactly as it did before, and its
  // browser verbs say they have nowhere to render.
  const { registerPlaywrightBrowserHost } = await import('@solus/server/browser/playwright-host')
  const { registerPlaywrightRecordingEncoderHost } = await import('@solus/server/browser/recording-encoder-playwright')
  const closePageHost = await registerPlaywrightBrowserHost()
  // Recording uses the same Chromium install, in a browser of its own that
  // starts with the first recording.
  const closeRecordingEncoder = await registerPlaywrightRecordingEncoderHost()
  const closeBrowserHost = closePageHost || closeRecordingEncoder
    ? async () => {
      await closeRecordingEncoder?.()
      await closePageHost?.()
    }
    : null

  const endpoint = bestEndpoint(await listReachableEndpoints(core.booted.host, core.booted.port))!
  const baseUrl = `http://${hostForUrl(endpoint.host)}:${endpoint.port}`
  process.stdout.write(`Solus server reachable at ${baseUrl}\n`)

  // A cloud machine and the workspace service have no pairing (plans/034-one-cloud-machine-kind.md §2,
  // cloud-service-model.md §15): a grant is the only way in, so there is no code to print.
  if (machineKind() !== 'cloud' && !isApiMode()) {
    const pairToken = auth.generatePairToken()
    const pairUrl = `${baseUrl}/pair#token=${pairToken.token}`
    process.stdout.write([
      '',
      'Pair a client with this server.',
      ...formatPairBlock(pairUrl, pairToken.code, pairToken.expiresAt, auth.getServerFingerprint()),
      '',
    ].join('\n'))
  }

  stopForUpdate = installShutdownHandlers(core, closeBrowserHost)
  if (updateSupervisor) {
    process.once('disconnect', () => stopForUpdate?.())
    updateSupervisor.send({ type: 'solus:ready', version: packageJson.version })
  }
}

function installShutdownHandlers(
  core: { shutdown(options?: { isRestarting?: boolean }): Promise<void> },
  closeBrowserHost: (() => Promise<void>) | null,
): () => void {
  let shuttingDown = false
  const shutdown = async (signal: NodeJS.Signals, isRestarting = false) => {
    if (shuttingDown) return
    shuttingDown = true
    process.stdout.write(`\nReceived ${signal}; shutting down Solus server...\n`)
    try {
      try {
        // Before the server, so no verb can open a guest into a browser that is
        // already closing. A Chromium that outlives this process is the worst
        // kind of leak: nothing left is holding its pid.
        if (closeBrowserHost) await closeBrowserHost()
        await core.shutdown(isRestarting ? { isRestarting: true } : undefined)
      } finally {
        await Promise.all([shutdownAnalytics(), shutdownOtel()])
      }
      flushLogs()
      process.exit(0)
    } catch (err) {
      log.error('standalone_shutdown_failed', { error: err instanceof Error ? err.message : String(err) })
      flushLogs()
      process.exit(1)
    }
  }

  process.once('SIGINT', (signal) => void shutdown(signal))
  process.once('SIGTERM', (signal) => void shutdown(signal))
  // A managed host supervisor sends SIGUSR2 when stopping for a release, so clients get close code 1012.
  if (process.platform !== 'win32') process.once('SIGUSR2', (signal) => void shutdown(signal, true))
  return () => { void shutdown('SIGTERM', true) }
}

// Before boot: a crash in a timer or a dropped promise must reach the log file, not only stderr.
logProcessCrashes()

main().catch((err) => {
  // A driver error arrives wrapped (drizzle's "Failed query"); the cause says why.
  const cause = err?.cause ? String(err.cause.message ?? err.cause) : undefined
  log.error('standalone_boot_failed', { error: String(err?.message ?? err), cause })
  flushLogs()
  // A packaged server logs only to its file, which a container loses on restart;
  // the reason it never started must also reach the platform's log.
  process.stderr.write(`Solus server failed to start: ${String(err?.message ?? err)}${cause ? ` (${cause})` : ''}\n`)
  process.exit(1)
})
