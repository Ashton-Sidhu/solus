import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { basename, join } from 'node:path'
import { keptFolderIdOf, type KeptFolder, type KeptFolderAddress } from '@solus/contracts/kept-folders'
import type { Actor } from '../../admission/actor'
import type { Principal } from '../../admission/principal'
import { cloneKeptFolder, ensureOwnRepository, keepFolder, keptFolderAddressAt, loadKeptFolder, saveKeptFolder, type KeptFolderAccessOf } from '../../git/kept-folder-git'
import { GitUnavailableError } from '../../git/git-availability'
import { hostIdentity } from '../../host/host-identity'
import { createLogger } from '../../logger'
import type { SharedProjectReader, SharedProjects } from '../../sync/shared-projects/shared-projects'
import { projectsRootFor } from '../../workspace'
import { withActorScope } from '../seats/acting-identity'

const log = createLogger('Projects', 'kept-folders.ts')

export const INSTALL_GIT_TEXT = 'Install Git to get this folder.'

export interface KeptFoldersDeps {
  sharedProjects: Pick<SharedProjects, 'readerFor' | 'createKeptFolder' | 'keptFolderAccess'>
  settle: () => void
}

function folderNameOf(name: string): string {
  return name.replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^[.-]+|-+$/g, '') || 'folder'
}

function keepKeyOf(sharedProjectId: string, path: string): string {
  return createHash('sha256').update(`${hostIdentity().publicKey()}\n${sharedProjectId}\n${path}`).digest('hex')
}

export function freeFolderIn(parent: string, name: string): string {
  const base = folderNameOf(name)
  for (let attempt = 1; ; attempt++) {
    const path = join(parent, attempt === 1 ? base : `${base}-${attempt}`)
    if (!existsSync(path)) return path
  }
}

export function conflictNote(path: string, files: readonly string[]): string {
  const named = files.length > 0 ? ` in ${files.slice(0, 10).join(', ')}${files.length > 10 ? ` and ${files.length - 10} more files` : ''}` : ''
  return `Solus keeps the folder ${JSON.stringify(path)}. Its copy in Solus has changes that conflict with the changes on this host${named}. Solus fetched that copy as \`solus/main\` and did not merge it. In that folder, run \`git merge solus/main\`, resolve the conflicts, and commit. Solus saves the folder when the turn ends.`
}

export class KeptFolders {
  constructor(private readonly deps: KeptFoldersDeps) {}

  private readerOf(principal: Principal, organizationId: string): SharedProjectReader {
    const reader = this.deps.sharedProjects.readerFor(principal, organizationId)
    if (!reader) throw new Error('Sign in to an organization to keep folders in Solus.')
    return reader
  }

  private accessOf(reader: SharedProjectReader, keptFolderId: string): KeptFolderAccessOf {
    return (access) => this.deps.sharedProjects.keptFolderAccess(reader, keptFolderId, access)
  }

  async keep(principal: Principal, organizationId: string, sharedProjectId: string, path: string): Promise<KeptFolder> {
    const reader = this.readerOf(principal, organizationId)
    await ensureOwnRepository(path)
    const kept = await this.deps.sharedProjects.createKeptFolder(reader, sharedProjectId, basename(path), keepKeyOf(sharedProjectId, path))
    await keepFolder(path, { organizationId, keptFolderId: kept.id }, this.accessOf(reader, kept.id))
    log.info('kept_folder_kept', { organizationId, sharedProjectId, keptFolderId: kept.id })
    this.deps.settle()
    return kept
  }

  async clone(principal: Principal, organizationId: string, repository: { repositoryKey: string; name: string }): Promise<string> {
    const keptFolderId = keptFolderIdOf(repository.repositoryKey)
    if (!keptFolderId) throw new Error('This is not a folder that Solus keeps.')
    const reader = this.readerOf(principal, organizationId)
    const path = freeFolderIn(projectsRootFor(principal), repository.name)
    try {
      await cloneKeptFolder(path, { organizationId, keptFolderId }, this.accessOf(reader, keptFolderId))
    } catch (error) {
      if (error instanceof GitUnavailableError) throw new Error(INSTALL_GIT_TEXT)
      throw error
    }
    log.info('kept_folder_cloned', { organizationId, keptFolderId })
    return path
  }

  async turnStarted(path: string, actor: Actor): Promise<string | null> {
    return withActorScope(actor, async () => {
      const address = await keptFolderAddressAt(path).catch(() => null)
      if (!address) return null
      const result = await this.sync(address, actor, (accessOf) => loadKeptFolder(path, accessOf))
      return result?.state === 'conflict' ? conflictNote(path, result.files) : null
    })
  }

  async turnEnded(path: string, actor: Actor): Promise<void> {
    await withActorScope(actor, async () => {
      const address = await keptFolderAddressAt(path).catch(() => null)
      if (address) await this.sync(address, actor, (accessOf) => saveKeptFolder(path, accessOf))
    })
  }

  private async sync<T extends { state: string }>(address: KeptFolderAddress, actor: Actor, run: (accessOf: KeptFolderAccessOf) => Promise<T>): Promise<T | null> {
    try {
      const reader = this.readerOf(actor.principal, address.organizationId)
      const result = await run(this.accessOf(reader, address.keptFolderId))
      log.info('kept_folder_synced', { organizationId: address.organizationId, keptFolderId: address.keptFolderId, state: result.state })
      return result
    } catch (error) {
      log.warn('kept_folder_sync_failed', { organizationId: address.organizationId, keptFolderId: address.keptFolderId, error: error instanceof Error ? error.message : String(error) })
      return null
    }
  }
}
