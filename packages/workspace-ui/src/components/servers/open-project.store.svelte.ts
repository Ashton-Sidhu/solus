import { serverConnections } from '@solus/client-core/server-connections'
import type { SolusAPI } from '@solus/contracts/host-api'
import type {
  CloneProtocol,
  DirectoryEntry,
  DirectoryListResult,
  HostCapabilities,
  HostReadiness,
  FolderEntry,
  SetupGithubRepo,
  SetupSshAccessResult,
} from '@solus/contracts/types'
import { joinHostPath } from '@solus/contracts/host-path'
import { foldersStore, type FoldersStore } from '../../contexts/projects/folders.store.svelte'
import { hosts } from '../../contexts/hosts/hosts.svelte'
import { repositoryFromUrl } from '../../contexts/projects/project-drafts'
import { browseDirectoryPath, browseLeafSegment, browsePathPlatform, isRootedPath } from '../pickers/lib/browse-path'
import type { GitSection } from '../pickers/lib/picker-places'
import type { CreatedProject } from '../../contexts/projects/projects.store.svelte'
import { NewProjectState } from '../projects/lib/new-project.svelte'
import { hostSetupStore, type HostSetupSession } from './host-setup.store.svelte'
import { classifyCloneInput, cloneProtocolFor, cloneUrlForProtocol } from './lib/clone-url'
import { classifyCloneFailure, pushCapabilityNote, type CloneFailure } from './lib/clone-outcome'
import type {
  BrowsePurpose,
  ChosenFolder,
  FolderOutcome,
  FolderRequest,
  HostOption,
  OpenProjectStep,
  ProjectSource,
} from './lib/open-project-flow'
import {
  foldersAtPath,
  homeRows,
  hostFolders,
  repositoriesOfGithub,
  repositoryOfIntent,
  pathRows,
  searchRepositories,
  type HostFolders,
  type HomeRow,
  type RepositoryOption,
} from './lib/open-project-home'
import { messageFor } from './lib/setup-rpc'

const PATH_READ_DELAY_MS = 120

export type CloneStatus = 'idle' | 'running' | 'done' | 'failed'

export interface OpenProjectOptions {
  host?: HostOption
  source?: ProjectSource
  folder?: FolderRequest
  initialPath?: string
  onChosen: (folder: ChosenFolder) => void
  onProjectCreated: (created: CreatedProject) => void
  onDismissed: () => void
  onBackgroundFailure: (failure: CloneFailure) => void
}

interface PathListing {
  directory: string
  result: DirectoryListResult
}

type ResolveApi = (serverId: string) => SolusAPI
type SessionFor = (serverId: string) => HostSetupSession
type HostFolderSource = Pick<FoldersStore, 'recentProjectsFor' | 'recentProjectsLoadingFor' | 'loadRecentProjects' | 'projectsFor'>

export class OpenProjectStore {
  isOpen = $state(false)
  step = $state<OpenProjectStep>('home')
  browsePurpose = $state<BrowsePurpose>('folder')
  gitSection = $state<GitSection | null>(null)

  serverId = $state<string | null>(null)
  hostLabel = $state('')
  hostIsLocal = $state(true)
  request = $state.raw<FolderRequest | null>(null)

  homeQuery = $state('')
  repoQuery = $state('')
  urlQuery = $state('')
  highlightedIndex = $state(0)

  chosenProtocol = $state<CloneProtocol | null>(null)
  cloneParent = $state<string | null>(null)

  repos = $state.raw<SetupGithubRepo[]>([])
  reposLoading = $state(false)
  reposConnected = $state<boolean | null>(null)
  reposError = $state<string | null>(null)

  cloneStatus = $state<CloneStatus>('idle')
  cloneError = $state<string | null>(null)
  partialPath = $state<string | null>(null)
  adoptingProject = $state(false)

  newProject = $state.raw<NewProjectState | null>(null)

