import { spawn, type ChildProcess } from 'node:child_process'
import { gitOutputPath } from '../git/exec'
import { createHash, randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { cp, mkdir, readdir, realpath, rename, rm, stat, writeFile } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join } from 'node:path'
import { z } from 'zod'
import {
  DEVICE_RUN_TARGET_LABELS,
  LOCAL_DEVICE_HOST_ID,
  isDeviceRunActive,
  type DeviceRun,
  type DeviceRunLog,
  type DeviceRunProfile,
  type DeviceRunStartRequest,
  type DeviceRunTarget,
  type DeviceSummary,
} from '@solus/contracts/device-types'
import { createLogger } from '../logger'
import { resolveHomePath } from '../platform/paths'
import { withBareRepositoryGuard } from '../git/bare-repository-guard'
import { DeviceDomainError, deviceErrorDetail } from './device-errors'
import type { DeviceManager } from './device-manager'
import { deviceHostEnvironment, findAndroidSdk } from './device-platform-probe'
import { runDeviceCommand, type DeviceCommandRunner } from './device-process'
import type { StoredDeviceBuild } from './device-builds'
import { androidBuildAppId } from './device-app-id'
import { DeviceRunState } from './device-run-state'
import { DeviceRunSources } from './device-run-source'
import { planDeviceRun } from './device-run-plan'
import { prepareDeviceRun } from './device-run-setup'
import { explainSigningFailure } from './device-signing'

const log = createLogger('devices', 'device-run.ts')


const BUILD_TIMEOUT_MS = 30 * 60_000
const MAX_LOG_CHARS = 200_000
const MAX_RUNS = 10
const PUBLISH_INTERVAL_MS = 1_000
const MAX_ARTIFACT_MATCHES = 200

interface RunRecord {
  run: DeviceRun
  log: string
  truncated: boolean
  child: ChildProcess | null
  cancelled: boolean
}

function targetDevice(target: DeviceRunTarget): DeviceSummary {
  return { deviceHostId: LOCAL_DEVICE_HOST_ID, deviceId: target, platform: target === 'android' ? 'android' : 'ios', name: DEVICE_RUN_TARGET_LABELS[target], version: '', booted: true, physical: target === 'ios-device' }
}

export type BuildSpawner = (command: string, args: string[], options: { cwd: string; env: NodeJS.ProcessEnv }) => ChildProcess

export interface DeviceRunsDeps {
  manager: DeviceManager
  approvalsPath: string
  changed: () => void
  spawn?: BuildSpawner
  killGroup?: (pid: number, signal: NodeJS.Signals) => void
  run?: DeviceCommandRunner
  env?: NodeJS.ProcessEnv
  now?: () => number
  sources?: Pick<DeviceRunSources, 'prepare'>
}

const approvalsSchema = z.array(z.string().regex(/^[a-f0-9]{64}$/)).max(1_000)


export const defaultSpawn: BuildSpawner = (command, args, options) => spawn(command, withBareRepositoryGuard(command, args), { ...options, detached: true, stdio: ['ignore', 'pipe', 'pipe'], shell: false })

