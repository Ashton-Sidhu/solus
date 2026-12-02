import { createHash } from 'node:crypto'
import { createWriteStream, existsSync, readdirSync } from 'node:fs'
import { chmod, mkdir, readdir, rename, rm } from 'node:fs/promises'
import { once } from 'node:events'
import { join } from 'node:path'
import type { AtlassianCliInstallFailure, AtlassianCliInstallStep, AtlassianCliUpdate } from '@solus/contracts/atlassian-cli'
import { BUNDLED_ATLASSIAN_CLI_RELEASE, cliVersionSchema, compareCliVersions } from '@solus/contracts/atlassian-cli-release'
import { createLogger } from '../../logger'

const log = createLogger('integrations', 'atlassian-cli/cli-runtime.ts')

/**
 * The Atlassian CLI's binary on this host (docs/plans/atlassian-cli-server.md
 * §12.4). Solus does not contain the binary: the host downloads the build for
 * its platform from Atlassian and runs it only when its SHA-256 is the one
 * Atlassian publishes. Each version has a folder of its own, so a newer
 * version is installed beside the one in use and a call in flight keeps its
 * binary (§16). The newest version that is in place is the one that runs.
 */

/** The version this build installs first: the one it was tested with. */
export const ATLASSIAN_CLI_VERSION = BUNDLED_ATLASSIAN_CLI_RELEASE.version

const RELEASE_HOST = 'teamwork-graph.atlassian.com'
const RELEASE_BASE = `https://${RELEASE_HOST}/cli/`
/** The host sends a progress update at most this often; one for each chunk would fill the WebSocket. */
const PROGRESS_INTERVAL_MS = 250

const ARCHITECTURES = ['arm64', 'x64']

/** Atlassian's name for a Node platform in its release assets, or null where it has no build. */
function releasePlatform(platform: string): 'darwin' | 'linux' | 'windows' | null {
  switch (platform) {
    case 'darwin': return 'darwin'
    case 'linux': return 'linux'
    case 'win32': return 'windows'
    default: return null
  }
}

/** The release asset for a platform, or null where Atlassian has no build. */
export function cliAssetName(platform: string, arch: string, version: string): string | null {
  const name = releasePlatform(platform)
  if (!name || !ARCHITECTURES.includes(arch)) return null
  return `twg-${name}-${arch}-v${version}${name === 'windows' ? '.exe' : ''}`
}

const FAILURE_MESSAGES = {
  network: 'Solus could not download the Atlassian CLI. Check the connection of this host, then try again.',
  checksum: 'The download does not match Atlassian\'s checksum. Solus removed the file and did not run it.',
  disk: 'Solus could not write the Atlassian CLI to this host\'s disk.',
  unsupported: 'Atlassian has no CLI for this host\'s platform.',
} satisfies Record<AtlassianCliInstallFailure, string>

class InstallFailure extends Error {
  constructor(readonly reason: AtlassianCliInstallFailure) {
    super(FAILURE_MESSAGES[reason])
    this.name = 'InstallFailure'
  }
}

export interface CliRuntimeDeps {
  /** Where the versions are kept: `<data dir>/atlassian-cli/bin`. */
  directory: string
  platform: string
  arch: string
  fetch: typeof fetch
  /** Called with each new state of the install, and of an update. */
  onChange(step: AtlassianCliInstallStep): void
  /** The version a first install gets. Left out, the one this build was tested with. */
  version?: string
}

/** The SHA-256 that `SHA256SUMS` names for an asset: lines of `<hex>  <file name>`. */
function checksumOf(sums: string, asset: string): string | null {
  for (const line of sums.split('\n')) {
    const [hex, name] = line.trim().split(/\s+/)
    if (name === asset && hex && /^[0-9a-f]{64}$/i.test(hex)) return hex.toLowerCase()
  }
  return null
}

/** Where a download is: the bytes so far, or the comparison of its checksum. */
type DownloadProgress =
  | { state: 'downloading'; receivedBytes: number; totalBytes: number | null }
  | { state: 'checking' }

export class AtlassianCliRuntime {
  private readonly firstVersion: string
  /** The newest version in place. Null until one is; read from the disk until then. */
  private installed: string | null = null
  /** The state of a first install. Not read once a version is in place. */
  private first: AtlassianCliInstallStep = { state: 'waiting' }
  private update: AtlassianCliUpdate | null = null
  private working: Promise<AtlassianCliInstallStep> | null = null
  private abort: AbortController | null = null