  sshAccess = $state<SetupSshAccessResult | null>(null)

  private readonly resolveApi: ResolveApi
  private readonly sessionFor: SessionFor
  private readonly projects: HostFolderSource
  private retainedSetup = $state.raw<HostSetupSession | null>(null)
  private projectsFolder = $state.raw<DirectoryEntry[]>([])
  private pathListing = $state.raw<PathListing | null>(null)
  private initialPath: string | undefined = undefined
  private startedInPicker = $state(false)
  private startedInNewProject = false
  private folderListRequested = false
  private pathTimer: ReturnType<typeof setTimeout> | null = null
  private pathReads = 0
  private hostEpoch = 0
  private options: OpenProjectOptions | null = null

  constructor(
    resolveApi: ResolveApi = (serverId) => serverConnections.apiFor(serverId),
    sessionFor: SessionFor = (serverId) => hostSetupStore.sessionFor(serverId),
    projects: HostFolderSource = foldersStore,
  ) {
    this.resolveApi = resolveApi
    this.sessionFor = sessionFor
    this.projects = projects
  }

  private get homeStep(): OpenProjectStep {
    return this.options?.source === 'palette' ? 'projects' : 'home'
  }

  get isBrowsing(): boolean {
    return this.isOpen && this.step === 'browse' && this.serverId !== null
  }

  get setup(): HostSetupSession | null {
    return this.retainedSetup
  }

  get readiness(): HostReadiness | null {
    return this.setup?.readiness ?? null
  }

  get logLines(): string[] {
    return this.setup?.logLines ?? []
  }

  get capabilities(): HostCapabilities | undefined {
    return hosts.get(this.serverId)?.capabilityRecord
  }

  get platform(): string | null {
    return this.readiness?.platform ?? this.capabilities?.platform ?? null
  }

  get projectsRoot(): string {
    return this.readiness?.projectsRoot ?? this.capabilities?.projectsBaseDirectory ?? '~'
  }

  get hostName(): string {
    return this.hostLabel || 'this machine'
  }

  get canChangeHost(): boolean {
    return !this.request?.onlyServerId
  }

  get purposeLabel(): string {
    return this.request ? `Add to ${this.request.target}` : 'Open project'
  }

  get actionLabel(): string {
    return this.request || this.newProject ? 'Add' : 'Open'
  }

  get projectParent(): string | null {
    return this.newProject?.parent ?? this.readiness?.projectsRoot ?? this.capabilities?.projectsBaseDirectory ?? null
  }

  get projectDestination(): string | null {
    const parent = this.projectParent
    if (!parent) return null
    return this.newProject?.folderName ? joinHostPath(parent, this.newProject.folderName, this.platform) : parent
  }

  get browseTitle(): string {
    if (this.browsePurpose === 'project-parent') return 'Choose where to create the project'
    if (this.browsePurpose === 'clone-parent') return 'Choose where to clone'
    if (this.gitSection) return this.newProject || this.request ? 'Add repository' : 'Clone repository'
    if (this.newProject) return 'Add a folder to the new project'
    return this.request ? `Add a folder to ${this.request.target}` : 'Open project'
  }

  get browseAction(): string {
    if (this.browsePurpose === 'project-parent') return 'Choose location'
    if (this.browsePurpose === 'clone-parent') return 'Clone into'
    return this.actionLabel
  }

  get browseInitialPath(): string | undefined {
    if (this.browsePurpose === 'project-parent') return this.newProject?.parent ?? this.projectsRoot
    if (this.browsePurpose === 'clone-parent') return this.cloneParent ?? this.projectsRoot
    return this.initialPath
  }

  get canStepBack(): boolean {
    return this.browsePurpose !== 'folder' || !this.startedInPicker
  }

