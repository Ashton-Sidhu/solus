import { spawn } from 'node:child_process'
import { resolve } from 'node:path'
import type { Codebase } from '@solus/contracts/codebases'
import type { ProjectSetUpResult } from '@solus/contracts/shared-projects'
import { launchedProcess } from '../../cli-env'
import { projectSetupOf } from '../../data/codebases/project-setup'
import { createLogger } from '../../logger'
import { resolveHomePath } from '../../platform/paths'
import { currentIdentity } from '../../connection-credentials/acting-scope'

const log = createLogger('Projects', 'project-setup-script.ts')

export const PROJECT_SETUP_SCRIPT_TIMEOUT_MS = 10 * 60_000
export const PROJECT_SETUP_OUTPUT_MAX = 64 * 1024
const STOP_GRACE_MS = 5_000

export type ProjectSetupScriptResult = NonNullable<ProjectSetUpResult['script']>

export interface ProjectSetupScriptOptions {
  signal?: AbortSignal
  timeoutMs?: number
  onOutput?: (text: string) => void
}

export function projectSetupScriptOf(codebase: Codebase | null | undefined): string {
  return codebase ? projectSetupOf(codebase)?.setupScript.trim() ?? '' : ''
}

export async function runProjectSetupScript(codebase: Codebase, folder: string, options: ProjectSetupScriptOptions = {}): Promise<ProjectSetupScriptResult> {
  const script = projectSetupScriptOf(codebase)
  if (!script) return { state: 'skipped', output: '' }
  const startedAt = Date.now()
  const cwd = resolve(resolveHomePath(folder))
  let output = ''
  const keep = (text: string): void => {
    output = (output + text).slice(-PROJECT_SETUP_OUTPUT_MAX)
    options.onOutput?.(text)
  }
  const finish = (state: 'done' | 'warning', facts: { exitCode?: number | null; reason?: string }): ProjectSetupScriptResult => {
    log.info('project_setup_script_finished', { codebaseId: codebase.id, cwd, state, ...facts, ms: Date.now() - startedAt })
    return { state, output }
  }
  try {
    const launch = await currentIdentity('the project setup script').launchOptions({ GIT_DIR: undefined, GIT_WORK_TREE: undefined })
    const run = process.platform === 'win32'
      ? launchedProcess(launch, 'cmd.exe', ['/d', '/s', '/c', script])
      : launchedProcess(launch, launch.env.SHELL || '/bin/sh', ['-c', script])
    log.info('project_setup_script_started', { codebaseId: codebase.id, cwd })
    const ended = await new Promise<{ exitCode: number | null; reason?: string }>((settle) => {
      const child = spawn(run.file, run.args, { cwd, env: run.env, stdio: ['ignore', 'pipe', 'pipe'], detached: process.platform !== 'win32' })
      let reason: string | undefined
      let killTimer: ReturnType<typeof setTimeout> | undefined
      const stop = (why: string): void => {
        if (reason || child.exitCode !== null) return
        reason = why
        signalChild(child.pid, 'SIGTERM')
        killTimer = setTimeout(() => signalChild(child.pid, 'SIGKILL'), STOP_GRACE_MS)
        killTimer.unref?.()
      }
      const timeout = setTimeout(() => stop('timeout'), options.timeoutMs ?? PROJECT_SETUP_SCRIPT_TIMEOUT_MS)
      const onAbort = (): void => stop('stopped')
      options.signal?.addEventListener('abort', onAbort, { once: true })
      if (options.signal?.aborted) onAbort()
      child.stdout.setEncoding('utf8').on('data', keep)
      child.stderr.setEncoding('utf8').on('data', keep)
      const done = (exitCode: number | null, error?: Error): void => {
        clearTimeout(timeout)
        if (killTimer) clearTimeout(killTimer)
        options.signal?.removeEventListener('abort', onAbort)
        if (error) keep(`${error.message}\n`)
        settle({ exitCode, reason: reason ?? (error ? 'failed_to_start' : undefined) })
      }
      child.once('error', (error) => done(null, error))
      child.once('close', (code) => done(code))
    })
    if (ended.reason === 'timeout') {
      keep(`\nThe setup script ran for more than ${Math.round((options.timeoutMs ?? PROJECT_SETUP_SCRIPT_TIMEOUT_MS) / 60_000)} minutes. Solus stopped it.\n`)
      return finish('warning', ended)
    }
    if (ended.reason === 'stopped') {
      keep('\nThe setup script was stopped.\n')
      return finish('warning', ended)
    }
    if (ended.exitCode !== 0) {
      keep(`\nThe setup script failed with exit code ${ended.exitCode ?? 'unknown'}.\n`)
      return finish('warning', ended)
    }
    return finish('done', ended)
  } catch (error) {
    keep(`${error instanceof Error ? error.message : String(error)}\n`)
    return finish('warning', { reason: 'error' })
  }
}

function signalChild(pid: number | undefined, signal: NodeJS.Signals): void {
  if (!pid) return
  try {
    process.kill(process.platform === 'win32' ? pid : -pid, signal)
  } catch {
    try { process.kill(pid, signal) } catch {}
  }
}
