import { execFile, execFileSync } from 'child_process'
import { randomUUID } from 'node:crypto'
import { existsSync } from 'fs'
import { resolveHomePath } from '@solus/server/platform/paths'
import { createLogger } from '@solus/server/logger'
import type { ResolvedTerminal, TerminalAppId, TerminalLaunchRequest } from '@solus/contracts/types'
import { hostCliEnv, warmCliPath } from '@solus/server/cli-env'
import type { TerminalApp } from '@solus/desktop-main/terminal-apps'

const log = createLogger('terminal-launcher', 'terminal-launcher.ts')


const TMUX_SESSION_NAME = 'solus'
export const ATTACH_COMMAND = `unset TMUX; exec tmux attach-session -t ${TMUX_SESSION_NAME}`

function tmuxEnv(): NodeJS.ProcessEnv {
  const env = hostCliEnv()
  delete env.TMUX
  delete env.TMUX_PANE
  return env
}

export interface AttachedApp {
  name: string
  id: TerminalAppId | null
  raise(): void
}

export interface TerminalApps {
  attachedApp(clientPids: readonly number[]): Promise<AttachedApp | null>
  available(id: TerminalAppId): Promise<TerminalApp | undefined>
  start(app: TerminalApp, command: string): Promise<boolean>
  displayName(app: TerminalApp): string
}

function createTmuxWindow(command: string, cwd?: string): boolean {
  if (cwd) cwd = resolveHomePath(cwd)
  try {
    execFileSync('tmux', ['has-session', '-t', TMUX_SESSION_NAME], {
      env: tmuxEnv(),
      timeout: 2000,
      stdio: 'ignore',
    })
  } catch {
    try {
      const args = ['new-session', '-d', '-s', TMUX_SESSION_NAME]
      if (cwd) args.push('-c', cwd)
      args.push(command)
      execFileSync('tmux', args, { env: tmuxEnv(), timeout: 5000 })
      log.info('tmux_session_created', { sessionName: TMUX_SESSION_NAME, command, cwd })
      return true
    } catch (createErr) {
      log.error('tmux_session_create_failed', {
        error: createErr instanceof Error ? createErr.message : String(createErr),
      })
      return false
    }
  }

  try {
    const args = ['new-window', '-t', TMUX_SESSION_NAME]
    if (cwd) args.push('-c', cwd)
    args.push(command)
    execFileSync('tmux', args, { env: tmuxEnv(), timeout: 5000 })
    log.info('tmux_window_opened', { sessionName: TMUX_SESSION_NAME, command, cwd })
    return true
  } catch (err) {
    log.error('tmux_new_window_failed', { error: err instanceof Error ? err.message : String(err) })
    return false
  }
}

export async function probeOutput(
  file: string,
  args: string[],
  timeout: number,
  env: () => NodeJS.ProcessEnv = hostCliEnv,
): Promise<string | null> {
  await warmCliPath()
  return new Promise((resolve) => {
    execFile(file, args, { env: env(), timeout, maxBuffer: 1024 * 1024, encoding: 'utf8' }, (error, stdout) => {
      resolve(error ? null : stdout)
    })
  })
}

async function attachedClientPids(): Promise<number[]> {
  const output = await probeOutput('tmux', ['list-clients', '-t', TMUX_SESSION_NAME, '-F', '#{client_pid}'], 2000, tmuxEnv)
  if (output === null) return []
  return output
    .split('\n')
    .map((line) => Number(line.trim()))
    .filter((pid) => Number.isInteger(pid) && pid > 0)
}

export function tmuxTerminal(apps: TerminalApps) {
  async function resolve(fallbackTerminalId: TerminalAppId): Promise<ResolvedTerminal> {
    const startedAt = performance.now()
    const clientPids = await attachedClientPids()
    if (clientPids.length > 0) {
      const attached = await apps.attachedApp(clientPids)
      const resolved: ResolvedTerminal = {
        id: attached?.id ?? null,
        name: attached?.name ?? 'Attached terminal',
        source: 'attached',
      }
      log.info('terminal_resolved', { terminalId: resolved.id, source: resolved.source, durationMs: performance.now() - startedAt })
      return resolved
    }

    const app = await apps.available(fallbackTerminalId)
    const resolved: ResolvedTerminal = {
      id: app?.id ?? null,
      name: app ? apps.displayName(app) : 'Terminal',
      source: 'fallback',
    }
    log.info('terminal_resolved', { terminalId: resolved.id, source: resolved.source, durationMs: performance.now() - startedAt })
    return resolved
  }

  async function useAttachedTerminal(): Promise<boolean> {
    const clientPids = await attachedClientPids()
    if (clientPids.length === 0) return false
    ;(await apps.attachedApp(clientPids))?.raise()
    log.info('attached_terminal_reused', { clients: clientPids.length })
    return true
  }

  async function launch(request: TerminalLaunchRequest): Promise<boolean> {
    const { command, fallbackTerminalId, cwd } = request
    log.info('terminal_launch', { fallbackTerminalId, command })

    const sessionTag = request.sessionId && /^[\w-]+$/.test(request.sessionId) ? `export SOLUS_SESSION_ID='${request.sessionId}'; ` : ''
    const taggedCommand = `export SOLUS_TERMINAL_ID='${randomUUID()}'; ${sessionTag}${command}`
    if (!createTmuxWindow(taggedCommand, cwd)) return false
    if (await useAttachedTerminal()) return true

    const app = await apps.available(fallbackTerminalId)
    if (!app) {
      log.warn('unknown_terminal', { fallbackTerminalId })
      return false
    }
    return apps.start(app, ATTACH_COMMAND)
  }

  return { resolve, launch }
}

export function loginShellCommand(env: NodeJS.ProcessEnv, fallback: string): string {
  const shell = env.SHELL && existsSync(env.SHELL) ? env.SHELL : fallback
  return `exec '${shell.replace(/'/g, `'\\''`)}' -l`
}
