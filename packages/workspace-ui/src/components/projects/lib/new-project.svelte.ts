import { projectRootKey, rootFor, rootHeldElsewhere, rootRefusal, rootRefusalText } from '@solus/client-core/projects'
import { serverConnections } from '@solus/client-core/server-connections'
import { safeProjectDirName } from '@solus/contracts/project-folder-name'
import type { ProjectBadge } from '@solus/contracts/project-badge'
import type { ProjectRepository } from '@solus/contracts/shared-projects'
import type { Place } from '@solus/contracts/types'
import { SvelteSet } from 'svelte/reactivity'
import { projectsStore, type CreatedProject } from '../../../contexts/projects/projects.store.svelte'
import type { ShareChoice } from '../../../contexts/projects/project-drafts'
import {
  draftCloneKey,
  draftFolderOfRepository,
  draftFolderOfRoot,
  draftFolderToMake,
  draftIcon,
  draftNote,
  draftRepositories,
  draftRoots,
  suggestedProjectName,
  withDraftFolder,
  type DraftFolder,
} from './new-project-draft'

const HOST_NOT_READY = 'This host is not ready. Wait until it is connected, then try again.'

export class NewProjectState {
  fromFolders = $state(false)
  parent = $state<string | null>(null)
  folders = $state.raw<DraftFolder[]>([])
  typedName = $state<string | null>(null)
  badge = $state.raw<ProjectBadge | undefined>(undefined)
  share = $state.raw<ShareChoice>({ kind: 'only-me' })
  isCreating = $state(false)
  problem = $state<string | null>(null)
  private readonly readingKeys = new SvelteSet<string>()
  private readonly reads = new Set<Promise<void>>()

  private readonly chosenFolders = $derived(this.fromFolders ? this.folders : [])
  readonly suggestedName = $derived(suggestedProjectName(this.chosenFolders.map((folder) => folder.name)))
  readonly name: string = $derived(this.typedName?.trim() || this.suggestedName)
  readonly folderName = $derived(this.name ? safeProjectDirName(this.name) : '')
  readonly icon = $derived(draftIcon(this.name, this.badge, this.chosenFolders))
  readonly note: string = $derived(draftNote(this.folders, this.share))

  get canCreate(): boolean {
    if (this.isCreating) return false
    return this.fromFolders ? this.folders.length > 0 || this.readingKeys.size > 0 : !!this.name
  }

  hasFolder(place: Place): boolean {
    const key = this.keyOf(place)
    return key !== null && this.folders.some((folder) => folder.key === key)
  }

  hasClone(repositoryKey: string): boolean {
    return this.folders.some((folder) => folder.key === draftCloneKey(repositoryKey))
  }

  isReading(place: Place): boolean {
    const key = this.keyOf(place)
    return key !== null && this.readingKeys.has(key)
  }

  holderOf(place: Place): string | null {
    const hostId = this.hostIdOf(place.serverId)
    return hostId ? rootHeldElsewhere(projectsStore.projects, null, { hostId, path: place.path })?.name ?? null : null
  }

  remove(key: string): void {
    this.problem = null
    this.folders = this.folders.filter((folder) => folder.key !== key)
  }

  removeLast(): void {
    const last = this.folders.at(-1)
    if (last) this.remove(last.key)
  }

  toggleFolder(place: Place): void {
    this.problem = null
    const key = this.keyOf(place)
    if (!key) {
      this.problem = HOST_NOT_READY
      return
    }
    if (this.readingKeys.delete(key)) return
    if (this.folders.some((folder) => folder.key === key)) {
      this.remove(key)
      return
    }
    this.addFolder(place)
  }

  addFolder(place: Place): void {
    const key = this.keyOf(place)
    if (!key || this.hasFolder(place) || this.readingKeys.has(key)) return
    this.problem = null
    const read = this.readFolder(place, key).finally(() => this.reads.delete(read))
    this.reads.add(read)
  }

  toggleClone(repository: ProjectRepository): void {
    if (this.hasClone(repository.repositoryKey)) {
      this.remove(draftCloneKey(repository.repositoryKey))
      return
    }
    this.problem = null
    this.folders = withDraftFolder(this.folders, draftFolderOfRepository(repository))
  }

  makeFolder(name: string, place: Place): void {
    const hostId = this.hostIdOf(place.serverId)
    this.problem = hostId ? null : HOST_NOT_READY
    if (hostId) this.folders = withDraftFolder(this.folders, draftFolderToMake(name, place, hostId))
  }

  async create(serverId: string): Promise<CreatedProject | null> {
    if (!this.canCreate) return null
    this.isCreating = true
    this.problem = null
    let createdFolder: DraftFolder | undefined
    try {
      if (this.fromFolders) {
        await Promise.all(this.reads)
        if (this.problem || this.folders.length === 0) return null
        await this.makeFolders()
      } else {
        const hostId = this.hostIdOf(serverId)
        if (!hostId) throw new Error(HOST_NOT_READY)
        const { path } = await serverConnections.apiFor(serverId).setupCreateProject({
          name: this.name,
          parent: this.parent ?? undefined,
        })
        createdFolder = draftFolderOfRoot({ hostId, path, name: this.folderName })
      }
      const folders = createdFolder ? [createdFolder] : this.folders
      return await projectsStore.create({
        name: this.name,
        description: '',
        badge: this.badge,
        roots: draftRoots(folders),
        clones: draftRepositories(folders),
        share: this.share,
        serverId,
      })
    } catch (error) {
      if (createdFolder) {
        this.folders = [createdFolder]
        this.fromFolders = true
      }
      const message = error instanceof Error && error.message ? error.message : 'Solus could not make the project.'
      this.problem = createdFolder ? `Folder created. Retry to save the project. ${message}` : message
      return null
    } finally {
      this.isCreating = false
    }
  }

  private async makeFolders(): Promise<void> {
    for (const folder of this.folders) {
      if (folder.kind !== 'new') continue
      const { path } = await serverConnections.apiFor(folder.place.serverId).setupCreateProject({ name: folder.name })
      const made = draftFolderOfRoot({ ...folder.root, path })
      this.folders = this.folders.map((held) => (held.key === folder.key ? made : held))
    }
  }

  private async readFolder(place: Place, key: string): Promise<void> {
    this.readingKeys.add(key)
    try {
      const scan = await projectsStore.scanFolder(place)
      if (!this.readingKeys.has(key)) return
      const hostId = this.hostIdOf(place.serverId)
      if (!hostId) throw new Error(HOST_NOT_READY)
      const root = rootFor(hostId, scan)
      const holder = this.holderOf({ serverId: place.serverId, path: root.path })
      const refusal = scan.state === 'missing' ? 'missing' : rootRefusal(draftRoots(this.folders), root)
      if (holder) this.problem = `${root.name} is in the project ${holder}`
      else if (refusal) this.problem = rootRefusalText(refusal)
      else this.folders = withDraftFolder(this.folders, draftFolderOfRoot(root))
    } catch (error) {
      if (this.readingKeys.has(key)) this.problem = error instanceof Error && error.message ? error.message : 'The host could not read the folder.'
    } finally {
      this.readingKeys.delete(key)
    }
  }

  private keyOf(place: Place): string | null {
    const hostId = this.hostIdOf(place.serverId)
    return hostId ? projectRootKey({ hostId, path: place.path }) : null
  }

  private hostIdOf(serverId: string): string | null {
    return projectsStore.hosts.find((host) => host.serverId === serverId)?.hostId ?? null
  }
}
