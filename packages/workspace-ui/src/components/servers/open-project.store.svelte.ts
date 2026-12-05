import { serverConnections } from '@solus/client-core/server-connections'
import type { SolusAPI } from '@solus/contracts/host-api'
import type {
  CloneAuth,
  CloneProtocol,
  HostReadiness,
  RecentProject,
  HostCapabilities,
  SetupGithubRepo,
  SetupSshAccessResult,
} from '@solus/contracts/types'
import { projectsStore } from '../../contexts/projects/projects.store.svelte'
import { hosts } from '../../contexts/hosts/hosts.svelte'
import type { ProjectsStore } from '../../contexts/projects/projects.store.svelte'
import { hostSetupStore, type HostSetupSession } from './host-setup.store.svelte'
import {
  classifyCloneInput,
  cloneProtocolFor,
  cloneUrlForIntent,
  cloneUrlForProtocol,
  matchesRepoQuery,
  type CloneIntent,
} from './lib/clone-url'
import { classifyCloneFailure, pushCapabilityNote, type CloneFailure } from './lib/clone-outcome'
import { joinHostPath } from '@solus/contracts/host-path'
import {
  newProjectPath,
  type HostOption,
  type OpenProjectStep,
  type ProjectSource,
} from './lib/open-project-flow'
import { messageFor } from './lib/setup-rpc'


const HOME_RECENTS_LIMIT = 3

export type CloneStatus = 'idle' | 'running' | 'done' | 'failed'

export interface OpenProjectOptions {
  tabId?: string
  onProjectOpened?: (project: { serverId: string; projectRoot: string }) => void
  host?: HostOption
  seed?: string
  source?: ProjectSource
}

type ProjectOpenedCallback = NonNullable<OpenProjectOptions['onProjectOpened']>

type ResolveApi = (serverId: string) => SolusAPI
type SessionFor = (serverId: string) => HostSetupSession

export class OpenProjectStore {
  isOpen = $state(false)
  step = $state<OpenProjectStep>('home')
  source = $state<ProjectSource | null>(null)

  serverId = $state<string | null>(null)
  hostLabel = $state('')
  hostIsLocal = $state(true)
  tabId = $state<string | null>(null)
  onProjectOpened: ProjectOpenedCallback | null = null


  query = $state('')
  chosenProtocol = $state<CloneProtocol | null>(null)

  homeQuery = $state('')
  get recents(): RecentProject[] {
    return this.serverId ? this.projects.recentProjectsFor(this.serverId) : []
  }

  get recentsLoading(): boolean {
    return this.serverId ? this.projects.recentProjectsLoadingFor(this.serverId) : false
  }

  repos = $state<SetupGithubRepo[]>([])
  reposLoading = $state(false)
  reposConnected = $state<boolean | null>(null)
  reposError = $state<string | null>(null)
  selectedRepoFullName = $state<string | null>(null)

  cloneStatus = $state<CloneStatus>('idle')
  cloneError = $state<string | null>(null)
  clonedPath = $state<string | null>(null)
  partialPath = $state<string | null>(null)
  cloneAuth = $state<CloneAuth | null>(null)
  adoptingProject = $state(false)

  newProjectName = $state('')
  newProjectParent = $state<string | null>(null)
  creatingProject = $state(false)
  createError = $state<string | null>(null)

  sshAccess = $state<SetupSshAccessResult | null>(null)

  private readonly resolveApi: ResolveApi
  private readonly sessionFor: SessionFor
  private readonly projects: Pick<ProjectsStore, 'recentProjectsFor' | 'recentProjectsLoadingFor' | 'loadRecentProjects'>
  private retainedSetup = $state.raw<HostSetupSession | null>(null)
  private lastCloneDestination: string | undefined = undefined
  private hostEpoch = 0

