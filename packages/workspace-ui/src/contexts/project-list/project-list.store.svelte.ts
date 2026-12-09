import type { CodebaseFolderScan, CodebaseRoot } from '@solus/contracts/codebases'
import type { CodebaseBadge } from '@solus/contracts/codebase-badge'
import type { PersonalSettings } from '@solus/contracts/settings'
import { subscribeAllHosts } from '@solus/client-core/host-events'
import { SvelteMap, SvelteSet } from 'svelte/reactivity'
import { serverConnections } from '@solus/client-core/server-connections'
import {
  EMPTY_PROJECT_SETUP,
  SHARED_PROJECT_CONFLICT_TEXT,
  type CodebaseProject,
  type ProjectRepository,
  type ProjectSetUpResult,
  type ProjectSetup,
  type SharedProject,
  type SharedProjectDirectory,
  type SharedProjectDraft,
} from '@solus/contracts/shared-projects'
import { accountStore } from '../account/account.store.svelte'
import { codebasesStore } from '../codebases/codebases.store.svelte'
import { organizationSelection } from '../connections/organization-selection.store.svelte'
import { serversStore } from '../connections/servers.store.svelte'
import { projectsStore } from '../projects/projects.store.svelte'
import type { LogicalProject } from '../projects/project-catalog'
import { taskHostId } from '../tasks/task-sources.store.svelte'
import { withTaskSources } from '../../components/tasks/sources/lib/task-source-setup'
import { toasts } from '../../lib/toasts'
import { boardsWithout, folderItems, pinChange, projectItems, type BoardsQuestion, type ProjectItem } from './project-list'
import {
  repositoryOfRoot,
  scannedRoot,
  sharedDraftOf,
  visibilityOf,
  withRepository,
  withoutRepository,
  type ShareChoice,
} from './project-drafts'

export interface ProjectPinSettings {
  readonly pinnedProjectIds: PersonalSettings['pinnedProjectIds']
  readonly issueSources: PersonalSettings['issueSources']
  setPersonal(key: 'pinnedProjectIds', value: PersonalSettings['pinnedProjectIds']): boolean
  setPersonal(key: 'issueSources', value: PersonalSettings['issueSources']): boolean
}

export type ProjectSaveResult = { kind: 'saved' } | { kind: 'conflict'; text: string }

export interface NewProjectDraft {
  name: string
  description: string
  badge: CodebaseBadge | undefined
  roots: CodebaseRoot[]
  clones: ProjectRepository[]
  share: ShareChoice
}

export interface ProjectChange {
  name?: string
  description?: string
  badge?: CodebaseBadge | null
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

function localProjectWith(project: CodebaseProject | undefined, change: ProjectChange): CodebaseProject {
  const next: CodebaseProject = { ...project }
  if (change.description !== undefined) next.description = change.description
  if (change.setup) next.setup = change.setup
  if (change.repositories) next.repositories = change.repositories
  return next
}

class ProjectListStore {
  directory = $state<SharedProjectDirectory | null>(null)
  isLoading = $state(false)
  error = $state<string | null>(null)
  #watchCount = 0
  #stopWatching: (() => void) | null = null
  #readCount = 0
  readonly #movedIds = new SvelteMap<string, string>()
  readonly #pendingDeleteIds = new SvelteSet<string>()