export function commandLine(command: readonly string[]): string {
  return command.map((word) => (/^[\w./:=@+-]+$/.test(word) ? word : `'${word.replaceAll("'", `'"'"'`)}'`)).join(' ')
}

export async function findArtifact(base: string, pattern: string): Promise<string | null> {
  let candidates = [base]
  for (const segment of pattern.split('/').filter((part) => part && part !== '.')) {
    const next: string[] = []
    if (!segment.includes('*')) {
      for (const candidate of candidates) next.push(join(candidate, segment))
    } else {
      const matcher = new RegExp(`^${segment.split('*').map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('[^/]*')}$`)
      for (const candidate of candidates) {
        for (const entry of await readdir(candidate).catch(() => [])) {
          if (matcher.test(entry) && next.length < MAX_ARTIFACT_MATCHES) next.push(join(candidate, entry))
        }
      }
    }
    candidates = next
  }
  let newest: { path: string; at: number } | null = null
  for (const candidate of candidates) {
    const info = await stat(candidate).catch(() => null)
    if (info && (!newest || info.mtimeMs > newest.at)) newest = { path: candidate, at: info.mtimeMs }
  }
  return newest?.path ?? null
}

export class DeviceRuns {
  private readonly records: RunRecord[] = []
  private readonly state: DeviceRunState
  private approvals: Set<string>
  private publishTimer: ReturnType<typeof setTimeout> | null = null
  private readonly spawn: BuildSpawner
  private readonly killGroup: (pid: number, signal: NodeJS.Signals) => void
  private readonly run: DeviceCommandRunner
  private readonly env: NodeJS.ProcessEnv
  private readonly now: () => number
  private readonly sources: Pick<DeviceRunSources, 'prepare'>
  private admission: Promise<void> = Promise.resolve()

  constructor(private readonly deps: DeviceRunsDeps) {
    this.spawn = deps.spawn ?? defaultSpawn
    this.killGroup = deps.killGroup ?? ((pid, signal) => process.kill(-pid, signal))
    this.run = deps.run ?? runDeviceCommand
    const baseEnv = deps.env ?? process.env
    this.env = { ...deviceHostEnvironment(baseEnv, findAndroidSdk({ env: baseEnv, hostPlatform: process.platform }).root), CI: '1', FORCE_COLOR: '0' }
    this.now = deps.now ?? Date.now
    this.approvals = this.loadApprovals()
    this.sources = deps.sources ?? new DeviceRunSources(join(dirname(deps.approvalsPath), 'run-app'), this.run, this.env)
    this.state = new DeviceRunState(join(dirname(deps.approvalsPath), 'run-app.json'))
    for (const stored of this.state.load()) {
      if (isDeviceRunActive(stored.run)) {
        stored.run.stage = 'failed'
        stored.run.error = 'The host restarted. Run the app again.'
        stored.run.endedAt = this.now()
      }
      this.records.push({ ...stored, child: null, cancelled: false })
    }
  }

  list(): DeviceRun[] {
    return this.records.map((record) => ({ ...record.run }))
  }

  log(runId: string): DeviceRunLog {
    const record = this.record(runId)
    return { runId, text: record.log, truncated: record.truncated }
  }

  start(request: DeviceRunStartRequest): Promise<DeviceRun> {
    const result = this.admission.then(() => this.startOwned(request))
    this.admission = result.then(() => {}, () => {})
    return result
  }

  private async startOwned(request: DeviceRunStartRequest): Promise<DeviceRun> {
    if (!this.deps.manager.settings().enabled) throw new DeviceDomainError('feature_disabled', 'Enable device support before running the app.')
    const { target } = request
    if (!target) throw new DeviceDomainError('invalid_request', 'Choose what to build for.')
    const device = targetDevice(target)
    const { checkoutPath, projectRoot } = await this.projectRoot(request.checkoutPath)
    const { source, mode } = request
    const busy = this.runningForProject(projectRoot, request)
    if (busy) return busy
    const selected = await this.sources.prepare(projectRoot, request.branch)
    const checkoutRoot = selected.path
    const { profile, cwd, appFolder, automatic, info } = await planDeviceRun(projectRoot, checkoutRoot, request, device)
    const commit = selected.commit
    const approval = createHash('sha256').update(JSON.stringify([projectRoot, profile.cwd, profile.command, mode])).digest('hex')
    if (!this.approvals.has(approval)) {
      if (!request.approve) {
        throw new DeviceDomainError('confirmation_required', `Run \`${commandLine(profile.command)}\` in ${profile.cwd === '.' ? basename(checkoutRoot) : profile.cwd}? This command comes from the project's .solus/config.json.`)
      }
      this.approvals.add(approval)
      await this.saveApprovals()
    }

    const record: RunRecord = {
      log: '',
      truncated: false,
      child: null,
      cancelled: false,
      run: {
        runId: `devrun_${randomUUID()}`,
        profileName: profile.name,
        source, mode, target, commit,
        checkout: basename(projectRoot),
        checkoutPath,
        projectPath: projectRoot,
        branch: request.branch,
        deviceHostId: null, deviceId: null, deviceName: null,
        stage: 'preparing',
        lastLine: null,
        error: null,
        buildId: null,
        startedAt: this.now(),
        endedAt: null,
      },
    }
    this.remember(record)
    this.changed()
    void this.execute(record, profile, cwd, request.sessionId, info.usesExpo ?? false, checkoutRoot, automatic, selected.hasChangedSource, appFolder)
    return { ...record.run }
  }

  private runningForProject(projectRoot: string, request: DeviceRunStartRequest): DeviceRun | null {
    const busy = this.records.find((record) => record.run.projectPath === projectRoot && isDeviceRunActive(record.run))
    if (busy) {
      const sameSource = busy.run.source === request.source && busy.run.branch === request.branch
      if (busy.run.mode === 'device' && sameSource && busy.run.target === request.target) return { ...busy.run }
      throw new DeviceDomainError('invalid_request', 'Stop the current app run before you start another.')
    }
    if (this.records.filter((record) => isDeviceRunActive(record.run)).length >= MAX_RUNS) throw new DeviceDomainError('invalid_request', 'Stop an app run before starting another.')
    return null
  }

  private async projectRoot(rawPath: string): Promise<{ checkoutPath: string; projectRoot: string }> {
    const checkoutPath = resolveHomePath(rawPath)
    if (!isAbsolute(checkoutPath) || !(await stat(checkoutPath).catch(() => null))?.isDirectory()) {
      throw new DeviceDomainError('invalid_request', 'The project is not on this host.')
    }
    const toplevel = await this.run('git', ['rev-parse', '--show-toplevel'], { cwd: checkoutPath, timeoutMs: 10_000 })
    return { checkoutPath, projectRoot: toplevel.code === 0 ? gitOutputPath(checkoutPath, toplevel.stdout) : checkoutPath }
  }

  private remember(record: RunRecord): void {
    const { checkoutPath, source, mode, branch, target } = record.run
    const same = (candidate: RunRecord) => candidate.run.checkoutPath === checkoutPath && candidate.run.source === source && candidate.run.branch === branch && candidate.run.mode === mode && candidate.run.target === target
    const previous = this.records.find(same)
    record.run.buildId = previous?.run.buildId ?? null
    if (previous?.run.outputCommit) record.run.outputCommit = previous.run.outputCommit
    for (let index = this.records.length - 1; index >= 0; index--) {
      const candidate = this.records[index]!
      if (same(candidate) && !isDeviceRunActive(candidate.run)) this.records.splice(index, 1)
    }
    this.records.unshift(record)
    for (let index = this.records.length - 1; index >= MAX_RUNS; index--) {
      if (!isDeviceRunActive(this.records[index]!.run)) this.records.splice(index, 1)
    }
  }

  cancel(runId: string): void {
    const record = this.record(runId)
    if (!isDeviceRunActive(record.run)) return
    record.cancelled = true
    record.run.stage = 'stopping'
    this.changed()
    const child = record.child
    if (!child?.pid) return
    const pid = child.pid
    try { this.killGroup(pid, 'SIGTERM') } catch { child.kill('SIGTERM') }
    setTimeout(() => {
      if (child.exitCode !== null || child.signalCode !== null) return
      try { this.killGroup(pid, 'SIGKILL') } catch { child.kill('SIGKILL') }
    }, 5_000).unref?.()
    log.info('device_run_cancelled', { runId, pid: child.pid })
  }

  dispose(): void {
    if (this.publishTimer) { clearTimeout(this.publishTimer); this.publishTimer = null }
    for (const record of this.records) if (isDeviceRunActive(record.run)) this.cancel(record.run.runId)
  }

  private record(runId: string): RunRecord {
    const record = this.records.find((candidate) => candidate.run.runId === runId)
    if (!record) throw new DeviceDomainError('invalid_request', 'That run is no longer on this host.')
    return record
  }

  private async execute(record: RunRecord, profile: DeviceRunProfile, cwd: string, sessionId: string | undefined, usesExpo: boolean, checkoutRoot: string, automatic: boolean, hasChangedSource: boolean, appFolder: string): Promise<void> {
    try {
      profile = await prepareDeviceRun({ checkoutRoot, cwd, appFolder, profile, usesExpo, automatic, hasChangedSource,
        cancelled: () => record.cancelled,
        command: (command, directory) => this.build(record, { ...profile, command }, directory),
      })
      if (record.cancelled) return this.finish(record, 'cancelled', null)
      record.run.stage = 'building'
      this.changed()
      const code = await this.build(record, profile, cwd)
      if (record.cancelled) return this.finish(record, 'cancelled', null)
      if (code !== 0) return this.finish(record, 'failed', explainSigningFailure(record.log) ?? `The build failed (exit ${code}). Open the log to see why.`)

      await this.recordOutput(record, profile, cwd, sessionId)
      this.finish(record, record.cancelled ? 'cancelled' : 'done', null)
    } catch (error) {
      this.stopChild(record)
      this.finish(record, record.cancelled ? 'cancelled' : 'failed', record.cancelled ? null : deviceErrorDetail(error))
    }
  }

  private async recordOutput(record: RunRecord, profile: DeviceRunProfile, cwd: string, sessionId: string | undefined): Promise<StoredDeviceBuild> {
    const artifact = await findArtifact(cwd, profile.artifact)
    if (!artifact) throw new DeviceDomainError('command_failed', `The build finished, but nothing matches ${profile.artifact} in ${profile.cwd}. Check the artifact path in the project's .solus/config.json.`)
    let appId = profile.appId || undefined
    if (!appId && profile.platform === 'android') appId = await androidBuildAppId(artifact, this.env.ANDROID_HOME ?? null, this.run) ?? undefined
    let output = artifact
    let build: StoredDeviceBuild
    try {
      if (profile.platform === 'ios') {
        output = join(dirname(this.deps.approvalsPath), 'outputs', record.run.runId, basename(artifact))
        await mkdir(dirname(output), { recursive: true, mode: 0o700 })
        await cp(await realpath(artifact), output, { recursive: true, verbatimSymlinks: true })
      }
      build = await this.deps.manager.addBuild(output, sessionId ?? record.run.runId, appId)
    } catch (error) {
      if (output !== artifact) await rm(dirname(output), { recursive: true, force: true })
      throw error
    }
    record.run.buildId = build.buildId
    record.run.outputCommit = record.run.commit
    return build
  }

  private stopChild(record: RunRecord): void {
    const child = record.child
    if (!child?.pid) return
    const pid = child.pid
    try { this.killGroup(pid, 'SIGTERM') } catch { child.kill('SIGTERM') }
    setTimeout(() => {
      if (child.exitCode !== null || child.signalCode !== null) return
      try { this.killGroup(pid, 'SIGKILL') } catch { child.kill('SIGKILL') }
    }, 5_000).unref?.()
  }

  private build(record: RunRecord, profile: DeviceRunProfile, cwd: string): Promise<number> {
    if (record.cancelled) return Promise.resolve(130)
    return new Promise((resolveExit) => {
      const [command, ...args] = profile.command
      let child: ChildProcess
      try {
        child = this.spawn(command!, args, { cwd: resolveHomePath(cwd), env: this.env })
      } catch (error) {
        this.append(record, `Could not start ${command}: ${deviceErrorDetail(error)}\n`)
        resolveExit(127)
        return
      }
      record.child = child
      log.info('device_run_started', { runId: record.run.runId, pid: child.pid, profile: profile.name })
      const timer = setTimeout(() => {
        this.append(record, `\nThe build ran longer than ${BUILD_TIMEOUT_MS / 60_000} minutes and was stopped.\n`)
        this.cancel(record.run.runId)
      }, BUILD_TIMEOUT_MS)
      timer.unref?.()
      child.stdout?.on('data', (chunk: Buffer) => this.append(record, chunk.toString()))
      child.stderr?.on('data', (chunk: Buffer) => this.append(record, chunk.toString()))
      child.once('error', (error) => {
        this.append(record, `Could not start ${command}: ${error.message}\n`)
      })
      child.once('close', (code) => {
        clearTimeout(timer)
        record.child = null
        resolveExit(code ?? 1)
      })
    })
  }

  private append(record: RunRecord, text: string): void {
    record.log += text
    if (record.log.length > MAX_LOG_CHARS) {
      record.log = record.log.slice(-MAX_LOG_CHARS)
      record.truncated = true
    }
    const lines = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean)
    if (lines.length) record.run.lastLine = lines.at(-1)!.slice(0, 200)
    this.publishTimer ??= setTimeout(() => {
      this.publishTimer = null
      this.changed(false)
    }, PUBLISH_INTERVAL_MS)
  }

  private finish(record: RunRecord, stage: DeviceRun['stage'], error: string | null): void {
    record.run.stage = stage
    record.run.error = stage === 'cancelled' ? record.run.error ?? error : error
    record.run.endedAt = this.now()
    log.info('device_run_finished', { runId: record.run.runId, stage, buildId: record.run.buildId })
    this.changed()
  }

  private changed(persist = true): void {
    this.deps.changed()
    if (!persist) return
    void this.state.save(this.records.map(({ run, log: text, truncated }) => ({ run, log: text, truncated }))).catch((error) => {
      log.error('device_run_state_save_failed', { error: deviceErrorDetail(error) })
    })
  }

  private loadApprovals(): Set<string> {
    try {
      const parsed = approvalsSchema.safeParse(JSON.parse(readFileSync(this.deps.approvalsPath, 'utf8')))
      return new Set(parsed.success ? parsed.data : [])
    } catch {
      return new Set()
    }
  }

  private async saveApprovals(): Promise<void> {
    await mkdir(dirname(this.deps.approvalsPath), { recursive: true, mode: 0o700 })
    const temporary = `${this.deps.approvalsPath}.${process.pid}.tmp`
    await writeFile(temporary, JSON.stringify([...this.approvals].slice(-1_000)), { mode: 0o600 })
    await rename(temporary, this.deps.approvalsPath)
  }
}