  constructor(
    resolveApi: ResolveApi = (serverId) => serverConnections.apiFor(serverId),
    sessionFor: SessionFor = (serverId) => hostSetupStore.sessionFor(serverId),
    projects: Pick<ProjectsStore, 'recentProjectsFor' | 'recentProjectsLoadingFor' | 'loadRecentProjects'> = projectsStore,
  ) {
    this.resolveApi = resolveApi
    this.sessionFor = sessionFor
    this.projects = projects
  }


  get setup(): HostSetupSession | null {
    return this.retainedSetup
  }

  get readiness(): HostReadiness | null {
    return this.setup?.readiness ?? null
  }

  get readinessLoading(): boolean {
    return this.setup?.readinessLoading ?? false
  }

  get readinessError(): string | null {
    return this.setup?.readinessError ?? null
  }

  get logLines(): string[] {
    return this.setup?.logLines ?? []
  }

  private get capabilities(): HostCapabilities | undefined {
    return hosts.get(this.serverId)?.capabilityRecord
  }

  get platform(): string | null {
    return this.readiness?.platform ?? this.capabilities?.platform ?? null
  }

  get projectsRoot(): string {
    return this.readiness?.projectsRoot ?? this.capabilities?.projectsBaseDirectory ?? '~'
  }

  get selectedRepo(): SetupGithubRepo | null {
    const visible = this.filteredRepos
    return visible.find((repo) => repo.fullName === this.selectedRepoFullName) ?? visible[0] ?? null
  }

  get protocol(): CloneProtocol {
    const intent: CloneIntent = this.source === 'clone' ? classifyCloneInput(this.query) : { kind: 'empty' }
    return cloneProtocolFor(intent, this.chosenProtocol)
  }

  get cloneUrl(): string | null {
    if (this.source === 'github') {
      const repo = this.selectedRepo
      return repo ? cloneUrlForProtocol(repo.cloneUrl, this.protocol) : null
    }
    if (this.source !== 'clone') return null
    return cloneUrlForIntent(classifyCloneInput(this.query), this.protocol)
  }

  get projectName(): string | null {
    if (this.source === 'github') return this.selectedRepo?.name ?? null
    const intent = classifyCloneInput(this.query)
    return intent.kind === 'owner-repo' || intent.kind === 'clone-url' ? intent.repoName : null
  }

  get destinationPreview(): string | null {
    const name = this.projectName
    return name ? joinHostPath(this.projectsRoot, name, this.platform) : null
  }

  get newProjectPath(): string | null {
    return newProjectPath(this.newProjectParent ?? this.projectsRoot, this.newProjectName, this.platform)
  }

  get stepField(): string {
    return this.source === 'new' ? this.newProjectName : this.query
  }

  get canCreate(): boolean {
    return !this.creatingProject && !!this.newProjectPath
  }

  get browseTitle(): string {
    if (this.source === 'local') return 'Open an existing folder'
    return this.source === 'new' ? 'Choose where to create it' : 'Choose where to clone'
  }

  get browseAction(): string {
    if (this.source === 'local') return 'Open'
    return this.source === 'new' ? 'Create here' : 'Clone here'
  }

  get filteredRepos(): SetupGithubRepo[] {
    return this.repos.filter((repo) => matchesRepoQuery(repo.fullName, this.query))
  }

  get filteredRecents(): RecentProject[] {
    const needle = this.homeQuery.trim().toLowerCase()
    const matches = needle
      ? this.recents.filter(
          (project) =>
            project.folderName.toLowerCase().includes(needle) || project.path.toLowerCase().includes(needle),
        )
      : this.recents
    return matches.slice(0, HOME_RECENTS_LIMIT)
  }

  get homeIntent(): CloneIntent {
    return classifyCloneInput(this.homeQuery)
  }

  get canSubmit(): boolean {
    if (this.cloneStatus === 'running') return false
    return !!this.cloneUrl
  }

  get sshKeyMissing(): boolean {
    return this.protocol === 'ssh' && (this.readiness?.ssh?.publicKeys.length ?? 0) === 0
  }