  private readonly hostProjects: FolderEntry[] = $derived.by(() => (this.serverId ? this.projects.projectsFor(this.serverId) : []))
  private readonly folders: HostFolders = $derived.by(() =>
    hostFolders(this.serverId ? this.projects.recentProjectsFor(this.serverId) : [], this.projectsFolder, this.hostProjects),
  )
  private readonly repositories: RepositoryOption[] = $derived(repositoriesOfGithub(this.repos, this.hostProjects))

  private readonly typedPath = $derived.by(() => {
    const platform = browsePathPlatform(this.platform)
    const query = this.homeQuery.trim()
    if (!isRootedPath(query, platform)) return null
    const typed = query === '~' ? '~/' : query
    return { directory: browseDirectoryPath(typed, platform), leaf: browseLeafSegment(typed, platform) }
  })

  readonly rows: HomeRow[] = $derived.by(() => {
    const typedPath = this.typedPath
    const listing = this.pathListing
    if (typedPath) {
      return pathRows(listing?.directory === typedPath.directory ? foldersAtPath(listing.result, typedPath.leaf) : [])
    }
    return homeRows({
      query: this.homeQuery,
      pasted: repositoryOfIntent(classifyCloneInput(this.homeQuery), this.hostProjects),
      folders: this.folders,
      repositories: searchRepositories(this.repositories, this.homeQuery),
      offersGithubConnect: this.needsGithubOnHost && this.capabilities?.gitAuth?.github === true,
      offersNewFolder: !!this.newProject?.fromFolders && this.newProject.folders.length > 0,
    })
  })

  readonly listedRepositories: RepositoryOption[] = $derived(searchRepositories(this.repositories, this.repoQuery))

  get isReadingPath(): boolean {
    return this.typedPath !== null && this.pathListing?.directory !== this.typedPath.directory
  }

  get foldersLoading(): boolean {
    return this.serverId !== null && this.projects.recentProjectsLoadingFor(this.serverId)
  }

  get selectedIndex(): number {
    const count = this.gitSection === 'github' ? this.listedRepositories.length : this.rows.length
    return Math.min(this.highlightedIndex, Math.max(count - 1, 0))
  }

  get selectedRow(): HomeRow | null {
    return this.gitSection ? null : (this.rows[this.selectedIndex] ?? null)
  }

  get selectedRepository(): RepositoryOption | null {
    if (this.gitSection === 'github') return this.listedRepositories[this.selectedIndex] ?? null
    if (this.gitSection === 'url') return repositoryOfIntent(classifyCloneInput(this.urlQuery), this.hostProjects)
    const row = this.selectedRow
    return row?.kind === 'repository' ? row.repository : null
  }

  get clonesSelection(): boolean {
    return this.selectedRepository !== null && this.selectedRepository.folderPath === null && !this.request?.onRepository && !this.newProject
  }

  get submitLabel(): string {
    const repository = this.selectedRepository
    if (repository) {
      if (this.clonesSelection) return this.request ? 'Clone and add' : 'Clone and open'
      return `${this.actionLabel} “${repository.name}”`
    }
    const row = this.selectedRow
    if (row?.kind === 'folder') return `${this.actionLabel} “${row.folder.name}”`
    return row?.kind === 'connect-github' ? 'Connect GitHub' : this.actionLabel
  }

  get canSubmit(): boolean {
    if (this.cloneStatus === 'running' || this.adoptingProject) return false
    if (!this.serverId && !this.request?.onRepository) return false
    return this.selectedRepository !== null || this.selectedRow !== null
  }

  get protocol(): CloneProtocol {
    const repository = this.selectedRepository
    return cloneProtocolFor(repository ? classifyCloneInput(repository.cloneUrl) : { kind: 'empty' }, this.chosenProtocol)
  }

  get cloneUrl(): string | null {
    const repository = this.selectedRepository
    return repository ? cloneUrlForProtocol(repository.cloneUrl, this.protocol) : null
  }

