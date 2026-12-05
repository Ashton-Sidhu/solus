import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { hostname, networkInterfaces, tmpdir } from 'node:os'
import { isAbsolute, join } from 'node:path'
import { createServer } from 'node:net'
import { reserveLoopbackPort, waitForHttpReady, type HelperProcess, type HelperSpawner } from '../devices/device-helpers'
import type { DeviceCommandOptions, DeviceCommandResult, DeviceCommandRunner } from '../devices/device-process'
import { resolveHomePath } from './paths'


export const SSH_CONNECT_TIMEOUT_SECONDS = 10

export function sshConnectionOptions(batchMode = true): string[] {
  return [
    '-o', `BatchMode=${batchMode ? 'yes' : 'no'}`,
    '-o', 'StrictHostKeyChecking=accept-new',
    '-o', `ConnectTimeout=${SSH_CONNECT_TIMEOUT_SECONDS}`,
  ]
}

export interface SshTarget {
  destination: string
  port?: number
  identityFile?: string
}

export const quoteRemoteArg = (value: string) => `'${value.replaceAll("'", "'\"'\"'")}'`

interface ConnectionArgsOptions {
  batchMode?: boolean
  acceptNewHostKey?: boolean
  extra?: readonly string[]
}

export function sshArgs(target: SshTarget, options: ConnectionArgsOptions = {}): string[] {
  if (target.destination.startsWith('-') || /\s/.test(target.destination)) throw new Error('The SSH target is not valid.')
  return [
    '-o', `BatchMode=${options.batchMode === false ? 'no' : 'yes'}`,
    ...(options.acceptNewHostKey ? ['-o', 'StrictHostKeyChecking=accept-new'] : []),
    '-o', `ConnectTimeout=${SSH_CONNECT_TIMEOUT_SECONDS}`,
    '-o', 'ServerAliveInterval=15',
    '-o', 'ServerAliveCountMax=3',
    ...(target.port ? ['-p', String(target.port)] : []),
    ...(target.identityFile ? ['-i', resolveHomePath(target.identityFile), '-o', 'IdentitiesOnly=yes'] : []),
    ...(options.extra ?? []),
    '--',
    target.destination,
  ]
}

const ASKPASS_SCRIPT = `#!/bin/sh
if [ "\${SOLUS_SSH_AUTH_SECRET+x}" = "x" ]; then
  printf "%s\\n" "$SOLUS_SSH_AUTH_SECRET"
  exit 0
fi
printf 'Solus ssh-askpass invoked without SOLUS_SSH_AUTH_SECRET.\\n' >&2
exit 1
`

export interface AskpassHelper {
  name: string
  content: string
}

const WINDOWS_ASKPASS_SCRIPT = [
  "if ($null -eq $env:SOLUS_SSH_AUTH_SECRET) { [Console]::Error.WriteLine('Solus ssh-askpass invoked without SOLUS_SSH_AUTH_SECRET.'); exit 1 }",
  '$stdout = [Console]::OpenStandardOutput()',
  "$bytes = [Text.UTF8Encoding]::new($false).GetBytes($env:SOLUS_SSH_AUTH_SECRET + \"`n\")",
  '$stdout.Write($bytes, 0, $bytes.Length)',
  '$stdout.Flush()',
  'exit 0',
].join('\n')

export function askpassHelper(platform: NodeJS.Platform): AskpassHelper {
  if (platform !== 'win32') return { name: 'ssh-askpass.sh', content: ASKPASS_SCRIPT }
  const encoded = Buffer.from(WINDOWS_ASKPASS_SCRIPT, 'utf16le').toString('base64')
  return {
    name: 'ssh-askpass.cmd',
    content: `@echo off\r\npowershell.exe -NoLogo -NoProfile -NonInteractive -EncodedCommand ${encoded}\r\nexit /b %ERRORLEVEL%\r\n`,
  }
}

export function askpassEnv(platform: NodeJS.Platform, helperPath: string, secret: string, env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const askpass: NodeJS.ProcessEnv = {
    SSH_ASKPASS: helperPath,
    SSH_ASKPASS_REQUIRE: 'force',
    SOLUS_SSH_AUTH_SECRET: secret,
  }
  if (platform !== 'win32' && !env.DISPLAY) askpass.DISPLAY = 'solus'
  return askpass
}

