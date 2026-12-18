import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { z } from 'zod'
import { isServerUpdateActive, serverUpdateOperationSchema, type ServerUpdateOperation } from '@solus/contracts/server-update'
import { renameRetrying } from './rename-retry'
import { isProcessAlive, readLockFile } from './runtime'
import { assertCompatibleRelease, readReleaseManifest, type stageServerRelease } from './server-release'
import { beginUpdateData, discardUpdateData, restoreUpdateData, syncDirectory, syncFile, type UpdateDataCopy } from './update-data'
import { activateVersion, currentVersionDir, currentVersionName, finalizeStagedVersion, pruneStaleDownloads, removeVersion, versionDir } from './version-store'

const PROGRESS_STEPS = 50

const receiptSchema = serverUpdateOperationSchema.extend({ previousVersion: z.string().optional() })

export interface UpdateLocation {
  runtimeDir: string
  dataDir: string
}

export class ServerUpdate {
  #operation: ServerUpdateOperation
  #staged: string | null = null
  #dataCopy: UpdateDataCopy | null = null
  #isTrial = false

  private constructor(
    private readonly location: UpdateLocation,
    operation: ServerUpdateOperation,
    private readonly fromVersion: string | undefined,
  ) {
    this.#operation = operation
  }

  static start(location: UpdateLocation, operation: ServerUpdateOperation, fromVersion: string): ServerUpdate {
    const update = new ServerUpdate(location, { ...operation, phase: 'downloading' }, fromVersion)
    update.#persist()
    return update
  }

  static recover(location: UpdateLocation): ServerUpdate | null {
    const update = ServerUpdate.#read(location)
    if (update?.isActive) {
      try {
        restoreStoppedData(location)
        update.#returnToPreviousVersion()
        update.#moveTo('failed', 'The update was interrupted. The previous installation was retained.')
      } catch (error) {
        throw new Error(`Update recovery failed: ${error instanceof Error ? error.message : String(error)}`)
      }
    }
    discardUpdateData(location.runtimeDir)
    pruneStaleDownloads(location.runtimeDir)
    return update
  }

  static #read(location: UpdateLocation): ServerUpdate | null {
    const path = receiptPath(location.runtimeDir)
    if (!existsSync(path)) return null
    try {
      const { previousVersion, ...operation } = receiptSchema.parse(JSON.parse(readFileSync(path, 'utf8')))
      return new ServerUpdate(location, operation, previousVersion)
    } catch {
      throw new Error('The update record is invalid. Check this host manually.')
    }
  }

  get operation(): ServerUpdateOperation {
    return this.#operation
  }

  get isActive(): boolean {
    return isServerUpdateActive(this.#operation)
  }

  get isTrial(): boolean {
    return this.#isTrial
  }

  get canInstall(): boolean {
    return this.#operation.phase === 'restarting' && this.#staged !== null
  }

  async download(stage: typeof stageServerRelease, installDir: string, onProgress: () => void): Promise<void> {
    const reportProgress = (fraction: number) => {
      if (this.#operation.phase !== 'downloading') return
      const progress = Math.floor(fraction * PROGRESS_STEPS) / PROGRESS_STEPS
      if (progress <= (this.#operation.progress ?? -1)) return
      this.#operation = { ...this.#operation, progress }
      onProgress()
    }
    const staged = await stage(this.location.runtimeDir, installDir, this.#operation.version, reportProgress)
    if (this.#operation.phase !== 'downloading') {
      rmSync(dirname(staged), { recursive: true, force: true })
      return
    }
    this.#staged = staged
    this.#operation = { ...this.#operation, progress: undefined }
    this.#moveTo('waiting')
  }

  cancel(): void {
    this.#dropStagedRelease()
    this.#moveTo('cancelled')
  }

  prepareRestart(): void {
    try {
      const current = currentVersionDir(this.location.runtimeDir)
      if (!current || !this.#staged) throw new Error('The server installation is missing.')
      assertCompatibleRelease(current, this.#staged, this.#operation.version)
      this.#dataCopy = beginUpdateData(this.location.runtimeDir, this.location.dataDir)
    } catch (error) {
      this.abandon(error instanceof Error ? error.message : String(error))
      return
    }
    this.#moveTo('restarting')
  }

  install(): string | null {
    if (!this.canInstall) return null
    const staged = this.#staged
    const dataCopy = this.#dataCopy
    this.#staged = null
    this.#dataCopy = null
    if (!staged) return null
    const { runtimeDir, dataDir } = this.location
    try {
      const backup = dataCopy ?? beginUpdateData(runtimeDir, dataDir)
      backup.finish()
      finalizeStagedVersion(staged, runtimeDir, this.#operation.version)
      activateVersion(runtimeDir, this.#operation.version)
      this.#isTrial = true
      return versionDir(runtimeDir, this.#operation.version)
    } catch (error) {
      dataCopy?.discard()
      this.#moveTo('failed', error instanceof Error ? error.message : String(error))
      return null
    }
  }

  confirm(version: string): boolean {
    if (version !== this.#operation.version) return false
    this.#isTrial = false
    this.#moveTo('succeeded')
    discardUpdateData(this.location.runtimeDir)
    return true
  }

  rollBack(reason: string): string | null {
    const { runtimeDir, dataDir } = this.location
    this.#isTrial = false
    restoreUpdateData(runtimeDir, dataDir)
    if (this.fromVersion) activateVersion(runtimeDir, this.fromVersion)
    removeVersion(runtimeDir, this.#operation.version)
    this.#moveTo('failed', reason)
    discardUpdateData(runtimeDir)
    return currentVersionDir(runtimeDir)
  }

  abandon(reason: string): void {
    this.#dropStagedRelease()
    this.release()
    if (this.isActive) this.#moveTo('failed', reason)
  }

  release(): void {
    this.#dataCopy?.discard()
    this.#dataCopy = null
  }

  #dropStagedRelease(): void {
    if (this.#staged) rmSync(dirname(this.#staged), { recursive: true, force: true })
    this.#staged = null
  }

  #moveTo(phase: ServerUpdateOperation['phase'], message?: string): void {
    this.#operation = message === undefined ? { ...this.#operation, phase } : { ...this.#operation, phase, message }
    this.#persist()
  }

  #persist(): void {
    const path = receiptPath(this.location.runtimeDir)
    writeFileSync(`${path}.tmp`, JSON.stringify({ ...this.#operation, previousVersion: this.fromVersion }), { mode: 0o600 })
    syncFile(`${path}.tmp`)
    renameRetrying(`${path}.tmp`, path)
    syncDirectory(this.location.runtimeDir)
  }

  #returnToPreviousVersion(): void {
    const { runtimeDir } = this.location
    if (currentVersionName(runtimeDir) === this.#operation.version) {
      if (!this.fromVersion) throw new Error('No previous version was recorded to restore.')
      activateVersion(runtimeDir, this.fromVersion)
    }
    removeVersion(runtimeDir, this.#operation.version)
    readReleaseManifest(currentVersionDir(runtimeDir)!)
  }
}

function receiptPath(runtimeDir: string): string {
  return join(runtimeDir, 'update.json')
}

function restoreStoppedData(location: UpdateLocation): void {
  const child = readLockFile(join(location.dataDir, 'server.lock'))
  if (child && isProcessAlive(child.pid)) throw new Error('The previous server is still stopping. Retry after it exits.')
  restoreUpdateData(location.runtimeDir, location.dataDir)
}