  readonly #shownDirectory: SharedProjectDirectory | null = $derived(
    this.directory?.organizationId && this.directory.organizationId === organizationSelection.activeOrganizationId ? this.directory : null,
  )
  readonly #folderProjects: LogicalProject[] = $derived(
    projectsStore.logicalProjects().filter(
      (folder) => !folder.checkouts.some((checkout) => codebasesStore.codebasesOfFolder({ serverId: checkout.serverId, path: checkout.projectRoot }).length > 0),
    ),
  )
  readonly #folders: ProjectItem[] = $derived(
    folderItems(this.#folderProjects, (serverId) => codebasesStore.hosts.find((host) => host.serverId === serverId)?.hostId ?? null),
  )
  readonly items: ProjectItem[] = $derived(
    projectItems(codebasesStore.codebases, this.#shownDirectory?.projects ?? [], this.#folders).filter((item) => !this.#pendingDeleteIds.has(item.id)),
  )

  get hostId(): string | null {
    return taskHostId()
  }

  get hostIdHere(): string | null {
    const hostId = this.hostId
    return codebasesStore.hosts.find((host) => host.serverId === hostId)?.hostId ?? null
  }

  get teams() {
    return this.#shownDirectory?.teams ?? []
  }

  get hostNameHere(): string {
    const hostId = this.hostId
    return codebasesStore.hosts.find((host) => host.serverId === hostId)?.label ?? 'this computer'
  }

  hostNameOf(hostId: string): string | null {
    return codebasesStore.hostOf(hostId)?.label ?? null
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

  repositoryKeyOfRoot(codebaseId: string, root: Pick<CodebaseRoot, 'hostId' | 'path' | 'repositoryKey'>): string | null {
    if (root.repositoryKey) return root.repositoryKey
    for (const group of codebasesStore.membersOf(codebaseId)) {
      const entry = group.roots.find((candidate) => candidate.root.hostId === root.hostId && candidate.root.path === root.path)
      if (entry?.member?.repositoryKey) return entry.member.repositoryKey
    }
    return null
  }

  readonly #lastUsedByFolder: Map<string, number> = $derived(
    new Map(projectsStore.entries.map((entry) => [`${entry.serverId}\0${entry.projectRoot}`, entry.lastSeenAt])),
  )

  lastUsedAt(item: ProjectItem): number {
    if (item.folder) return Math.max(0, ...item.folder.checkouts.map((checkout) => checkout.lastSeenAt))
    let lastUsed = 0
    for (const root of item.roots) {
      const serverId = codebasesStore.hostOf(root.hostId)?.serverId
      if (serverId) lastUsed = Math.max(lastUsed, this.#lastUsedByFolder.get(`${serverId}\0${root.path}`) ?? 0)
    }
    return lastUsed || (item.codebase?.updatedAt ?? 0)
  }

  itemOf(projectId: string | null | undefined): ProjectItem | null {
    if (!projectId) return null
    const movedId = this.#movedIds.get(projectId)
    return this.items.find((item) => item.id === projectId) ?? (movedId ? this.items.find((item) => item.id === movedId) ?? null : null)
  }

  watch(): () => void {
    if (this.#watchCount++ === 0) {
      const stopCodebases = codebasesStore.watch()
      const stopChanged = subscribeAllHosts('sharedProjects.changed', (serverId) => {
        if (serverId === this.hostId) void this.load()
      })
      const stopReadiness = serverConnections.onReadinessChange((_serverId, readiness) => {
        if (readiness === 'ready') void this.load()
      })
      const stopOrganization = organizationSelection.onChange(() => void this.load())
      this.#stopWatching = () => { stopCodebases(); stopChanged(); stopReadiness(); stopOrganization() }
      void this.load()
    }
    return () => {
      if (--this.#watchCount > 0) return
      this.#stopWatching?.()
      this.#stopWatching = null
    }
  }

  async load(refresh = false): Promise<void> {
    const hostId = this.hostId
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

  async create(draft: NewProjectDraft): Promise<string> {
    const repositories = [...draft.roots.flatMap((root) => repositoryOfRoot(root) ?? []), ...draft.clones]
    if (draft.share.kind === 'only-me') {
      const created = await codebasesStore.createProject({
        name: draft.name,
        badge: draft.badge,
        roots: draft.roots,
        project: { description: draft.description, repositories },
      })
      if (draft.clones.length > 0) await this.setUp({ codebaseId: created.id })
      return created.id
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
    if (draft.roots.length > 0) {
      await codebasesStore.createProject({ name: project.name, badge: undefined, roots: draft.roots, project: { projectId: project.id } })
    }
    if (draft.clones.length > 0) await this.setUp({ sharedProjectId: project.id })
    return project.id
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
      const answer = await api.sharedProjectUpdate(organizationId, item.sharedProject.id, item.sharedProject.revision, draftWith(item.sharedProject, change))
      this.#keep(answer.kind === 'saved' ? answer.project : answer.current)
      if (answer.kind === 'conflict') return { kind: 'conflict', text: SHARED_PROJECT_CONFLICT_TEXT }
      if (item.codebase && change.name !== undefined) await codebasesStore.saveProject(item.codebase.id, { name: change.name })
      return { kind: 'saved' }
    }
    if (!item.codebase && item.folder) {
      await this.#projectOfFolder(item, change)
      return { kind: 'saved' }
    }
    if (!item.codebase) throw new Error('Solus cannot read this project now.')
    await codebasesStore.saveProject(item.codebase.id, { name: change.name, badge: change.badge, project: localProjectWith(item.codebase.project, change) })
    return { kind: 'saved' }
  }

  async share(item: ProjectItem, choice: ShareChoice, repositoryKeyOfRoot: (root: CodebaseRoot) => string | null): Promise<string> {
    const codebase = item.codebase ?? (item.folder && !item.isShared ? await this.#projectOfFolder(item) : null)
    if (!codebase || item.isShared) throw new Error('Only a project of only you can be shared.')
    let repositories = [...item.repositories]
    const roots = codebase.roots.map((root) => {
      const repositoryKey = root.repositoryKey ?? repositoryKeyOfRoot(root)
      if (!repositoryKey) return root
      repositories = withRepository(repositories, { repositoryKey, name: root.name, defaultBranch: null })
      return { ...root, repositoryKey }
    })
    const shared: SharedProjectDraft = { name: item.name, description: item.description, ...visibilityOf(choice), repositories, setup: item.setup }
    if (item.badge) shared.badge = item.badge
    const { api, organizationId } = this.#organizationApi()
    const project = await api.sharedProjectCreate(organizationId, shared)
    this.#keep(project)
    await codebasesStore.saveProject(codebase.id, { roots, project: { projectId: project.id } })
    return project.id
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
    if (item.folder) await projectsStore.removeProject(item.folder.key)
    if (item.sharedProject) {
      const { api, organizationId } = this.#organizationApi()
      await api.sharedProjectDelete(organizationId, item.sharedProject.id)
      if (this.directory) this.directory = { ...this.directory, projects: this.directory.projects.filter((project) => project.id !== item.id) }
    }
    if (item.codebase) await codebasesStore.delete(item.codebase.id)
  }

  async addFolder(item: ProjectItem, serverId: string, scan: CodebaseFolderScan): Promise<ProjectSaveResult> {
    const hostId = codebasesStore.hosts.find((host) => host.serverId === serverId)?.hostId
    if (!hostId) throw new Error('This host is not ready. Wait until it is connected, then try again.')
    const root = scannedRoot(hostId, scan)
    const repository = repositoryOfRoot(root)
    if (!item.codebase && item.folder) {
      await this.#projectOfFolder(item, {}, [root])
      return { kind: 'saved' }
    }
    if (repository && item.canEdit && !item.repositories.some((held) => held.repositoryKey.toLowerCase() === repository.repositoryKey.toLowerCase())) {
      const answer = await this.save(item, { repositories: withRepository(item.repositories, repository) })
      if (answer.kind === 'conflict') return answer
    }
    if (item.codebase) {
      await codebasesStore.saveProject(item.codebase.id, { roots: [...item.codebase.roots, root] })
    } else {
      await codebasesStore.createProject({ name: item.name, badge: undefined, roots: [root], project: { projectId: item.id } })
    }
    return { kind: 'saved' }
  }

  async addRepository(item: ProjectItem, repository: ProjectRepository): Promise<ProjectSaveResult> {
    return this.save(item, { repositories: withRepository(item.repositories, repository) })
  }

  async removeFolder(item: ProjectItem, folder: { repositoryKey: string | null; root: CodebaseRoot | null }): Promise<ProjectSaveResult> {
    if (folder.repositoryKey && item.repositories.some((held) => held.repositoryKey.toLowerCase() === folder.repositoryKey?.toLowerCase())) {
      const answer = await this.save(item, { repositories: withoutRepository(item.repositories, folder.repositoryKey) })
      if (answer.kind === 'conflict') return answer
    }
    const codebase = item.codebase ? codebasesStore.codebaseOf(item.codebase.id) : undefined
    const root = folder.root
    if (!codebase || !root) return { kind: 'saved' }
    const roots = codebase.roots.filter((held) => held.hostId !== root.hostId || held.path !== root.path)
    if (roots.length === 0 && item.sharedProject) await codebasesStore.delete(codebase.id)
    else await codebasesStore.saveProject(codebase.id, { roots })
    return { kind: 'saved' }
  }

  async setUp(request: { codebaseId: string } | { sharedProjectId: string }): Promise<ProjectSetUpResult> {
    const result = await this.#api().projectSetUp(request)
    if (this.hostId) void codebasesStore.load(this.hostId)
    return result
  }

  setPinned(settings: ProjectPinSettings, item: ProjectItem, isPinned: boolean): BoardsQuestion {
    const change = pinChange($state.snapshot(settings.pinnedProjectIds), item.id, isPinned, item.setup.taskSources, settings.issueSources)
    settings.setPersonal('pinnedProjectIds', change.pinnedProjectIds)
    return change.boardsQuestion
  }

  async removeFromPicker(settings: ProjectPinSettings, item: ProjectItem): Promise<BoardsQuestion> {
    const boardsQuestion = settings.pinnedProjectIds.includes(item.id) ? this.setPinned(settings, item, false) : null
    if (item.folder) await projectsStore.removeProject(item.folder.key)
    else if (item.codebase) await codebasesStore.delete(item.codebase.id)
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
              message: `Remove the task boards of ${item.name} too?`,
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

  async #projectOfFolder(item: ProjectItem, change: ProjectChange = {}, addedRoots: readonly CodebaseRoot[] = []) {
    const roots = [...item.roots, ...addedRoots]
    const repositories = roots.reduce<ProjectRepository[]>((held, root) => {
      const repository = repositoryOfRoot(root)
      return repository ? withRepository(held, repository) : held
    }, [])
    const codebase = await codebasesStore.createProject({
      name: change.name?.trim() || item.name,
      badge: change.badge ?? undefined,
      roots,
      project: localProjectWith({ repositories }, change),
    })
    this.#movedIds.set(item.id, codebase.id)
    return codebase
  }

  #api() {
    const hostId = this.hostId
    if (!hostId) throw new Error('No host is ready. Connect a host, then try again.')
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

export const projectListStore = new ProjectListStore()