async function writeAskpassHelper(platform: NodeJS.Platform): Promise<{ directory: string; path: string }> {
  const helper = askpassHelper(platform)
  const directory = await mkdtemp(join(tmpdir(), 'solus-ssh-askpass-'))
  const path = join(directory, helper.name)
  if (platform === 'win32') {
    await writeFile(path, helper.content)
  } else {
    await writeFile(path, helper.content, { mode: 0o700 })
    await chmod(path, 0o700)
  }
  return { directory, path }
}

export interface SshRunOptions {
  command?: string
  authSecret?: string
  acceptNewHostKey?: boolean
  timeoutMs?: number
  onOutput?: (line: string) => void
}

export interface SshClientDeps {
  run: DeviceCommandRunner
  spawn: HelperSpawner
  reservePort?: () => Promise<number>
  fetch?: typeof fetch
}

const DEFAULT_REMOTE_COMMAND = 'sh -s --'
const RUN_TIMEOUT_MS = 30_000
const FORWARD_READY_MS = 20_000
const CONFIG_TIMEOUT_MS = 5_000

export function supportsSshControlMaster(platform: NodeJS.Platform = process.platform): boolean {
  return platform === 'darwin' || platform === 'linux'
}

export class SshForwardAuthError extends Error {}

export class SshForward {
  readonly exited: Promise<number | null>

  constructor(private readonly process: HelperProcess, readonly localPort: number, readonly remotePort: number, cancel?: () => Promise<void>) {
    this.exited = cancel ? process.exited.finally(cancel) : process.exited
  }

  close(): void {
    this.process.kill()
  }
}

export class SshClient {
  constructor(private readonly deps: SshClientDeps) {}

  async run(target: SshTarget, script: string | undefined, args: readonly string[], options: SshRunOptions = {}): Promise<DeviceCommandResult> {
    const remote = [options.command ?? DEFAULT_REMOTE_COMMAND, ...args.map(quoteRemoteArg)].join(' ')
    const askpass = options.authSecret ? await writeAskpassHelper(process.platform) : null
    try {
      const connection = sshArgs(target, { batchMode: !askpass, acceptNewHostKey: options.acceptNewHostKey === true, extra: askpass ? ['-o', 'NumberOfPasswordPrompts=1'] : [] })
      const runOptions: DeviceCommandOptions = { timeoutMs: options.timeoutMs ?? RUN_TIMEOUT_MS }
      if (script !== undefined) runOptions.stdin = script
      if (options.onOutput) runOptions.onOutput = options.onOutput
      if (askpass) runOptions.env = { ...process.env, ...askpassEnv(process.platform, askpass.path, options.authSecret ?? '', process.env) }
      return await this.deps.run('ssh', [...connection, remote], runOptions)
    } finally {
      if (askpass) await rm(askpass.directory, { recursive: true, force: true }).catch(() => {})
    }
  }

  async forward(target: SshTarget, remotePort: number, readyPath?: string, preferredLocalPort?: number, authSecret?: string): Promise<SshForward> {
    const localPort = preferredLocalPort && await isLoopbackPortFree(preferredLocalPort) ? preferredLocalPort : await (this.deps.reservePort ?? reserveLoopbackPort)()
    const spec = `127.0.0.1:${localPort}:127.0.0.1:${remotePort}`
    const tunnel = [
      '-N', '-o', 'ExitOnForwardFailure=yes',
      '-o', 'ControlMaster=no', '-o', 'ControlPath=none', '-o', 'ControlPersist=no', '-L', spec,
    ]
    const connection = sshArgs(target, authSecret ? { batchMode: false, acceptNewHostKey: true, extra: ['-o', 'NumberOfPasswordPrompts=1', ...tunnel] } : { extra: tunnel })
    const askpass = authSecret ? await writeAskpassHelper(process.platform) : null
    const env = askpass ? { ...process.env, ...askpassEnv(process.platform, askpass.path, authSecret ?? '', process.env) } : process.env
    const direct = this.deps.spawn('ssh', connection, env)
    const forward = new SshForward(direct, localPort, remotePort)
    if (askpass) void forward.exited.finally(() => rm(askpass.directory, { recursive: true, force: true }).catch(() => {}))
    if (readyPath === undefined || await this.forwardReady(forward, readyPath)) return forward
    forward.close()
    if (isSshAuthFailure(direct.stderrTail ?? '')) {
      const master = await this.liveControlMaster(target).catch(() => null)
      if (master) {
        const client = this.deps.spawn('ssh', [
          ...master, '-o', 'ExitOnForwardFailure=yes', '-T', '-L', spec, '--', target.destination,
          'sh -c \'exec cat >/dev/null\'',
        ], process.env, { keepStdinOpen: true })
        const sharedForward = new SshForward(client, localPort, remotePort, async () => {
          await this.deps.run('ssh', [...master, '-O', 'cancel', '-L', spec, '--', target.destination], {
            timeoutMs: CONFIG_TIMEOUT_MS,
          }).catch(() => {})
        })
        if (await this.forwardReady(sharedForward, readyPath, client.exited)) return sharedForward
        sharedForward.close()
        await sharedForward.exited
        throw new Error('The SSH forward through the shared connection did not answer.')
      }
      const hint = supportsSshControlMaster()
        ? ' For a one-time code, sign in from a terminal with OpenSSH connection sharing enabled, then retry.'
        : ''
      throw new SshForwardAuthError(`The SSH host refused authentication.${hint}`)
    }
    throw new Error('The SSH forward did not answer.')
  }

