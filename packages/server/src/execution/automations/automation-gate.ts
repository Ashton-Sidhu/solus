import { execFile, spawn } from 'node:child_process'
import { join } from 'node:path'
import { launchedProcess } from '../../cli-env'
import { currentIdentity } from '../../connection-credentials/acting-scope'
import { dataDir, resolveHomePath } from '../../platform/paths'

export async function runAutomationGate(automationId: string, script: string, cwd: string, seconds: number, signal: AbortSignal): Promise<boolean> {
  const identity = currentIdentity('automation shell gate')
  const launch = await identity.launchOptions()
  if (!identity.isHost && !launch.user) throw new Error('A pre-run script needs an operating system account for the automation owner.')
  const home = identity.isHost ? dataDir() : launch.env.HOME
  if (!home) throw new Error('The automation owner has no home folder.')
  const windows = process.platform === 'win32'
  launch.env = { ...launch.env, SOLUS_GATE_STATE_FILE: join(home, `.solus-gate-${automationId}`) }
  const systemDirectory = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32')
  const command = windows
    ? launchedProcess(launch, join(systemDirectory, 'cmd.exe'), ['/d', '/s', '/c', `"${script}"`])
    : launchedProcess(launch, '/bin/sh', ['-c', script])
  signal.throwIfAborted()
  return new Promise((resolve, reject) => {
    const child = spawn(command.file, command.args, {
      cwd: resolveHomePath(cwd), env: command.env, detached: !windows,
      stdio: 'ignore', windowsHide: true, windowsVerbatimArguments: windows,
    })
    let failure: Error | undefined
    const stop = (error: Error) => {
      if (failure) return
      failure = error
      if (!child.pid) return
      if (windows) {
        execFile(join(systemDirectory, 'taskkill.exe'), ['/F', '/T', '/PID', String(child.pid)], { windowsHide: true }, (err) => {
          if (err) child.kill('SIGKILL')
        })
      } else if (launch.user) {
        const kill = launchedProcess(launch, '/bin/kill', ['-KILL', '--', String(-child.pid)])
        execFile(kill.file, kill.args, { env: kill.env }, (err) => { if (err) child.kill('SIGKILL') })
      } else {
        try { process.kill(-child.pid, 'SIGKILL') } catch { child.kill('SIGKILL') }
      }
    }
    const abort = () => stop(new Error('The pre-run script was cancelled.'))
    const timer = setTimeout(() => stop(new Error(`The pre-run script timed out (${seconds}s).`)), seconds * 1000)
    signal.addEventListener('abort', abort, { once: true })
    child.once('error', (error) => { failure ??= error })
    child.once('close', (code, exitSignal) => {
      clearTimeout(timer)
      signal.removeEventListener('abort', abort)
      if (failure) reject(failure)
      else if (code === null) reject(new Error(`The pre-run script stopped with signal ${exitSignal}.`))
      else resolve(code === 0)
    })
  })
}