  get destinationPreview(): string | null {
    const repository = this.selectedRepository
    return repository ? joinHostPath(this.cloneParent ?? this.projectsRoot, repository.name, this.platform) : null
  }

  inProjectsRoot(name: string): string {
    return joinHostPath(this.projectsRoot, name, this.platform)
  }

  get sshKeyMissing(): boolean {
    return this.protocol === 'ssh' && this.readiness !== null && (this.readiness.ssh?.publicKeys.length ?? 0) === 0
  }

  get needsGithubOnHost(): boolean {
    return this.reposConnected === false
  }

  get cloneFailure(): CloneFailure | null {
    return this.cloneError ? classifyCloneFailure(this.cloneError, this.hostLabel) : null
  }

  open(machines: HostOption[], options: OpenProjectOptions): void {
    this.reset()
    this.options = options
    this.request = options.folder ?? null
    this.initialPath = options.initialPath
    this.isOpen = true

    this.step = this.homeStep
    if (options.source === 'local') {
      this.startedInPicker = true
      this.browseFolders()
    } else if (options.source === 'new') {
      this.startedInNewProject = true
      this.startNewProject()
    }
    const host = options.host ?? machines[0]
    if (host && this.step === 'projects') this.bindHost(host)
    else if (host) this.selectHost(host)
  }

  chooseKnownFolder(host: HostOption, path: string): void {
    this.bindHost(host)
    this.deliver(path, 'opened')
  }

  openPaletteAction(host: HostOption, action: 'browse' | 'clone' | 'new', query: string): void {
    if (this.serverId !== host.id) this.initialPath = undefined
    this.selectHost(host)
    if (action === 'new') {
      this.startNewProject()
      return
    }
    this.browseFolders()
    if (action === 'clone') {
      const intent = classifyCloneInput(query)
      this.showGitUrl(intent.kind === 'clone-url' || intent.kind === 'owner-repo' ? intent.cloneUrl : '')
    } else if (isRootedPath(query, browsePathPlatform(this.platform))) {
      this.initialPath = query.trim()
    }
  }

  selectHost(host: HostOption): void {
    this.bindHost(host)
    void this.loadHost()
  }

  async githubClonePreview(repository: string) {
    if (!hosts.get(this.serverId)?.me.may('host.use')) return null
    return await this.api()?.setupGithubClonePreview(repository) ?? null
  }

  setHomeQuery(query: string): void {
    this.homeQuery = query
    this.select(0)
    this.schedulePathRead()
  }

  setRepoQuery(query: string): void {
    this.repoQuery = query
    this.select(0)
  }

  setUrlQuery(query: string): void {
    this.urlQuery = query
    this.clearFailure()
  }

  select(index: number): void {
    this.highlightedIndex = Math.max(index, 0)
    this.clearFailure()
  }

  moveSelection(offset: number): void {
    const count = this.gitSection === 'github' ? this.listedRepositories.length : this.rows.length
    if (count > 0) this.select(Math.min(Math.max(this.selectedIndex + offset, 0), count - 1))
  }

  browseFolders(): void {
    this.browsePurpose = this.newProject && !this.newProject.fromFolders ? 'project-parent' : 'folder'
    this.gitSection = null
    this.step = 'browse'
  }

  browseCloneParent(): void {
    this.browsePurpose = 'clone-parent'
    this.step = 'browse'
  }

  showGitSection(section: GitSection | null): void {
    if (section === this.gitSection) return
    this.gitSection = section
    this.select(0)
    if (section === 'github' && this.repos.length === 0) void this.loadRepos()
  }

  showGitUrl(url: string): void {
    this.showGitSection('url')
    this.setUrlQuery(url)
  }

  startNewProject(): void {
    this.newProject = new NewProjectState()
    this.setHomeQuery('')
    this.step = 'new'
  }

  changeProjectSource(): void {
    const project = this.newProject
    if (!project || project.isCreating) return
    project.problem = null
    project.fromFolders = !project.fromFolders
    this.setHomeQuery('')
    if (project.fromFolders && !this.folderListRequested) void this.loadHost()
  }

