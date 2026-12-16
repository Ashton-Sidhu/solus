import { spawn, type ChildProcess } from 'node:child_process'
import { basename } from 'node:path'
import { rmSync } from 'node:fs'
import { supervisorMessageSchema, type ServerUpdateSupport, type SupervisorMessage } from '@solus/contracts/server-update'
import { compareVersions } from '@solus/contracts/version'
import { stageServerRelease } from './server-release'
import { runtimePaths } from './runtime'
import { ServerUpdate } from './server-update'
import { prepareSupervisorState } from './supervisor-state'

const WINDOWS_STOP_TIMEOUT_MS = 30_000

interface SupervisorOptions {
  runtimeDir: string
  dataDir: string
  env: NodeJS.ProcessEnv
  stage?: typeof stageServerRelease
  startupTimeoutMs?: number
  shutdownTimeoutMs?: number
  restartOnCrash?: boolean
}

const RESTART_FIRST_MS = 2_000
const RESTART_MAX_MS = 60_000

export async function superviseServer(options: SupervisorOptions): Promise<number> {
  const location = { runtimeDir: options.runtimeDir, dataDir: options.dataDir }
  const initial = prepareSupervisorState(options.runtimeDir, options.dataDir)
  let paths = runtimePaths(options.dataDir, initial.launchInstallDir)
  let update = initial.update
  const { supported, reason, lockPath, ownsLock } = initial
  let staging: {
    version: string
    controller: AbortController
    progress?: (fraction: number) => void
    result: Promise<string>
  } | null = null
  const stage: typeof stageServerRelease = (runtimeDir, installDir, version, progress) => {
    if (staging?.version === version) {
      if (progress) staging.progress = progress
      return staging.result
    }
    staging?.controller.abort()
    const controller = new AbortController()
    const report = (fraction: number) => {
      if (staging?.controller === controller) staging.progress?.(fraction)
    }
    const result = (options.stage ?? stageServerRelease)(runtimeDir, installDir, version, report, controller.signal)
      .finally(() => { if (staging?.controller === controller) staging = null })
    staging = { version, controller, progress, result }
    return result
  }

  let child: ChildProcess | null = null
  let stopping = false
  let relaunchAfterExit = false
  let startupTimer: ReturnType<typeof setTimeout> | null = null
  let shutdownTimer: ReturnType<typeof setTimeout> | null = null
  let restartTimer: ReturnType<typeof setTimeout> | null = null
  let crashesInRow = 0
  let finish!: (code: number) => void
  const finished = new Promise<number>((resolve) => { finish = resolve })
  const support = (): ServerUpdateSupport => ({ supported, reason, operation: update?.operation ?? null })
  const send = (message: SupervisorMessage) => {
    if (child?.connected) child.send(message, () => {})
  }
  const publish = () => send({ type: 'solus:update-status', support: support() })
  const prepare = (version: string) => {
    if (!supported || update?.isActive || staging?.version === version || compareVersions(version, basename(paths.installDir)) <= 0) return
    void stage(options.runtimeDir, paths.installDir, version).catch((error) => {
      if (!stopping && !update?.isActive) console.warn('Could not stage the Solus server update.', error)
    })
  }
  const clearTimers = () => {
    if (startupTimer) clearTimeout(startupTimer)
    if (shutdownTimer) clearTimeout(shutdownTimer)
    if (restartTimer) clearTimeout(restartTimer)
    startupTimer = null
    shutdownTimer = null
    restartTimer = null
  }
  const waitingUpdate = (message: SupervisorMessage): ServerUpdate | null =>
    'operationId' in message && update?.operation.operationId === message.operationId && update.operation.phase === 'waiting' ? update : null
  const launch = () => {
    const launched = spawn(paths.nodePath, [paths.serverEntry, '--data-dir', paths.dataDir], {
      env: { ...options.env, SOLUS_INSTALL_DIR: paths.installDir, SOLUS_UPDATE_SUPERVISED: '1', SOLUS_UPDATE_SUPPORT: JSON.stringify(support()) },
      stdio: ['inherit', 'inherit', 'inherit', 'ipc'],
    })
    child = launched
    if (update?.isTrial) {
      startupTimer = setTimeout(() => {
        launched.kill('SIGKILL')
      }, options.startupTimeoutMs ?? 60_000)
    }
    launched.on('message', (raw) => {
      const parsed = supervisorMessageSchema.safeParse(raw)
      if (!parsed.success || child !== launched || stopping) return
      const message = parsed.data
      const waiting = waitingUpdate(message)
      if (message.type === 'solus:ready') {
        crashesInRow = 0
        if (update?.isTrial) {
          if (!update.confirm(message.version)) { launched.kill('SIGKILL'); return }
          clearTimers()
        }
        publish()
      } else if (message.type === 'solus:cancel-update' && waiting) {
        waiting.cancel()
        publish()
      } else if (message.type === 'solus:drained' && waiting) {
        waiting.prepareRestart()
        publish()
        if (waiting.operation.phase !== 'restarting') return
        send({ type: 'solus:stop-for-update', operationId: waiting.operation.operationId })
        shutdownTimer = setTimeout(() => {
          relaunchAfterExit = true
          waiting.abandon('Server shutdown did not finish, so Solus started the current version again. Retry the update.')
          launched.kill('SIGKILL')
        }, options.shutdownTimeoutMs ?? 60_000)
      } else if (message.type === 'solus:stage-update') {
        prepare(message.version)
      } else if (message.type === 'solus:update' && supported && !update?.isActive) {
        const started = ServerUpdate.start(location, message.operation, basename(paths.installDir))
        update = started
        publish()
        void started.download(stage, paths.installDir, publish).then(() => {
          if (stopping || child !== launched) started.abandon('The server stopped before the update could finish.')
          else publish()
        }).catch((error) => {
          if (stopping || child !== launched || !started.isActive) return
          started.abandon(error instanceof Error ? error.message : String(error))
          publish()
        })
      }
    })
    let exited = false
    const onExit = (code: number | null) => {
      if (exited) return
      exited = true
      staging?.controller.abort()
      staging = null
      clearTimers()
      if (stopping) { update?.release(); finish(code ?? 1); return }
      if (relaunchAfterExit) { relaunchAfterExit = false; launch(); return }
      if (update?.isTrial) {
        const installDir = update.rollBack('The new version did not start, so the old one is still running.')
        paths = runtimePaths(paths.dataDir, installDir ?? paths.installDir)
        launch()
      } else if (update?.canInstall && code === 0) {
        const installDir = update.install()
        if (installDir) paths = runtimePaths(paths.dataDir, installDir)
        launch()
      } else if (options.restartOnCrash && !update?.isActive && code !== 0) {
        const delay = Math.min(RESTART_MAX_MS, RESTART_FIRST_MS * 2 ** crashesInRow++)
        restartTimer = setTimeout(() => { restartTimer = null; launch() }, delay)
      } else {
        update?.abandon('The server stopped before the update could finish.')
        finish(code ?? 1)
      }
    }
    launched.once('error', () => onExit(1))
    launched.once('exit', onExit)
  }
  const stop = (signal: NodeJS.Signals) => {
    stopping = true
    if (!child || restartTimer) { clearTimers(); finish(0); return }
    if (process.platform === 'win32' && child.connected) {
      const stopped = child
      stopped.disconnect()
      setTimeout(() => stopped.kill(), WINDOWS_STOP_TIMEOUT_MS).unref()
      return
    }
    child.kill(signal)
  }
  const sigterm = () => stop('SIGTERM')
  const sigint = () => stop('SIGINT')
  process.on('SIGTERM', sigterm)
  process.on('SIGINT', sigint)
  try { launch(); return await finished }
  finally {
    clearTimers()
    process.off('SIGTERM', sigterm)
    process.off('SIGINT', sigint)
    if (ownsLock) rmSync(lockPath, { force: true })
  }
}
