import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { hostCliEnv, startableCommand } from '../cli-env'
import { createLogger } from '../logger'
import { dataDir } from '../platform/paths'
import { withUserScope } from '../connection-credentials/acting-scope'
import { AppProjectError, readAppBuild, type AppBuild } from './app-project'
import { appNode } from './app-node'

const log = createLogger('apps', 'app-builder.ts')


const INSTALL_TIMEOUT_MS = 10 * 60_000
const BUNDLE_TIMEOUT_MS = 5 * 60_000
const MAX_LOG_CHARACTERS = 64_000
const DEPENDENCY_FILES = ['package.json', 'package-lock.json']
const KEPT_ENTRIES = new Set(['node_modules', '.solus-build'])

export interface AppBuildResult {
  build: AppBuild
  log: string
  ms: number
}

export class AppBuildError extends Error {
  constructor(message: string, readonly log: string, readonly ms: number) {
    super(message)
    this.name = 'AppBuildError'
  }
}

export interface AppBuilder {
  buildRevision(appId: string, checkout: (folder: string) => Promise<void>): Promise<AppBuildResult>
  buildProject(folder: string): Promise<AppBuildResult>
  remove(appId: string): Promise<void>
}

export interface HostAppBuilderOptions {
  bundler: () => string
  node?: string
  root?: () => string
}

class BuildStepError extends Error {
  constructor(message: string, readonly output: string) {
    super(message)
    this.name = 'BuildStepError'
  }
}

function tail(text: string): string {
  return text.length > MAX_LOG_CHARACTERS ? `…\n${text.slice(-MAX_LOG_CHARACTERS)}` : text
}

function runStep(file: string, args: readonly string[], cwd: string, timeoutMs: number, extraEnv: NodeJS.ProcessEnv = {}): Promise<string> {
  return withUserScope(null, () => new Promise<string>((resolve, reject) => {
    const env = hostCliEnv({ NODE_NO_WARNINGS: '1', npm_config_update_notifier: 'false', ...extraEnv })
    const command = startableCommand(file, env)
    const child = spawn(command.file, [...command.args, ...args], { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] })
    let output = ''
    const collect = (text: string) => {
      output = (output + text).slice(-MAX_LOG_CHARACTERS * 2)
    }
    child.stdout.setEncoding('utf8').on('data', collect)
    child.stderr.setEncoding('utf8').on('data', collect)
    const timer = setTimeout(() => {
      collect(`\nStopped after ${Math.round(timeoutMs / 60_000)} minutes.\n`)
      child.kill()
    }, timeoutMs)
    child.on('error', (error) => {
      clearTimeout(timer)
      reject(new BuildStepError(`${file} could not start: ${error.message}`, output))
    })
    child.on('exit', (code) => {
      clearTimeout(timer)
      if (code === 0) resolve(output)
      else reject(new BuildStepError(`${file} ended with an error.`, output))
    })
  }))
}

function lastLine(text: string): string {
  return text.trim().split('\n').map((line) => line.trim()).filter(Boolean).pop() ?? ''
}

export class HostAppBuilder implements AppBuilder {
  private readonly builds = new Map<string, Promise<void>>()

  constructor(private readonly options: HostAppBuilderOptions) {}

  private folder(appId: string): string {
    if (!/^[A-Za-z0-9_-]+$/.test(appId)) throw new Error('This app has no build folder: its id is not a folder name.')
    return join((this.options.root ?? (() => join(dataDir(), 'apps', 'builds')))(), appId)
  }

  private node(): string {
    return this.options.node ?? appNode()
  }

  buildRevision(appId: string, checkout: (folder: string) => Promise<void>): Promise<AppBuildResult> {
    const before = this.builds.get(appId) ?? Promise.resolve()
    const result = before.catch(() => {}).then(() => this.buildIn(this.folder(appId), checkout))
    const done = result.then(() => {}, () => {})
    this.builds.set(appId, done)
    void done.finally(() => {
      if (this.builds.get(appId) === done) this.builds.delete(appId)
    })
    return result
  }

  async buildProject(folder: string): Promise<AppBuildResult> {
    const startedAt = Date.now()
    const installed = await stat(join(folder, 'node_modules')).then((entry) => entry.isDirectory(), () => false)
    if (!installed) throw new AppBuildError('This project has no node_modules. Run `npm install` in it first.', '', 0)
    return this.bundle(folder, '', startedAt)
  }

  async remove(appId: string): Promise<void> {
    await this.builds.get(appId)
    await rm(this.folder(appId), { recursive: true, force: true })
  }

  private async buildIn(folder: string, checkout: (folder: string) => Promise<void>): Promise<AppBuildResult> {
    const startedAt = Date.now()
    await mkdir(folder, { recursive: true })
    for (const entry of await readdir(folder)) if (!KEPT_ENTRIES.has(entry)) await rm(join(folder, entry), { recursive: true, force: true })
    await checkout(folder)
    let text = ''
    const dependencies = await this.dependencyHash(folder)
    const installedFrom = await readFile(join(folder, '.solus-build'), 'utf8').catch(() => '')
    if (dependencies !== installedFrom.trim()) {
      try {
        text += await runStep('npm', ['install', '--no-audit', '--no-fund'], folder, INSTALL_TIMEOUT_MS)
      } catch (error) {
        const output = text + (error instanceof BuildStepError ? error.output : '')
        throw new AppBuildError(`The dependencies did not install: ${lastLine(output) || (error instanceof Error ? error.message : String(error))}`, tail(output), Date.now() - startedAt)
      }
      await writeFile(join(folder, '.solus-build'), dependencies)
    }
    return this.bundle(folder, text, startedAt)
  }

  private async bundle(folder: string, before: string, startedAt: number): Promise<AppBuildResult> {
    let text = before
    try {
      text += await runStep(this.node(), [this.options.bundler(), folder], folder, BUNDLE_TIMEOUT_MS, { SOLUS_APP_BUILD: 'host' })
    } catch (error) {
      const output = text + (error instanceof BuildStepError ? error.output : '')
      throw new AppBuildError(`The build failed: ${lastLine(output) || (error instanceof Error ? error.message : String(error))}`, tail(output), Date.now() - startedAt)
    }
    try {
      const build = await readAppBuild(folder)
      const ms = Date.now() - startedAt
      log.info('app_built', { folder, ms })
      return { build, log: tail(text), ms }
    } catch (error) {
      if (error instanceof AppProjectError) throw new AppBuildError(error.message, tail(text), Date.now() - startedAt)
      throw error
    }
  }

  private async dependencyHash(folder: string): Promise<string> {
    const hash = createHash('sha256')
    for (const name of DEPENDENCY_FILES) hash.update(await readFile(join(folder, name)).catch(() => Buffer.alloc(0))).update('\0')
    return hash.digest('hex')
  }
}