  constructor(private readonly deps: CliRuntimeDeps) {
    this.firstVersion = deps.version ?? ATLASSIAN_CLI_VERSION
  }

  private get binaryName(): string {
    return this.deps.platform === 'win32' ? 'twg.exe' : 'twg'
  }

  private binaryOf(version: string): string {
    return join(this.deps.directory, version, this.binaryName)
  }

  /**
   * The newest version whose binary is in place. A binary in place was checked
   * when it was installed: the rename is the last step of an install.
   */
  installedVersion(): string | null {
    if (this.installed) return this.installed
    let entries: string[]
    try {
      entries = readdirSync(this.deps.directory)
    } catch {
      return null
    }
    const versions = entries.filter((entry) => cliVersionSchema.safeParse(entry).success && existsSync(this.binaryOf(entry)))
    this.installed = versions.sort(compareCliVersions).at(-1) ?? null
    return this.installed
  }

  /** The binary to run, or null until a version is installed. */
  binaryPath(): string | null {
    const version = this.installedVersion()
    return version ? this.binaryOf(version) : null
  }

  status(): AtlassianCliInstallStep {
    const version = this.installedVersion()
    if (!version) return this.first
    return this.update ? { state: 'done', version, update: this.update } : { state: 'done', version }
  }

  private changed(): AtlassianCliInstallStep {
    const step = this.status()
    this.deps.onChange(step)
    return step
  }

  private setFirst(step: AtlassianCliInstallStep): AtlassianCliInstallStep {
    this.first = step
    return this.changed()
  }

  private setUpdate(update: AtlassianCliUpdate | null): AtlassianCliInstallStep {
    this.update = update
    return this.changed()
  }

  /** One download at a time, a first install or an update. */
  private work(run: (signal: AbortSignal) => Promise<AtlassianCliInstallStep>): Promise<AtlassianCliInstallStep> {
    const abort = new AbortController()
    this.abort = abort
    this.working = run(abort.signal).finally(() => {
      this.working = null
      this.abort = null
    })
    return this.working
  }

  /** Installs the first version. Requests at the same time share one download. */
  install(): Promise<AtlassianCliInstallStep> {
    if (this.installedVersion()) return Promise.resolve(this.status())
    return this.working ?? this.work((signal) => this.installFirst(signal))
  }

  /**
   * Installs `version` beside the version in use when it is newer, then changes
   * to it. Nothing is done before a first install, for a version that is not
   * newer, or while another download runs.
   */
  updateTo(version: string): Promise<AtlassianCliInstallStep> {
    const installed = this.installedVersion()
    if (!installed || compareCliVersions(version, installed) <= 0) return Promise.resolve(this.status())
    return this.working ?? this.work((signal) => this.installUpdate(version, signal))
  }

  /** Stops a download in progress. The partial file is removed; a first install waits again, and an update is tried at the next check. */
  cancel(): void {
    this.abort?.abort()
  }

  private async installFirst(signal: AbortSignal): Promise<AtlassianCliInstallStep> {
    const version = this.firstVersion
    this.setFirst({ state: 'downloading', receivedBytes: 0, totalBytes: null })
    try {
      await this.download(version, signal, (progress) => this.setFirst(progress))
      this.first = { state: 'waiting' }
      return this.changed()
    } catch (error) {
      if (signal.aborted) return this.setFirst({ state: 'waiting' })
      const reason = error instanceof InstallFailure ? error.reason : 'disk'
      log.warn('atlassian_cli_install_failed', { version, reason, error: error instanceof Error ? error.message : String(error) })
      return this.setFirst({ state: 'failed', reason, message: FAILURE_MESSAGES[reason] })
    }
  }

  private async installUpdate(version: string, signal: AbortSignal): Promise<AtlassianCliInstallStep> {
    this.setUpdate({ state: 'downloading', version, receivedBytes: 0, totalBytes: null })
    try {
      await this.download(version, signal, (progress) => this.setUpdate({ ...progress, version }))
      return this.setUpdate(null)
    } catch (error) {
      if (signal.aborted) return this.setUpdate(null)
      const reason = error instanceof InstallFailure ? error.reason : 'disk'
      log.warn('atlassian_cli_update_failed', { version, reason, error: error instanceof Error ? error.message : String(error) })
      return this.setUpdate({ state: 'failed', version, message: FAILURE_MESSAGES[reason] })
    }
  }

