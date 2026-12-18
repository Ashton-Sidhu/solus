import { HostPolicyStore, hostPolicies, useHostPolicyStore } from './host/policy/host-policy-store'
import { loadMachinePolicy } from './host/policy/mdm-policy'
import { join } from 'node:path'
import { dataDir } from './platform/paths'
import { SessionRuntime } from './execution/session-runtime'
import { createBackends } from './execution/agents/backend-registry'
import { syncBundledPlugins } from './execution/agents/plugins'
import { MemberUsers, memberUsersFilePath, useMemberUsers } from './host/member-users'
import { useMemberSwitch } from './cli-env'
import { bootServer, WEB_UI_PORT, type BootOptions, type BootedServer } from './boot-server'
import { openStartupDatabase } from './db'
import { DatabaseUpgradePage } from './transport/database-upgrade'
import { configureOtel, recordOtelCount, recordOtelDuration } from './otel'
import { gitCommandSeries, useGitCommandMeter } from './git/git-metrics'
import { getHostConfig, getServerSettings } from './host/settings'
import { createLogger } from './logger'
import { watchEventLoopStalls } from './host/event-loop-stalls'
import { warmCliPath } from './cli-env'
import { startSessionIndexer, stopSessionIndexer } from './db/session-indexer'
import { withHostScope } from './execution/seats/acting-identity'
import { dataFolderInUseMessage, otherServerOnDataFolder } from './host/server-lock'
import type { AgentId, IpcContext } from '@solus/contracts/types'

const DEFAULT_AGENT_ID: AgentId = 'claude-code'

const log = createLogger('main', 'boot-core.ts')

export interface BootCore {
  booted: BootedServer
  sessionRuntime: SessionRuntime
  startBackgroundWork(): void
  shutdown(options?: { isRestarting?: boolean }): Promise<void>
}

export type BootCoreOptions = Omit<BootOptions, 'sessionRuntime' | 'agentIdFromContext' | 'startupPage'> & {
  deferBackgroundWork?: boolean
}

function agentIdFromContext(ctx?: IpcContext): AgentId {
  return ctx?.session.provider ?? ctx?.statusBar.activeAgent ?? DEFAULT_AGENT_ID
}

export function bootCore(opts: BootCoreOptions = {}): Promise<BootCore> {
  const startupPage = new DatabaseUpgradePage()
  return withHostScope(() => bootCoreAsHost(opts, startupPage)).finally(() => startupPage.close())
}

async function bootCoreAsHost(opts: BootCoreOptions, startupPage: DatabaseUpgradePage): Promise<BootCore> {
  const owner = await otherServerOnDataFolder()
  if (owner) {
    log.error('data_folder_in_use', { pid: owner.pid, port: owner.port })
    throw new Error(dataFolderInUseMessage(owner))
  }
  watchEventLoopStalls()
  void warmCliPath().catch((error) => log.warn('cli_path_warmup_failed', { error: error instanceof Error ? error.message : String(error) }))
  const startedAt = performance.now()
  const phaseDone = (phase: 'plugins_synced' | 'otel_configured' | 'control_plane_ready' | 'server_booted'): void => {
    log.info('core_boot_phase', { phase, elapsedMs: Math.round(performance.now() - startedAt) })
  }
  const usersFile = memberUsersFilePath()
  const memberUsers = usersFile ? new MemberUsers(usersFile) : null
  useMemberUsers(memberUsers)
  useMemberSwitch(memberUsers?.layout()?.switch ?? null)
  const [, mdmPolicy] = await Promise.all([syncBundledPlugins(), loadMachinePolicy()])
  phaseDone('plugins_synced')
  useHostPolicyStore(new HostPolicyStore({ mdm: mdmPolicy, standing: () => null }))
  await openStartupDatabase(() => startupPage.open(opts.host, opts.port ?? WEB_UI_PORT))
  await configureOtel(getHostConfig().config.otel, hostPolicies().hostSetting('otel') !== null)
  useGitCommandMeter((measurement) => {
    const { duration, count } = gitCommandSeries(measurement)
    recordOtelDuration(duration.name, measurement.durationMs, duration.labels)
    recordOtelCount(count.name, count.labels)
  })
  phaseDone('otel_configured')
  const sessionRuntime = new SessionRuntime(createBackends(), { queueDirectory: join(dataDir(), 'session-queues') })
  phaseDone('control_plane_ready')
  const booted = await bootServer({
    ...opts,
    startupPage,
    mdmPolicy,
    sessionRuntime,
    agentIdFromContext,
  })
  phaseDone('server_booted')
  const checkoutsRestored = sessionRuntime.restarts.restoreMovedCheckouts()

  let shutdownPromise: Promise<void> | null = null
  let backgroundWorkStarted = false
  const startBackgroundWork = () => {
    if (backgroundWorkStarted || shutdownPromise) return
    backgroundWorkStarted = true
    withHostScope(() => {
      startSessionIndexer()
      void checkoutsRestored
        .then(() => sessionRuntime.restarts.recoverSessionsAfterRestart())
        .catch((error) => log.error('restart_recovery_failed', { error: String(error) }))
        .finally(() => sessionRuntime.continuations?.recover())
    })
  }
  if (!opts.deferBackgroundWork) startBackgroundWork()

  return {
    booted,
    sessionRuntime,
    startBackgroundWork,
    shutdown: (options?: { isRestarting?: boolean }) => {
      if (shutdownPromise) return shutdownPromise
      shutdownPromise = (async () => {
        stopSessionIndexer()
        sessionRuntime.shutdown()
        await sessionRuntime.attention.flushPersist()
        await booted.shutdown(options)
      })()
      return shutdownPromise
    },
  }
}
