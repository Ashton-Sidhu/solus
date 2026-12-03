import { HostPolicyStore, hostPolicies, useHostPolicyStore } from './host/policy/host-policy-store'
import { loadMachinePolicy } from './host/policy/mdm-policy'
import { join } from 'node:path'
import { dataDir } from './platform/paths'
import { SessionRuntime } from './execution/session-runtime'
import { createBackends } from './execution/agents/backend-registry'
import { syncBundledPlugins } from './execution/agents/plugins'
import { MemberUsers, memberUsersFilePath, useMemberUsers } from './host/member-users'
import { useMemberSwitch } from './cli-env'
import { bootServer, type BootOptions, type BootedServer } from './boot-server'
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
  /** Start the transcript index sweep, once. Needed only after `deferSessionIndex`. */
  startSessionIndex(): void
  shutdown(options?: { isRestarting?: boolean }): Promise<void>
}

export type BootCoreOptions = Omit<BootOptions, 'sessionRuntime' | 'agentIdFromContext'> & {
  /** Leave the disk-heavy index sweep for the caller to start: the desktop
   *  starts it after its window first paints. Every other host starts it here. */
  deferSessionIndex?: boolean
}

function agentIdFromContext(ctx?: IpcContext): AgentId {
  return ctx?.session.provider ?? ctx?.statusBar.activeAgent ?? DEFAULT_AGENT_ID
}

/**
 * Boot is the host's own work (plans/019-acting-identity.md): every process it
 * starts, and every timer it leaves, acts as the host. A request, a turn, or an
 * automation sets its own scope.
 */
export function bootCore(opts: BootCoreOptions = {}): Promise<BootCore> {
  return withHostScope(() => bootCoreAsHost(opts))
}

async function bootCoreAsHost(opts: BootCoreOptions): Promise<BootCore> {
  // Before anything opens the database: a second server on the same data
  // folder would share it with the first (docs/plans/windows.md §13.2).
  const owner = await otherServerOnDataFolder()
  if (owner) {
    log.error('data_folder_in_use', { pid: owner.pid, port: owner.port })
    throw new Error(dataFolderInUseMessage(owner))
  }
  watchEventLoopStalls()
  // The login-shell PATH probe runs off the main thread from here, so it is
  // warm before the first RPC spawns a provider. A caller that beats it pays a
  // synchronous shell on the main thread, and the first transcript page waits
  // behind that.
  void warmCliPath().catch((error) => log.warn('cli_path_warmup_failed', { error: error instanceof Error ? error.message : String(error) }))
  // The renderer's first connection waits on this whole function, so each phase
  // reports its cost: a slow boot then names its phase instead of one silent gap.
  const startedAt = performance.now()
  const phaseDone = (phase: 'plugins_synced' | 'otel_configured' | 'control_plane_ready' | 'server_booted'): void => {
    log.info('core_boot_phase', { phase, elapsedMs: Math.round(performance.now() - startedAt) })
  }
  // On a managed host each member is their own Linux user. The users file names
  // them and the folders shared with them, the plugin's among them, so it is read
  // before anything is placed (docs/plans/member-isolation.md §4.1).
  const usersFile = memberUsersFilePath()
  const memberUsers = usersFile ? new MemberUsers(usersFile) : null
  useMemberUsers(memberUsers)
  useMemberSwitch(memberUsers?.layout()?.switch ?? null)
  // Link the app-bundled plugins into the state dir before any agent can run.
  // Both the desktop app and the standalone server boot through here, so the
  // headless host serves the same bundled skills as the desktop one.
  await syncBundledPlugins()
  phaseDone('plugins_synced')
  // Telemetry export follows the host's saved settings from the first span
  // onward. Both the desktop app and the standalone server boot through here,
  // so neither can end up exporting on a different rule from the other.
  // The MDM policy is read before the first export: a locked `otel` wins over the environment (plans/030 §5.1).
  useHostPolicyStore(new HostPolicyStore({ mdm: await loadMachinePolicy(), standing: () => null }))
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
    sessionRuntime,
    agentIdFromContext,
  })
  phaseDone('server_booted')
  // Recovery belongs to the execution host, after tools and seats are ready.
  // Do not make client connection or first paint wait on provider setup.
  // A continuation starts after the turns that the restart continues (docs/plans/continue-on-another-host.md decision 8).
  void sessionRuntime.restarts.recoverSessionsAfterRestart().catch((error) => {
    log.error('restart_recovery_failed', { error: String(error) })
  }).finally(() => sessionRuntime.continuations?.recover())

  // Session lists and search are answered from the index, so every machine
  // keeps one. A host's first sweep reads its transcripts into it.
  let sessionIndexStarted = false
  const startSessionIndex = () => {
    if (sessionIndexStarted) return
    sessionIndexStarted = true
    // The desktop calls this after first paint, outside boot's scope.
    withHostScope(startSessionIndexer)
  }
  if (!opts.deferSessionIndex) startSessionIndex()

  let shutdownPromise: Promise<void> | null = null

  return {
    booted,
    sessionRuntime,
    startSessionIndex,
    shutdown: (options?: { isRestarting?: boolean }) => {
      if (shutdownPromise) return shutdownPromise
      shutdownPromise = (async () => {
        stopSessionIndexer()
        sessionRuntime.shutdown()
        // Session cancellation above drives status transitions whose attention
        // writes are coalesced and asynchronous; drain them before the process
        // is allowed to exit so the persisted file reflects the final state.
        await sessionRuntime.attention.flushPersist()
        await booted.shutdown(options)
      })()
      return shutdownPromise
    },
  }
}