  back(): void {
    if (this.step === 'new') {
      if (this.startedInNewProject) {
        this.dismiss()
        return
      }
      this.newProject = null
      this.setHomeQuery('')
    }
    if (this.step !== 'browse') {
      this.step = this.homeStep
      return
    }
    const purpose = this.browsePurpose
    this.browsePurpose = 'folder'
    if (purpose === 'clone-parent') {
      if (!this.gitSection) this.step = this.homeStep
      return
    }
    if (this.startedInPicker) {
      this.dismiss()
      return
    }
    this.returnToList()
  }

  private returnToList(): void {
    this.gitSection = null
    this.select(0)
    this.step = this.newProject ? 'new' : this.homeStep
  }

  close(): void {
    this.isOpen = false
    this.cancelPathRead()
    this.retainedSetup?.release()
    this.retainedSetup = null
  }

  dismiss(): void {
    const options = this.options
    this.close()
    if (options?.folder?.onDismissed) options.folder.onDismissed()
    else options?.onDismissed()
  }

  chooseBrowsedFolder(path: string): void {
    if (this.browsePurpose === 'folder') {
      this.deliver(path, 'opened')
      return
    }
    if (this.browsePurpose === 'project-parent' && this.newProject) {
      this.newProject.parent = path
      this.newProject.problem = null
      this.back()
      return
    }
    this.cloneParent = path
    this.clearFailure()
    this.back()
  }

  async submit(): Promise<void> {
    if (!this.canSubmit) return
    const row = this.selectedRow
    if (this.newProject && row?.kind !== 'connect-github') {
      this.toggleInNewProject(this.newProject)
      return
    }
    if (row?.kind === 'folder') {
      this.deliver(row.folder.path, 'opened')
      return
    }
    if (row?.kind === 'connect-github') {
      this.browseFolders()
      this.showGitSection('github')
      return
    }
    const repository = this.selectedRepository
    if (!repository) return
    if (repository.folderPath) {
      this.deliver(repository.folderPath, 'opened')
      return
    }
    const onRepository = this.request?.onRepository
    if (!onRepository) {
      await this.clone()
      return
    }
    const projectRepository = repositoryFromUrl(repository.cloneUrl)
    if (!projectRepository) return
    this.close()
    onRepository(projectRepository)
  }

  private toggleInNewProject(project: NewProjectState): void {
    const serverId = this.serverId
    const row = this.selectedRow
    const repository = this.selectedRepository
    if (!serverId) return
    if (repository && !repository.folderPath) {
      const projectRepository = repositoryFromUrl(repository.cloneUrl)
      if (projectRepository) project.toggleClone(projectRepository)
    } else if (row?.kind === 'new-folder') {
      project.makeFolder(row.name, { serverId, path: this.inProjectsRoot(row.name) })
    } else {
      const path = repository?.folderPath ?? (row?.kind === 'folder' ? row.folder.path : null)
      if (path) project.toggleFolder({ serverId, path })
    }
    if (this.step === 'browse') this.returnToList()
    if (this.homeQuery) this.setHomeQuery('')
  }

  async createNewProject(): Promise<void> {
    const options = this.options
    const project = this.newProject
    if (!options || !project || !this.serverId) return
    const created = await project.create(this.serverId)
    if (!this.isOpen || this.newProject !== project) return
    if (!created) {
      if (project.fromFolders && !this.folderListRequested) void this.loadHost()
      return
    }
    this.close()
    options.onProjectCreated(created)
  }

