import { hasEnoughFolders, type ProjectFolderScan, type ProjectRoot } from '@solus/contracts/projects'
import type { ProjectBadge } from '@solus/contracts/project-badge'
import type { PersonalSettings } from '@solus/contracts/settings'
import type { Place } from '@solus/contracts/types'
import { subscribeAllHosts } from '@solus/client-core/host-events'
import { untrack } from 'svelte'
import { SvelteMap, SvelteSet } from 'svelte/reactivity'
import { serverConnections } from '@solus/client-core/server-connections'
import { rootFor } from '@solus/client-core/projects'
import { sameRepository, withoutFolder, withoutRepository, withRepositoryKeys, withRepository, withRootRepositories, type ProjectFolder } from '@solus/client-core/project-folders'
import {
  EMPTY_PROJECT_SETUP,
  SHARED_PROJECT_CONFLICT_TEXT,
  sharedDraftOf,
  type ProjectDetails,
  type ProjectRepository,
  type ProjectSetUpResult,
  type ProjectSetup,
  type SharedProject,
  type SharedProjectDirectory,
  type SharedProjectDraft,
} from '@solus/contracts/shared-projects'
import { accountStore } from '../account/account.store.svelte'
import { organizationSelection } from '../connections/organization-selection.store.svelte'
import { serversStore } from '../connections/servers.store.svelte'
import { foldersStore } from './folders.store.svelte'
import type { LogicalProject } from './project-catalog'
import { ProjectCopies } from './project-copies.svelte'
import { provideProjectRules } from './project-rules'
import { taskHostId } from '../tasks/task-sources.store.svelte'
import { withTaskSources } from '../../components/tasks/sources/lib/task-source-setup'
import { toasts } from '../../lib/toasts'
import { boardsWithout, folderItems, pinChange, projectItems, setUpProblems, type BoardsQuestion, type ProjectItem } from './project-items'
import { visibilityOf, type ShareChoice } from './project-drafts'
import { foldersToChoose, publishRequestOf, type FolderChoice } from './folder-choices'
import type { ProjectPublishFolderRequest } from '@solus/contracts/kept-folders'

export interface ProjectPinSettings {
  readonly pinnedProjectIds: PersonalSettings['pinnedProjectIds']
  readonly issueSources: PersonalSettings['issueSources']
  setPersonal(key: 'pinnedProjectIds', value: PersonalSettings['pinnedProjectIds']): boolean
  setPersonal(key: 'issueSources', value: PersonalSettings['issueSources']): boolean
}

export type ProjectSaveResult = { kind: 'saved' } | { kind: 'conflict'; text: string }

export interface SharedResult {
  projectId: string
  problems: string[]
}

export interface NewProjectDraft {
  name: string
  description: string
  badge: ProjectBadge | undefined
  roots: ProjectRoot[]
  clones: ProjectRepository[]
  share: ShareChoice
  serverId: string
}

export interface CreatedProject {
  projectId: string
  name: string
  cloneNames: string[]
  savedId: string | null
  folder: Place | null
  whenCloned: Promise<ReadyProject | null> | null
}

export interface ReadyProject {
  savedId: string
  folder: Place
}

export interface ProjectSetUpProgress {
  isRunning: boolean
  cloneNames: string[]
  problems: string[]
}

export interface ProjectChange {
  name?: string
  description?: string
  badge?: ProjectBadge | null
  setup?: ProjectSetup
  repositories?: ProjectRepository[]
  share?: ShareChoice
}

function draftWith(project: SharedProject, change: ProjectChange): SharedProjectDraft {
  const draft = sharedDraftOf(project)
  if (change.name !== undefined) draft.name = change.name.trim()
  if (change.description !== undefined) draft.description = change.description
  if (change.badge !== undefined) {
    if (change.badge) draft.badge = change.badge
    else delete draft.badge
  }
  if (change.setup) draft.setup = change.setup
  if (change.repositories) draft.repositories = change.repositories
  if (change.share) Object.assign(draft, visibilityOf(change.share))
  return draft
}

function localDetailsWith(details: ProjectDetails | undefined, change: ProjectChange): ProjectDetails {
  const next: ProjectDetails = { ...details }
  if (change.description !== undefined) next.description = change.description
  if (change.setup) next.setup = change.setup
  if (change.repositories) next.repositories = change.repositories
  return next
}

const NO_HOST_READY = 'No host is ready. Connect a host, then try again.'

type ProjectSetUpTarget = { projectId: string } | { sharedProjectId: string }