  /** Downloads one version, compares its checksum, and puts it in place. Throws an `InstallFailure`; nothing is left on a failure. */
  private async download(version: string, signal: AbortSignal, report: (progress: DownloadProgress) => void): Promise<void> {
    const asset = cliAssetName(this.deps.platform, this.deps.arch, version)
    if (!asset) throw new InstallFailure('unsupported')
    const partial = `${this.binaryOf(version)}.partial`
    try {
      const expected = await this.publishedChecksum(version, asset, signal)
      const actual = await this.fetchTo(partial, version, asset, signal, report)
      report({ state: 'checking' })
      if (actual !== expected) throw new InstallFailure('checksum')
      await this.place(version, partial)
      log.info('atlassian_cli_installed', { version, asset })
    } catch (error) {
      await rm(partial, { force: true }).catch(() => undefined)
      throw error
    }
  }

  /** A release file. A network fault or a refusal is one failure: the person's action is the same. */
  private async release(name: string, signal: AbortSignal): Promise<Response> {
    let response: Response
    try {
      response = await this.deps.fetch(`${RELEASE_BASE}${name}`, { signal })
    } catch {
      throw new InstallFailure('network')
    }
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined)
      throw new InstallFailure('network')
    }
    return response
  }

  private async publishedChecksum(version: string, asset: string, signal: AbortSignal): Promise<string> {
    const response = await this.release(`SHA256SUMS-v${version}`, signal)
    // The checksum is the trust of the whole install, so it must come from Atlassian's own host.
    if (response.url && new URL(response.url).hostname !== RELEASE_HOST) throw new InstallFailure('network')
    const expected = checksumOf(await response.text(), asset)
    if (!expected) throw new InstallFailure('network')
    return expected
  }

  /** Writes the asset to `partial` and gives its SHA-256. */
  private async fetchTo(partial: string, version: string, asset: string, signal: AbortSignal, report: (progress: DownloadProgress) => void): Promise<string> {
    const response = await this.release(asset, signal)
    const body = response.body
    if (!body) throw new InstallFailure('network')
    const length = Number(response.headers.get('content-length'))
    const totalBytes = Number.isFinite(length) && length > 0 ? length : null
    await mkdir(join(this.deps.directory, version), { recursive: true })
    const hash = createHash('sha256')
    const file = createWriteStream(partial)
    // A write that fails is the disk. The rejection is read only where the loop waits on the file.
    const fileFailed = new Promise<never>((_resolve, reject) => file.once('error', reject))
    fileFailed.catch(() => undefined)
    const reader = body.getReader()
    let receivedBytes = 0
    let reportedAt = 0
    for (;;) {
      let chunk: Uint8Array | undefined
      try {
        chunk = (await reader.read()).value
      } catch {
        // A stream that breaks is the network.
        file.destroy()
        throw new InstallFailure('network')
      }
      if (!chunk) break
      hash.update(chunk)
      receivedBytes += chunk.length
      if (!file.write(chunk)) await Promise.race([once(file, 'drain'), fileFailed])
      if (Date.now() - reportedAt >= PROGRESS_INTERVAL_MS) {
        reportedAt = Date.now()
        report({ state: 'downloading', receivedBytes, totalBytes })
      }
    }
    file.end()
    await Promise.race([once(file, 'finish'), fileFailed])
    report({ state: 'downloading', receivedBytes, totalBytes })
    return hash.digest('hex')
  }

  /**
   * Makes the checked file the binary of its version, then removes each other
   * version. A version that a process still runs cannot be removed on Windows;
   * the next daily check removes it.
   */
  private async place(version: string, partial: string): Promise<void> {
    await chmod(partial, 0o755)
    await rename(partial, this.binaryOf(version))
    this.installed = version
    await this.removeOtherVersions(version)
  }

  private async removeOtherVersions(inUse: string): Promise<void> {
    for (const entry of await readdir(this.deps.directory).catch(() => [])) {
      if (entry !== inUse) await rm(join(this.deps.directory, entry), { recursive: true, force: true }).catch(() => undefined)
    }
  }

  /**
   * Removes each folder that is not the version in use. The daily check calls
   * it too, so a version that Windows did not let go of during an update is
   * removed at the next check and not only at the next update.
   */
  async removeOlderVersions(): Promise<void> {
    const inUse = this.installedVersion()
    // A download in progress has its partial file in a folder of its own.
    if (inUse && !this.working) await this.removeOtherVersions(inUse)
  }
}