  private async liveControlMaster(target: SshTarget): Promise<string[] | null> {
    if (!supportsSshControlMaster()) return null
    const options = { timeoutMs: CONFIG_TIMEOUT_MS }
    const config = await this.deps.run('ssh', ['-G', ...sshArgs(target)], options)
    const socket = /^controlpath[ \t]+(.+)$/m.exec(config.stdout)?.[1]?.trim()
    if (config.code !== 0 || !socket || !isAbsolute(socket)) return null
    const master = ['-F', 'none', '-o', 'BatchMode=yes', '-o', 'ControlMaster=no', '-o', 'ProxyCommand=exit 1', '-S', socket.replaceAll('%', '%%')]
    const check = await this.deps.run('ssh', [...master, '-O', 'check', '--', target.destination], options)
    return check.code === 0 ? master : null
  }

  private forwardReady(forward: SshForward, readyPath: string, exited = forward.exited): Promise<boolean> {
    let alive = true
    void exited.then(() => { alive = false })
    return waitForHttpReady(`http://127.0.0.1:${forward.localPort}${readyPath}`, FORWARD_READY_MS, this.deps.fetch ?? fetch, () => alive)
  }

  async resolvesToThisMachine(target: SshTarget): Promise<boolean> {
    const result = await this.deps.run('ssh', ['-G', ...sshArgs(target).slice(0, -2), target.destination], { timeoutMs: 5_000 })
    if (result.code !== 0) return false
    const resolved = /^hostname\s+(\S+)/m.exec(result.stdout)?.[1]?.toLowerCase()
    return resolved ? localAddresses().has(resolved) : false
  }
}

function localAddresses(): Set<string> {
  const out = new Set(['localhost', '127.0.0.1', '::1', hostname().toLowerCase(), `${hostname().toLowerCase()}.local`])
  for (const entries of Object.values(networkInterfaces())) for (const entry of entries ?? []) out.add(entry.address.toLowerCase())
  return out
}

function isLoopbackPortFree(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const server = createServer()
    server.once('error', () => resolve(false))
    server.listen(port, '127.0.0.1', () => server.close(() => resolve(true)))
  })
}

export function isSshAuthFailure(message: string): boolean {
  const normalized = message.toLowerCase()
  return (
    /permission denied \((?:publickey|password|keyboard-interactive|hostbased|gssapi-with-mic)[^)]*\)/u.test(normalized) ||
    /authentication failed/u.test(normalized) ||
    /too many authentication failures/u.test(normalized)
  )
}

export function isMissingPosixShell(output: string): boolean {
  return /is not recognized as (?:an internal or external command|the name of a cmdlet)/i.test(output)
}

export function powerShellLiteral(value: string): string {
  return `'${value.replace(/['‘’‚‛]/g, "''")}'`
}

export function powerShellCommand(script: string): string {
  const encoded = Buffer.from(script, 'utf16le').toString('base64')
  return ['powershell', '-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded].join(' ')
}