  get needsGithubOnHost(): boolean {
    return this.source === 'github' && this.reposConnected === false
  }

  get cloneFailure(): CloneFailure | null {
    return this.cloneError ? classifyCloneFailure(this.cloneError, this.hostLabel) : null
  }

  get pushCapabilityNote(): string | null {
    return this.cloneAuth ? pushCapabilityNote(this.cloneAuth, this.hostLabel) : null
  }


  open(hosts: HostOption[], options: OpenProjectOptions = {}): void {
    this.reset()
    this.isOpen = true
    this.tabId = options.tabId ?? null
    this.onProjectOpened = options.onProjectOpened ?? null
    this.step = 'home'
    this.source = null
    this.serverId = null
    this.hostLabel = ''

    const host = options.host ?? hosts[0]
    if (host) {
      this.bindHost(host)
      void this.refreshReadiness()
      void this.loadRecents()
    }

    if (options.source === 'local') this.browseFolder()
    else if (options.source === 'new') this.chooseNewProject()
    else if (options.source === 'github') this.chooseGithub()
    else if (options.source === 'clone') this.chooseCloneUrl(options.seed)
  }

  selectHost(host: HostOption): void {
    this.bindHost(host)
    void this.refreshReadiness()
    void this.loadRecents()
    if (this.source === 'github') void this.loadRepos()
  }

  browseFolder(): void {
    this.source = 'local'
    this.query = ''
    this.step = 'browse'
  }

  openRecent(): void {
    this.source = 'local'
  }

  chooseNewProject(): void {
    this.source = 'new'
    this.newProjectName = ''
    this.newProjectParent = null
    this.createError = null
    this.step = 'destination'
  }

  chooseGithub(): void {
    this.source = 'github'
    this.selectedRepoFullName = null
    this.query = ''
    this.step = 'destination'
    void this.loadRepos()
  }

  chooseCloneUrl(seed?: string): void {
    this.source = 'clone'
    this.selectedRepoFullName = null
    this.query = seed ?? ''
    this.step = 'destination'
  }

  beginBrowse(): void {
    this.step = 'browse'
  }

  selectRepo(fullName: string): void {
    this.selectedRepoFullName = fullName
  }

  back(): void {
    if (this.step === 'browse' && this.source !== 'local') {
      this.step = 'destination'
      return
    }
    if (this.step === 'destination' || this.step === 'cloning') {
      this.cloneError = null
      if (this.setup) this.setup.logLines.length = 0
      this.cloneStatus = 'idle'
    }
    this.step = 'home'
  }

  close(): void {
    this.isOpen = false
    this.retainedSetup?.release()
    this.retainedSetup = null
  }


  async refreshReadiness(): Promise<void> {
    const api = this.api()
    const setup = this.setup
    if (!api || !setup) return
    const issuedAt = this.hostEpoch
    await Promise.all([
      setup.refreshReadiness(),
      hosts.get(this.serverId)?.refresh('capabilities'),
    ])
    if (this.hostEpoch !== issuedAt) return
    if (this.reposConnected === null && setup.readiness?.github?.solusToken) {
      this.reposConnected = true
    }
  }