  async clone(options: { clean?: boolean } = {}): Promise<void> {
    const api = this.api()
    const cloneUrl = this.cloneUrl
    const repository = this.selectedRepository
    const delivery = this.options
    if (!api || !cloneUrl || !repository || !delivery || this.cloneStatus === 'running') return
    const issuedAt = this.hostEpoch
    const host = this.hostFacts()
    const preview = this.destinationPreview

    this.cloneStatus = 'running'
    this.step = 'cloning'
    this.cloneError = null
    if (this.setup) this.setup.logLines.length = 0
    try {
      const result = await api.setupCloneProject({
        cloneUrl,
        name: repository.name,
        destination: this.cloneParent ? (preview ?? undefined) : undefined,
        protocol: !this.chosenProtocol && cloneUrl.startsWith('https://github.com/') ? undefined : this.protocol,
        clean: options.clean,
      })
      if (this.hostEpoch === issuedAt) {
        this.cloneStatus = 'done'
        this.partialPath = null
        this.close()
      } else if (!delivery.folder) {
        return
      }
      delivery.onChosen({ ...host, path: result.path, outcome: 'cloned', pushNote: pushCapabilityNote(result.auth, host.hostLabel) })
    } catch (error) {
      const message = messageFor(error)
      if (this.hostEpoch !== issuedAt || !this.isOpen) {
        if (this.hostEpoch === issuedAt) this.cloneStatus = 'failed'
        delivery.onBackgroundFailure(classifyCloneFailure(message, host.hostLabel))
        return
      }
      this.cloneStatus = 'failed'
      this.cloneError = message
      this.partialPath = preview
      this.step = this.gitSection ? 'browse' : 'home'
    }
  }

  async adoptOccupiedDestination(): Promise<void> {
    const api = this.api()
    const path = this.partialPath
    if (!api || !path || this.adoptingProject) return
    const issuedAt = this.hostEpoch
    this.adoptingProject = true
    this.cloneError = null
    try {
      const result = await api.setupAdoptProject({ path, cloneUrl: this.cloneUrl ?? undefined })
      if (this.hostEpoch !== issuedAt || !this.isOpen) return
      this.deliver(result.path, 'opened')
    } catch (error) {
      if (this.hostEpoch !== issuedAt) return
      this.cloneError = messageFor(error)
    } finally {
      if (this.hostEpoch === issuedAt) this.adoptingProject = false
    }
  }

  async connectGithub(): Promise<void> {
    const setup = this.setup
    if (!setup) return
    await setup.runStep('github')
    if (this.setup !== setup) return
    this.clearFailure()
    await this.loadRepos()
  }

  async loadRepos(): Promise<void> {
    const api = this.api()
    if (!api || this.reposLoading) return
    const issuedAt = this.hostEpoch
    this.reposLoading = true
    this.reposError = null
    try {
      const result = await api.setupListGithubRepos()
      if (this.hostEpoch !== issuedAt) return
      this.reposConnected = result.connected
      this.repos = result.connected ? result.repos : []
    } catch (error) {
      if (this.hostEpoch !== issuedAt) return
      this.reposError = messageFor(error)
      this.repos = []
    } finally {
      if (this.hostEpoch === issuedAt) this.reposLoading = false
    }
  }

  chooseProtocol(protocol: CloneProtocol): void {
    this.chosenProtocol = protocol
    this.clearFailure()
    if (protocol === 'ssh') void this.checkSshAccess()
  }

  private async checkSshAccess(): Promise<void> {
    const api = this.api()
    const cloneUrl = this.cloneUrl
    if (!api || !cloneUrl?.includes('github.com')) return
    const issuedAt = this.hostEpoch
    try {
      const sshAccess = await api.setupCheckSshAccess({})
      if (this.hostEpoch === issuedAt) this.sshAccess = sshAccess
    } catch (error) {
      if (this.hostEpoch === issuedAt) this.sshAccess = { host: 'github.com', ok: false, message: messageFor(error) }
    }
  }

  private deliver(path: string, outcome: FolderOutcome): void {
    const options = this.options
    if (!options || !this.serverId) return
    if (this.newProject) {
      this.newProject.addFolder({ serverId: this.serverId, path })
      this.returnToList()
      return
    }
    const host = this.hostFacts()
    this.close()
    options.onChosen({ ...host, path, outcome, pushNote: null })
  }

