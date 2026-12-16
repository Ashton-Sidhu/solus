import { spawn, type ChildProcess } from 'node:child_process'
import { homedir } from 'node:os'
import { createConnection } from 'node:net'
import { isAbsolute, join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { VaultClient, clientPath, type ClientContext } from './client.js'

export function profileDirectory(development = false) {
  const base = process.platform === 'darwin' ? join(homedir(), 'Library', 'Application Support')
    : process.platform === 'win32' ? process.env.AppData
    : process.env.XDG_CONFIG_HOME || join(homedir(), '.config')
  if (!base || !isAbsolute(base)) throw new Error('Use an absolute configuration directory')
  return join(base, development ? 'agentic-vault-dev' : 'agentic-vault-v2')
}

export interface VaultOptions {
  binary: string
  directory: string
  passphrase?: () => Promise<Buffer>
}

export interface VaultPeer {
  Vault: string
  Local: string
  Remote: string
  Address: string
  Endpoint: string
  Sequence: number
  Received: number
  Confirmed: number
  Updated: number
}

export type Decision = 'once' | '15m' | 'always' | 'deny' | 'approve-change'
export type ScopeMode = 'allow' | 'ask' | 'deny' | 'remove'

type OwnerCall = (args: string[]) => Promise<string>

export class PermissionManager {
  constructor(private readonly call: OwnerCall) {}

  async bindProject(name: string, projectId: string, provider: string, namespace: string) {
    await this.call(['solus-project', name, projectId, provider, namespace])
  }

  async bindFolder(name: string, folder: string, provider: string, namespace: string) {
    if (!isAbsolute(folder)) throw new Error('Use an absolute folder')
    await this.call(['solus', name, folder, provider, namespace])
  }

  async revokeClient(name: string) {
    await this.call(['client', 'revoke', name])
  }

  async allowHost(vault: string, fingerprint: string) {
    if (!/^[a-f0-9]{64}$/.test(fingerprint)) throw new Error('Invalid host fingerprint')
    await this.call(['host', 'allow', vault, fingerprint])
  }

  async revokeHost(vault: string) {
    await this.call(['host', 'revoke', vault])
  }

  async scope(client: string, pattern: string, mode: ScopeMode) {
    await this.call(['scope', client, pattern, mode])
  }

  async permit(client: string, route: string, path: string, url: string, mode: 'ask' | 'once' | '15m' | 'always' | 'scope' = 'scope') {
    await this.call(['permit', client, route, path, url, mode])
  }

  async revoke(client: string, route: string) {
    await this.call(['revoke', client, route])
  }

  async decide(requestId: string, decision: Decision) {
    await this.call(['decide', requestId, decision])
  }

  async pending() {
    const rules: { Client: string; Route: string; Vault: string; Alias: string; URL: string; Revision: string; Field: string;
      Requested: number; Request: string; Change?: { requestId: string; mode: string; expiresAt: number } }[] | null =
      JSON.parse(await this.call(['rules']))
    const now = Date.now() / 1000
    return (rules ?? []).filter(r => r.Change ? r.Change.expiresAt > now : r.Request && r.Requested + 300 > now)
      .map(r => ({ client: r.Client, route: r.Route, path: r.Vault + '/' + r.Alias, url: r.URL, field: r.Field,
        revision: r.Revision, requestId: r.Change?.requestId ?? r.Request, change: r.Change?.mode }))
  }
}

export class SyncEngine {
  constructor(private readonly call: OwnerCall) {}

  async code(vault: string) {
    return (await this.call(['peer', 'code', vault])).trim()
  }

  async pair(vault: string, code: string, address = 'auto') {
    await this.call(['peer', 'add', vault, code, address])
  }

  async remove(vault: string, code: string) {
    await this.call(['peer', 'remove', vault, code])
  }

  async peers(): Promise<VaultPeer[]> {
    const rows: VaultPeer[] = JSON.parse(await this.call(['peer', 'list'])) ?? []
    if (!Array.isArray(rows) || rows.some(row => !row || typeof row.Vault !== 'string' || typeof row.Remote !== 'string' ||
      !Number.isSafeInteger(row.Sequence) || !Number.isSafeInteger(row.Confirmed))) throw new Error('Invalid peer list')
    return rows
  }

  async sync() {
    await this.call(['sync'])
  }

  async conflicts(vault: string) {
    const rows: { Item: { Name: string; Revision: string }; Deleted: boolean }[] = JSON.parse(await this.call(['conflicts', vault])) ?? []
    return rows.map(row => ({ path: vault + '/' + row.Item.Name, revision: row.Item.Revision, deleted: row.Deleted }))
  }

  async resolve(path: string, revision: string) {
    await this.call(['resolve', path, revision])
  }
}

export class VaultManager {
  readonly permissions: PermissionManager
  readonly sync: SyncEngine
  readonly #options: VaultOptions
  #daemon?: ChildProcess
  #starting?: Promise<void>

  constructor(options: VaultOptions) {
    if (!isAbsolute(options.directory) || !isAbsolute(options.binary)) throw new Error('Use absolute vault paths')
    this.#options = { ...options }
    const owner = (args: string[]) => this.#owner(args)
    this.permissions = new PermissionManager(owner)
    this.sync = new SyncEngine(owner)
  }

  async clientFor(context: ClientContext) {
    const { binary, directory } = this.#options
    return new VaultClient({ binary, directory, clientFile: await clientPath(directory, context) })
  }

  async initialize() {
    await this.#owner(['init'])
  }

  async createVault(name: string) {
    await this.#owner(['vault', 'create', name])
  }

  async status(): Promise<'locked' | 'running' | 'external'> {
    return new Promise(resolve => {
      const connection = createConnection(join(this.#options.directory, 'agent.sock'))
      function finish(status: 'locked' | 'running' | 'external') {
        connection.destroy()
        resolve(status)
      }
      connection.setTimeout(500)
      connection.once('timeout', () => finish('locked'))
      connection.once('error', () => finish('locked'))
      connection.once('connect', () => finish(this.#daemon ? 'running' : 'external'))
    })
  }

  start(options: { development?: boolean; ttl?: string } = {}): Promise<void> {
    if (!this.#starting) this.#starting = this.#start(options).finally(() => { this.#starting = undefined })
    return this.#starting
  }

  async #start(options: { development?: boolean; ttl?: string }) {
    if (options.development && this.#options.directory !== profileDirectory(true)) throw new Error('Invalid development directory')
    if (await this.status() !== 'locked') return
    const child = options.development
      ? spawn(this.#options.binary, ['dev'], { stdio: ['pipe', 'ignore', 'ignore'] })
      : await this.#launch(['--ttl', options.ttl ?? '15m', 'serve'])
    this.#daemon = child
    const stopped = () => { if (this.#daemon === child) this.#daemon = undefined }
    child.once('error', stopped)
    child.once('close', stopped)
    for (let attempt = 0; attempt < 100 && this.#daemon === child; attempt++) {
      if (await this.status() === 'running') return
      await delay(50)
    }
    if (this.#daemon === child) child.kill()
    throw new Error('Vault service failed to start')
  }

  async shutdown() {
    await this.#starting?.catch(() => undefined)
    const child = this.#daemon
    if (!child) return
    await new Promise<void>(resolve => {
      const timeout = setTimeout(() => child.kill('SIGKILL'), 2500)
      child.once('close', () => { clearTimeout(timeout); resolve() })
      child.kill()
    })
  }

  async lock() {
    await this.#owner(['lock'])
    await this.shutdown()
  }

  async #launch(args: string[]) {
    const { binary, directory, passphrase } = this.#options
    if (!passphrase) throw new Error('Owner credential required')
    const key = await passphrase()
    if (!Buffer.isBuffer(key) || key.length < 12 || key.length > 1024 || key.includes(10) || key.includes(13)) {
      if (Buffer.isBuffer(key)) key.fill(0)
      throw new Error('Invalid vault passphrase')
    }
    try {
      const child = spawn(binary, ['--dir', directory, '--passphrase-fd', '0', ...args], { stdio: ['pipe', 'pipe', 'ignore'] })
      child.stdin.on('error', () => key.fill(0))
      child.stdin.end(key, () => key.fill(0))
      return child
    } catch {
      key.fill(0)
      throw new Error('Cannot start the vault CLI')
    }
  }

  async #owner(args: string[]): Promise<string> {
    const child = await this.#launch(args)
    return new Promise((resolve, reject) => {
      let output = ''
      const timer = setTimeout(() => child.kill('SIGKILL'), 60_000)
      child.stdout.setEncoding('utf8')
      child.stdout.on('data', (chunk: string) => {
        output += chunk
        if (output.length > 1024 * 1024) child.kill('SIGKILL')
      })
      child.on('error', () => reject(new Error('Cannot start the vault CLI')))
      child.on('close', code => {
        clearTimeout(timer)
        if (code === 0 && output.length <= 1024 * 1024) resolve(output)
        else reject(new Error('Vault owner command failed'))
      })
    })
  }
}
