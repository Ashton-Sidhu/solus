import { readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { clientDirectory, clientPath, validateClientFile, type ClientContext } from './client.js'
import { VaultManager, profileDirectory } from './manager.js'

export const vaultMcpTools: ReadonlySet<string> = new Set([
  'vault_list', 'vault_http', 'vault_request', 'vault_permissions', 'vault_request_permission', 'vault_cancel_permission_request',
])

export interface VaultLaunch {
  command: string
  args: string[]
}

export interface VaultMCPDriver<T> {
  connect(launch: VaultLaunch): Promise<T>
  close(): Promise<void>
}

export class VaultMCP<T> {
  readonly #connections = new Map<string, Promise<T>>()
  readonly #manager: VaultManager
  readonly #binary: string
  readonly #directory: string
  readonly #developmentProject?: string
  #closed = false
  #starting?: Promise<number>

  constructor(options: { binary: string; directory: string; developmentProject?: string }, private readonly driver: VaultMCPDriver<T>) {
    this.#binary = options.binary
    this.#directory = options.directory
    this.#developmentProject = options.developmentProject
    if (this.#developmentProject && this.#directory !== profileDirectory(true)) throw new Error('Invalid development profile')
    this.#manager = new VaultManager({ binary: this.#binary, directory: this.#directory })
  }

  start(): Promise<number> {
    if (this.#closed) throw new Error('Vault MCP closed')
    return this.#starting ??= this.#start().finally(() => { this.#starting = undefined })
  }

  async #start() {
    if (this.#developmentProject) {
      await this.#manager.start({ development: true })
      await this.#open(join(this.#directory, 'solus.client'))
      return 1
    }
    let dir: string
    let names: string[]
    try {
      dir = await clientDirectory(this.#directory)
      names = await readdir(dir)
    } catch (error) {
      if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return 0
      throw error
    }
    const paths = names.filter(name => /^[a-f0-9]{64}$/.test(name)).sort().slice(0, 8)
    const opened = await Promise.allSettled(paths.map(name => this.#open(join(dir, name))))
    if (opened.some(result => result.status === 'rejected')) throw new Error('Some vault clients could not start')
    return opened.length
  }

  async forContext(context: ClientContext): Promise<T | null> {
    if (this.#closed) return null
    if (this.#developmentProject) {
      if (context.projectId !== this.#developmentProject) return null
      await this.#manager.start({ development: true })
      return this.#open(join(this.#directory, 'solus.client'))
    }
    try {
      return await this.#open(await clientPath(this.#directory, context))
    } catch (error) {
      if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return null
      throw error
    }
  }

  async #open(path: string) {
    await validateClientFile(path)
    if (this.#closed) throw new Error('Vault MCP closed')
    const active = this.#connections.get(path)
    if (active) return active
    const launch = { command: this.#binary, args: ['--dir', this.#directory, '--client-file', path, 'mcp'] }
    const connection = this.driver.connect(launch).catch(error => {
      this.#connections.delete(path)
      throw error
    })
    this.#connections.set(path, connection)
    return connection
  }

  async close() {
    this.#closed = true
    await this.#starting?.catch(() => undefined)
    await Promise.allSettled(this.#connections.values())
    this.#connections.clear()
    try {
      await this.driver.close()
    } finally {
      await this.#manager.shutdown()
    }
  }
}