class ProjectsStore extends ProjectCopies {
  directory = $state<SharedProjectDirectory | null>(null)
  isLoading = $state(false)
  error = $state<string | null>(null)
  #watchCount = 0
  #stopWatching: (() => void) | null = null
  #readCount = 0
  readonly #movedIds = new SvelteMap<string, string>()
  readonly #pendingDeleteIds = new SvelteSet<string>()
  readonly #setUps = new SvelteMap<string, ProjectSetUpProgress>()

  readonly #shownDirectory: SharedProjectDirectory | null = $derived(
    this.directory?.organizationId && this.directory.organizationId === organizationSelection.activeOrganizationId ? this.directory : null,
  )
  readonly #folderProjects: LogicalProject[] = $derived(
    [...foldersStore.logicalProjects(), ...foldersStore.missingProjects].filter(
      (folder) => !folder.checkouts.some((checkout) => this.projectsOfFolder({ serverId: checkout.serverId, path: checkout.projectRoot }).length > 0),
    ),
  )
  readonly #folders: ProjectItem[] = $derived(
    folderItems(this.#folderProjects, (serverId) => this.hosts.find((host) => host.serverId === serverId)?.hostId ?? null),
  )
  readonly items: ProjectItem[] = $derived(
    projectItems(this.projects, this.#shownDirectory?.projects ?? [], this.#folders, (roots) => this.keyedRoots(roots)).filter((item) => !this.#pendingDeleteIds.has(item.id)),
  )

  get serverIdHere(): string | null {
    return taskHostId()
  }

  get hostIdHere(): string | null {
    const hostId = this.serverIdHere
    return this.hosts.find((host) => host.serverId === hostId)?.hostId ?? null
  }

  keyedRoots(roots: readonly ProjectRoot[]): ProjectRoot[] {
    return withRepositoryKeys(roots, (root) => {
      const serverId = this.hostOf(root.hostId)?.serverId
      return serverId ? foldersStore.listedRepositoryKey(serverId, root.path) : null
    })
  }

  get teams() {
    return this.#shownDirectory?.teams ?? []
  }

  get hostNameHere(): string {
    const hostId = this.serverIdHere
    return this.hosts.find((host) => host.serverId === hostId)?.label ?? 'this computer'
  }

  hostNameOf(hostId: string): string | null {
    return this.hostOf(hostId)?.label ?? null
  }

  get readAt(): number | null {
    return this.#shownDirectory?.readAt ?? null
  }

  get canShare(): boolean {
    return accountStore.isSignedIn && !!this.#shownDirectory
  }

  get organizationName(): string {
    const organizationId = this.#shownDirectory?.organizationId
    return serversStore.organizations.find((organization) => organization.organizationId === organizationId)?.name
      ?? serversStore.activeOrganizationName
      ?? 'your organization'
  }

  teamName(teamId: string | null): string | null {
    return teamId ? this.teams.find((team) => team.id === teamId)?.name ?? null : null
  }

  readonly #lastUsedByFolder: Map<string, number> = $derived(
    new Map(foldersStore.entries.map((entry) => [`${entry.serverId}\0${entry.projectRoot}`, entry.lastSeenAt])),
  )

  lastUsedAt(item: ProjectItem): number {
    if (item.folder) return Math.max(0, ...item.folder.checkouts.map((checkout) => checkout.lastSeenAt))
    let lastUsed = 0
    for (const root of item.roots) {
      const serverId = this.hostOf(root.hostId)?.serverId
      if (serverId) lastUsed = Math.max(lastUsed, this.#lastUsedByFolder.get(`${serverId}\0${root.path}`) ?? 0)
    }
    return lastUsed || (item.saved?.updatedAt ?? 0)
  }

  itemOf(projectId: string | null | undefined): ProjectItem | null {
    if (!projectId) return null
    const movedId = this.#movedIds.get(projectId)
    return this.items.find((item) => item.id === projectId) ?? (movedId ? this.items.find((item) => item.id === movedId) ?? null : null)
  }

  override watch(): () => void {
    if (this.#watchCount++ === 0) untrack(() => {
      const stopProjects = super.watch()
      const stopChanged = subscribeAllHosts('sharedProjects.changed', (serverId) => {
        if (serverId === this.serverIdHere) void this.load()
      })
      const stopReadiness = serverConnections.onReadinessChange((_serverId, readiness) => {
        if (readiness === 'ready') void this.load()
      })
      const stopOrganization = organizationSelection.onChange(() => void this.load())
      this.#stopWatching = () => { stopProjects(); stopChanged(); stopReadiness(); stopOrganization() }
      void this.load()
    })
    return () => {
      if (--this.#watchCount > 0) return
      this.#stopWatching?.()
      this.#stopWatching = null
    }
  }

  async load(refresh = false): Promise<void> {
    const hostId = this.serverIdHere
    const organizationId = organizationSelection.activeOrganizationId
    const read = ++this.#readCount
    if (this.directory?.organizationId !== organizationId) this.directory = null
    if (!hostId || !organizationId) {
      this.error = null
      this.isLoading = false
      return
    }
    this.isLoading = true
    try {
      const directory = await serverConnections.apiFor(hostId).sharedProjectDirectory(organizationId, { refresh })
      if (read !== this.#readCount || organizationId !== organizationSelection.activeOrganizationId) return
      this.directory = directory
      this.error = directory.error
    } catch (error) {
      if (read === this.#readCount) this.error = error instanceof Error && error.message ? error.message : 'Solus could not read the shared projects.'
    } finally {
      if (read === this.#readCount) this.isLoading = false
    }
  }

  async create(draft: NewProjectDraft): Promise<CreatedProject> {
    const repositories = [...withRootRepositories([], draft.roots), ...draft.clones]
    if (draft.share.kind === 'only-me') {
      const created = await this.createCopy({
        name: draft.name,
        badge: draft.badge,
        roots: draft.roots,
        details: { description: draft.description, repositories },
      })
      return this.#created(draft, created.id, created.id, { projectId: created.id })
    }
    const shared: SharedProjectDraft = {
      name: draft.name.trim(),
      description: draft.description,
      ...visibilityOf(draft.share),
      repositories,
      setup: { instructions: '', setupScript: '', mcpServers: [], taskSources: [] },
    }
    if (draft.badge) shared.badge = draft.badge
    const { api, organizationId } = this.#organizationApi()
    const project = await api.sharedProjectCreate(organizationId, shared)
    this.#keep(project)
    const saved = draft.roots.length > 0
      ? await this.createCopy({ name: project.name, badge: undefined, roots: draft.roots, details: { sharedProjectId: project.id } })
      : null
    return this.#created(draft, project.id, saved?.id ?? null, { sharedProjectId: project.id })
  }

  #created(draft: NewProjectDraft, projectId: string, savedId: string | null, request: ProjectSetUpTarget): CreatedProject {
    const root = draft.roots.find((candidate) => this.hostOf(candidate.hostId)?.serverId === draft.serverId) ?? draft.roots[0]
    const serverId = root ? this.hostOf(root.hostId)?.serverId : undefined
    const cloneNames = draft.clones.map((repository) => repository.name)
    return {
      projectId,
      name: draft.name,
      cloneNames,
      savedId,
      folder: root && serverId ? { serverId, path: root.path } : null,
      whenCloned: cloneNames.length > 0 ? this.#whenCloned(projectId, request, draft.serverId, cloneNames) : null,
    }
  }

  async #whenCloned(projectId: string, request: ProjectSetUpTarget, serverId: string, cloneNames: string[]): Promise<ReadyProject | null> {
    const result = await this.setUp(projectId, request, { serverId, cloneNames })
    const path = result?.rows.find((row) => row.path && (row.state === 'done' || row.state === 'skipped'))?.path
    return result && path ? { savedId: result.projectId, folder: { serverId, path } } : null
  }

  async createForRepository(repository: ProjectRepository): Promise<string> {
    const { api, organizationId } = this.#organizationApi()
    const project = await api.sharedProjectCreate(organizationId, {
      name: repository.name,
      description: '',
      ...visibilityOf({ kind: 'everyone' }),
      repositories: [repository],
      setup: EMPTY_PROJECT_SETUP,
    })
    this.#keep(project)
    return project.id
  }

  async save(item: ProjectItem, change: ProjectChange): Promise<ProjectSaveResult> {
    if (item.sharedProject) {
      const { api, organizationId } = this.#organizationApi()
      const answer = await api.sharedProjectUpdate(organizationId, item.sharedProject.id, item.sharedProject.version, draftWith(item.sharedProject, change))
      this.#keep(answer.kind === 'saved' ? answer.project : answer.current)
      if (answer.kind === 'conflict') return { kind: 'conflict', text: SHARED_PROJECT_CONFLICT_TEXT }
      if (item.saved && change.name !== undefined) await this.saveCopy(item.saved.id, { name: change.name })
      return { kind: 'saved' }
    }
    if (!item.saved && item.folder) {
      await this.#projectOfFolder(item, change)
      return { kind: 'saved' }
    }
    if (!item.saved) throw new Error('Solus cannot read this project now.')
    await this.saveCopy(item.saved.id, { name: change.name, badge: change.badge, details: localDetailsWith(item.saved.details, change) })
    return { kind: 'saved' }
  }

  async share(item: ProjectItem, choice: ShareChoice, folderChoices: ReadonlyMap<string, FolderChoice> = new Map()): Promise<SharedResult> {
    const saved = item.saved ?? (item.folder && !item.isShared ? await this.#projectOfFolder(item) : null)
    if (!saved || item.isShared) throw new Error('Only a project of only you can be shared.')
    const roots = this.keyedRoots(saved.roots)
    const repositories = withRootRepositories(item.repositories, roots)
    const shared: SharedProjectDraft = { name: item.name, description: item.description, ...visibilityOf(choice), repositories, setup: item.setup }
    if (item.badge) shared.badge = item.badge
    const { api, organizationId } = this.#organizationApi()
    const project = await api.sharedProjectCreate(organizationId, shared)
    this.#keep(project)
    await this.saveCopy(saved.id, { roots, details: { sharedProjectId: project.id } })
    const problems: string[] = []
    for (const folder of foldersToChoose(item.folders)) {
      const folderChoice = folderChoices.get(folder.key) ?? 'keep-in-solus'
      try {
        if (folderChoice === 'keep-in-solus') await this.#keepFolder(project.id, folder)
        if (folderChoice === 'publish') await this.#publishFolder(project.id, folder, publishRequestOf(folder))
      } catch (error) {
        problems.push(`${folder.name}: ${error instanceof Error ? error.message : 'Solus could not change this folder.'}`)
      }
    }
    return { projectId: project.id, problems }
  }

  async keepFolder(item: ProjectItem, folder: ProjectFolder): Promise<void> {
    if (!item.sharedProject) throw new Error('Share the project first. Solus keeps the folders of shared projects.')
    await this.#keepFolder(item.sharedProject.id, folder)
  }

  async publishFolder(item: ProjectItem, folder: ProjectFolder): Promise<void> {
    if (item.sharedProject) return this.#publishFolder(item.sharedProject.id, folder, publishRequestOf(folder))
    const { serverId, path } = this.#placeOf(folder)
    const repository = await serverConnections.apiFor(serverId).projectPublishFolder(path, publishRequestOf(folder))
    if (item.saved) await this.saveCopy(item.saved.id, { details: localDetailsWith(item.saved.details, { repositories: withRepository(item.repositories, repository) }) })
    await this.loadHost(serverId)
  }

  async moveIntoSharedRoot(serverId: string, path: string): Promise<ProjectFolderScan> {
    const moved = await serverConnections.apiFor(serverId).projectFolderMove(path)
    return this.scanFolder({ serverId, path: moved })
  }

  #placeOf(folder: ProjectFolder): Place {
    for (const root of folder.roots) {
      const serverId = this.hostOf(root.hostId)?.serverId
      if (serverId) return { serverId, path: root.path }
    }
    throw new Error('The computer with this folder is not connected.')
  }

  async #keepFolder(sharedProjectId: string, folder: ProjectFolder): Promise<void> {
    const { organizationId } = this.#organizationApi()
    const { serverId, path } = this.#placeOf(folder)
    const kept = await serverConnections.apiFor(serverId).projectKeepFolder(organizationId, sharedProjectId, path)
    this.#keep(kept.project)
    await this.loadHost(serverId)
  }

  async #publishFolder(sharedProjectId: string, folder: ProjectFolder, request: ProjectPublishFolderRequest): Promise<void> {
    const { serverId, path } = this.#placeOf(folder)
    const repository = await serverConnections.apiFor(serverId).projectPublishFolder(path, request)
    const { api, organizationId } = this.#organizationApi()
    for (let attempt = 0; attempt < 2; attempt++) {
      const current = this.directory?.projects.find((project) => project.id === sharedProjectId)
      if (!current) throw new Error('Solus cannot read this project now. Open the project list and try again.')
      const others = folder.repositoryKey ? withoutRepository(current.repositories, folder.repositoryKey) : current.repositories
      const answer = await api.sharedProjectUpdate(organizationId, sharedProjectId, current.version, draftWith(current, { repositories: withRepository(others, repository) }))
      this.#keep(answer.kind === 'saved' ? answer.project : answer.current)
      if (answer.kind === 'saved') return this.loadHost(serverId)
    }
    throw new Error(SHARED_PROJECT_CONFLICT_TEXT)
  }

  deleteWithUndo(settings: ProjectPinSettings, item: ProjectItem): void {
    if (this.#pendingDeleteIds.has(item.id)) return
    this.#pendingDeleteIds.add(item.id)
    toasts.undo(`${item.name} deleted`, () => this.#pendingDeleteIds.delete(item.id), {
      onDismiss: () => {
        void this.#delete(settings, item)
          .catch((error) => toasts.error(error instanceof Error ? error.message : 'Solus could not delete the project.'))
          .finally(() => this.#pendingDeleteIds.delete(item.id))
      },
    })
  }

  async #delete(settings: ProjectPinSettings, item: ProjectItem): Promise<void> {
    if (settings.pinnedProjectIds.includes(item.id)) this.setPinned(settings, item, false)
    if (item.folder) await foldersStore.removeProject(item.folder.key)
    if (item.sharedProject) {
      const { api, organizationId } = this.#organizationApi()
      await api.sharedProjectDelete(organizationId, item.sharedProject.id)
      if (this.directory) this.directory = { ...this.directory, projects: this.directory.projects.filter((project) => project.id !== item.id) }
    }
    if (item.saved) await this.deleteCopy(item.saved.id)
  }

  async addFolder(item: ProjectItem, serverId: string, scan: ProjectFolderScan): Promise<ProjectSaveResult> {
    const hostId = this.hosts.find((host) => host.serverId === serverId)?.hostId
    if (!hostId) throw new Error('This host is not ready. Wait until it is connected, then try again.')
    const root = rootFor(hostId, scan)
    const [repository] = withRootRepositories([], [root])
    if (!item.saved && item.folder) {
      await this.#projectOfFolder(item, {}, [root])
      return { kind: 'saved' }
    }
    if (repository && item.canEdit && !item.repositories.some((held) => sameRepository(held.repositoryKey, repository.repositoryKey))) {
      const answer = await this.save(item, { repositories: withRepository(item.repositories, repository) })
      if (answer.kind === 'conflict') return answer
    }
    if (item.saved) {
      await this.saveCopy(item.saved.id, { roots: [...item.saved.roots, root] })
    } else {
      await this.createCopy({ name: item.name, badge: undefined, roots: [root], details: { sharedProjectId: item.id } })
    }
    return { kind: 'saved' }
  }

  async addRepository(item: ProjectItem, repository: ProjectRepository): Promise<ProjectSaveResult> {
    return this.save(item, { repositories: withRepository(item.repositories, repository) })
  }

  async removeFolder(item: ProjectItem, folder: ProjectFolder): Promise<ProjectSaveResult> {
    const saved = item.saved ? this.projectOf(item.saved.id) : undefined
    const kept = saved ? withoutFolder(saved, folder) : null
    const change: ProjectChange = folder.repository ? { repositories: withoutRepository(item.repositories, folder.repository.repositoryKey) } : {}
    if (!item.sharedProject) {
      if (kept) await this.saveCopy(kept.id, { roots: kept.roots, details: localDetailsWith(kept.details, change) })
      return { kind: 'saved' }
    }
    if (change.repositories) {
      const answer = await this.save(item, change)
      if (answer.kind === 'conflict') return answer
    }
    if (!kept) return { kind: 'saved' }
    if (hasEnoughFolders(kept)) await this.saveCopy(kept.id, { roots: kept.roots, details: kept.details })
    else await this.deleteCopy(kept.id)
    return { kind: 'saved' }
  }

  setUpProgressOf(projectId: string): ProjectSetUpProgress | null {
    return this.#setUps.get(projectId) ?? null
  }

  async setUp(projectId: string, request: ProjectSetUpTarget, options: { serverId?: string; cloneNames?: string[] } = {}): Promise<ProjectSetUpResult | null> {
    const cloneNames = options.cloneNames ?? []
    this.#setUps.set(projectId, { isRunning: true, cloneNames, problems: [] })
    let result: ProjectSetUpResult | null = null
    let problems: string[]
    try {
      const serverId = options.serverId ?? this.serverIdHere
      if (!serverId) throw new Error(NO_HOST_READY)
      const api = serverConnections.apiFor(serverId)
      const organizationId = organizationSelection.activeOrganizationId
      if ('sharedProjectId' in request && serverId !== this.serverIdHere && organizationId) await api.sharedProjectDirectory(organizationId, { refresh: true })
      result = await api.projectSetUp(request)
      await this.loadHost(serverId)
      problems = setUpProblems(result)
    } catch (error) {
      problems = [error instanceof Error ? error.message : 'Solus could not set up the project.']
    }
    this.#setUps.set(projectId, { isRunning: false, cloneNames, problems })
    return result
  }

  clearSetUpProblems(projectId: string): void {
    if (this.#setUps.get(projectId)?.isRunning === false) this.#setUps.delete(projectId)
  }

  setPinned(settings: ProjectPinSettings, item: ProjectItem, isPinned: boolean): BoardsQuestion {
    const change = pinChange($state.snapshot(settings.pinnedProjectIds), item.id, isPinned, item.setup.taskSources, settings.issueSources)
    settings.setPersonal('pinnedProjectIds', change.pinnedProjectIds)
    return change.boardsQuestion
  }

  async removeFromPicker(settings: ProjectPinSettings, item: ProjectItem): Promise<BoardsQuestion> {
    const boardsQuestion = settings.pinnedProjectIds.includes(item.id) ? this.setPinned(settings, item, false) : null
    if (item.folder) await foldersStore.removeProject(item.folder.key)
    else if (item.saved) await this.deleteCopy(item.saved.id)
    return boardsQuestion
  }

  removeFromPickerWithUndo(settings: ProjectPinSettings, item: ProjectItem): void {
    if (this.#pendingDeleteIds.has(item.id)) return
    this.#pendingDeleteIds.add(item.id)
    toasts.undo(`${item.name} removed from your picker`, () => this.#pendingDeleteIds.delete(item.id), {
      onDismiss: () => {
        void this.removeFromPicker(settings, item)
          .then((boardsQuestion) => {
            if (boardsQuestion !== 'remove') return
            toasts.show({
              message: `Remove the issue sources of ${item.name} too?`,
              action: { label: 'Remove boards', onAction: () => this.dropBoards(settings, item) },
            })
          })
          .catch((error) => toasts.error(error instanceof Error ? error.message : 'Solus could not remove the project from your picker.'))
          .finally(() => this.#pendingDeleteIds.delete(item.id))
      },
    })
  }

  loadBoards(settings: ProjectPinSettings, item: ProjectItem): boolean {
    const next = withTaskSources({ issueSources: $state.snapshot(settings.issueSources) }, item.setup.taskSources)
    return next ? settings.setPersonal('issueSources', next.issueSources) : true
  }

  dropBoards(settings: ProjectPinSettings, item: ProjectItem): boolean {
    const kept = this.items.filter((other) => other.id !== item.id && settings.pinnedProjectIds.includes(other.id)).flatMap((other) => other.setup.taskSources)
    return settings.setPersonal('issueSources', boardsWithout($state.snapshot(settings.issueSources), item.setup.taskSources, kept))
  }

  async #projectOfFolder(item: ProjectItem, change: ProjectChange = {}, addedRoots: readonly ProjectRoot[] = []) {
    const roots = [...item.roots, ...addedRoots]
    const savedId = crypto.randomUUID()
    this.#movedIds.set(item.id, savedId)
    try {
      return await this.createCopy({
        id: savedId,
        name: change.name?.trim() || item.name,
        badge: change.badge ?? undefined,
        roots,
        details: localDetailsWith({ repositories: withRootRepositories([], roots) }, change),
      })
    } catch (error) {
      this.#movedIds.delete(item.id)
      throw error
    }
  }

  #api() {
    const hostId = this.serverIdHere
    if (!hostId) throw new Error(NO_HOST_READY)
    return serverConnections.apiFor(hostId)
  }

  #organizationApi() {
    const organizationId = organizationSelection.activeOrganizationId
    if (!organizationId) throw new Error('Choose an organization in the switcher, then try again.')
    return { api: this.#api(), organizationId }
  }

  #keep(project: SharedProject): void {
    const directory = this.directory
    if (!directory || directory.organizationId !== project.organizationId) return
    const others = directory.projects.filter((held) => held.id !== project.id)
    this.directory = { ...directory, projects: [...others, project] }
  }
}

export const projectsStore = new ProjectsStore()

provideProjectRules({
  isContainerRoot: (folder) => projectsStore.isContainerRoot(folder),
  projectOf: (projectId) => projectsStore.projectOf(projectId),
})