  async loadRecents(): Promise<void> {
    const serverId = this.serverId
    if (!serverId) return
    await this.projects.loadRecentProjects(serverId)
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
    } catch (err) {
      if (this.hostEpoch !== issuedAt) return
      this.reposError = messageFor(err)
      this.repos = []
    } finally {
      if (this.hostEpoch === issuedAt) this.reposLoading = false
    }
  }


  async createProject(): Promise<string | null> {
    const api = this.api()
    const name = this.newProjectName.trim()
    if (!api || !name || this.creatingProject) return null
    const issuedAt = this.hostEpoch
    this.creatingProject = true
    this.createError = null
    try {
      const result = await api.setupCreateProject({ name, parent: this.newProjectParent ?? undefined })
      if (this.hostEpoch !== issuedAt) return null
      return result.path
    } catch (err) {
      if (this.hostEpoch !== issuedAt) return null
      this.createError = messageFor(err)
      return null
    } finally {
      if (this.hostEpoch === issuedAt) this.creatingProject = false
    }
  }

  cloneInto(parentDirectory: string): Promise<string | null> {
    const name = this.projectName
    if (!name) return Promise.resolve(null)
    return this.clone({ destination: joinHostPath(parentDirectory, name, this.platform) })
  }

  async clone(options: { destination?: string; clean?: boolean } = {}): Promise<string | null> {
    const api = this.api()
    const cloneUrl = this.cloneUrl
    if (!api || !cloneUrl || this.cloneStatus === 'running') return null
    const issuedAt = this.hostEpoch

    const destination = options.destination ?? this.lastCloneDestination
    this.lastCloneDestination = destination
    this.cloneStatus = 'running'
    this.step = 'cloning'
    this.cloneError = null
    this.clonedPath = null
    this.cloneAuth = null
    if (this.setup) this.setup.logLines.length = 0
    try {
      const result = await api.setupCloneProject({
        cloneUrl,
        name: this.projectName ?? undefined,
        destination,
        protocol: !this.chosenProtocol && cloneUrl.startsWith('https://github.com/') ? undefined : this.protocol,
        clean: options.clean,
      })
      if (this.hostEpoch !== issuedAt) return null
      this.cloneStatus = 'done'
      this.clonedPath = result.path
      this.cloneAuth = result.auth
      this.partialPath = null
      return result.path
    } catch (err) {
      if (this.hostEpoch !== issuedAt) return null
      this.cloneStatus = 'failed'
      this.step = 'destination'
      this.cloneError = messageFor(err)
      this.partialPath = destination ?? this.destinationPreview
      return null
    }
  }

  async adoptOccupiedDestination(): Promise<string | null> {
    const api = this.api()
    const path = this.partialPath
    if (!api || !path || this.adoptingProject) return null
    const issuedAt = this.hostEpoch
    this.adoptingProject = true
    this.cloneError = null
    try {
      const result = await api.setupAdoptProject({ path, cloneUrl: this.cloneUrl ?? undefined })
      if (this.hostEpoch !== issuedAt) return null
      this.cloneStatus = 'done'
      this.clonedPath = result.path
      this.partialPath = null
      this.cloneAuth = null
      return result.path
    } catch (err) {
      if (this.hostEpoch !== issuedAt) return null
      this.cloneError = messageFor(err)
      return null
    } finally {
      if (this.hostEpoch === issuedAt) this.adoptingProject = false
    }
  }

  chooseProtocol(protocol: CloneProtocol): void {
    this.chosenProtocol = protocol
    if (protocol === 'ssh') void this.checkSshAccess()
  }

  async checkSshAccess(): Promise<void> {
    const api = this.api()
    if (!api) return
    const issuedAt = this.hostEpoch
    try {
      const sshAccess = await api.setupCheckSshAccess({})
      if (this.hostEpoch !== issuedAt) return
      this.sshAccess = sshAccess
    } catch (err) {
      if (this.hostEpoch !== issuedAt) return
      this.sshAccess = { host: 'github.com', ok: false, message: messageFor(err) }
    }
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
    this.retainedSetup?.release()
    this.retainedSetup = null
    this.repos = []
    this.reposLoading = false
    this.reposConnected = null
    this.reposError = null
    this.selectedRepoFullName = null
    this.sshAccess = null
    this.cloneStatus = 'idle'
    this.cloneError = null
    this.clonedPath = null
    this.cloneAuth = null
    this.partialPath = null
    this.adoptingProject = false
    this.lastCloneDestination = undefined
    this.newProjectParent = null
    this.creatingProject = false
    this.createError = null
  }

  private reset(): void {
    this.resetHostData()
    this.chosenProtocol = null
    this.homeQuery = ''
    this.onProjectOpened = null
  }
}

export const openProjectStore = new OpenProjectStore()