  private hostFacts(): Pick<ChosenFolder, 'serverId' | 'hostLabel' | 'hostIsLocal'> {
    return { serverId: this.serverId ?? '', hostLabel: this.hostLabel, hostIsLocal: this.hostIsLocal }
  }

  private async loadHost(): Promise<void> {
    const api = this.api()
    const setup = this.setup
    const serverId = this.serverId
    if (!api || !setup || !serverId) return
    const issuedAt = this.hostEpoch
    const needsFolders = !this.newProject || this.newProject.fromFolders
    if (needsFolders) {
      this.folderListRequested = true
      void this.projects.loadRecentProjects(serverId)
      void this.loadRepos()
    }
    await Promise.all([setup.refreshReadiness(), hosts.get(serverId)?.refresh('capabilities')])
    if (!needsFolders) return
    if (this.hostEpoch !== issuedAt || !this.isOpen) return
    if (this.typedPath) this.schedulePathRead()
    const listing = await api.listDirectory(this.projectsRoot, false, true).catch(() => null)
    if (this.hostEpoch === issuedAt && listing && !listing.error) this.projectsFolder = listing.entries
  }

  private schedulePathRead(): void {
    this.cancelPathRead()
    if (!this.isReadingPath) return
    this.pathTimer = setTimeout(() => void this.readTypedPath(), PATH_READ_DELAY_MS)
  }

  private cancelPathRead(): void {
    if (this.pathTimer) clearTimeout(this.pathTimer)
    this.pathTimer = null
    this.pathReads++
  }

  private async readTypedPath(): Promise<void> {
    const api = this.api()
    const directory = this.typedPath?.directory
    if (!api || !directory) return
    const read = ++this.pathReads
    const result = await api
      .listDirectory(directory, true, true)
      .catch((error): DirectoryListResult => ({ entries: [], parentPath: null, currentPath: directory, error: messageFor(error) }))
    if (read === this.pathReads) this.pathListing = { directory, result }
  }

  private clearFailure(): void {
    if (this.cloneStatus === 'running') return
    this.cloneError = null
    this.partialPath = null
    this.cloneStatus = 'idle'
  }

  private bindHost(host: HostOption): void {
    if (this.serverId !== host.id) this.resetHostData()
    this.serverId = host.id
    this.hostLabel = host.label
    this.hostIsLocal = host.local
    if (!this.retainedSetup) {
      this.retainedSetup = this.sessionFor(host.id)
      this.retainedSetup.retain()
    }
  }

  private api(): SolusAPI | null {
    return this.serverId ? this.resolveApi(this.serverId) : null
  }

  private resetHostData(): void {
    this.hostEpoch++
    this.cancelPathRead()
    this.retainedSetup?.release()
    this.retainedSetup = null
    this.folderListRequested = false
    this.projectsFolder = []
    this.pathListing = null
    this.repos = []
    this.reposLoading = false
    this.reposConnected = null
    this.reposError = null
    this.sshAccess = null
    this.highlightedIndex = 0
    if (this.newProject) {
      this.newProject.parent = null
      this.newProject.problem = null
    }
    this.cloneParent = null
    this.cloneStatus = 'idle'
    this.cloneError = null
    this.partialPath = null
    this.adoptingProject = false
  }

  private reset(): void {
    this.resetHostData()
    this.serverId = null
    this.hostLabel = ''
    this.step = 'home'
    this.browsePurpose = 'folder'
    this.gitSection = null
    this.startedInPicker = false
    this.startedInNewProject = false
    this.newProject = null
    this.chosenProtocol = null
    this.homeQuery = ''
    this.repoQuery = ''
    this.urlQuery = ''
  }
}

export const openProjectStore = new OpenProjectStore()
