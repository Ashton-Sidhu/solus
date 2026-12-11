import { cloudAccount, startupAccountRead } from '@solus/client-core/cloud-account'
import { serverConnections } from '@solus/client-core/server-connections'
import type { ProviderRepository } from '@solus/contracts/providers'
import { NEW_CHAT_DIRECTORY } from '@solus/contracts/chat'
import { SvelteSet } from 'svelte/reactivity'
import type {
  AccountOrganization,
  AccountResponse,
  ManagedHostCatalog,
  ManagedHostSpecRequest,
} from '@solus/contracts/uplink'
import { serversStore } from '../../contexts'
import { projectsStore } from '../../contexts/projects/projects.store.svelte'
import {
  computeChoices,
  createHostFailureMessage,
  defaultComputeHost,
  type ComputeChoices,
} from './lib/cloud-compute'
import { awaitsManagedCompute, managedHostNeedsStart } from '@solus/client-core/known-host'
import type { ServerItem } from '../../contexts/connections/servers.store.svelte'
import type { WorkspaceContext } from '../../contexts/workspace/workspace.context.svelte'
import type { OnboardingStep } from './lib/onboarding-model'
import { hasSignedInAgentOn, type GetStartedFacts } from './lib/get-started'
import { hostSetupStore } from '../servers/host-setup.store.svelte'
import { ensureRepositoryCheckout, type CheckoutStep } from '../../contexts/workspace/repository-checkout'


class CloudOnboardingStore {
  account = $state<AccountResponse | null>(null)
  accountLoaded = $state(false)
  private hasRefreshedGetStarted = false

  chosenServerId = $state<string | null>(null)
  private hasChosen = false

  hostBusy = $state<'creating' | 'starting' | 'connecting' | null>(null)
  hostError = $state<string | null>(null)
  createdServerId = $state<string | null>(null)


  repositories = $state<ProviderRepository[] | null>(null)
  repositoriesError = $state<string | null>(null)
  addingRepositoryKey = $state<string | null>(null)
  readonly chosenRepositoryKeys = new SvelteSet<string>()
  repositoryPreparation = $state<{ serverId: string; repositoryKey: string; step: CheckoutStep } | null>(null)
  repositoryPreparationError = $state<string | null>(null)

  preparedCheckout = $state<{ serverId: string; path: string } | null>(null)

  reopenedAt = $state<OnboardingStep | null>(null)

  get isCloud(): boolean {
    return cloudAccount() !== null
  }

  get needsOnboarding(): boolean {
    return this.accountLoaded && !!this.account && this.account.onboardingCompletedAt === null
  }

  get isOpen(): boolean {
    return this.needsOnboarding || this.reopenedAt !== null
  }

  reopenAt(step: OnboardingStep): void {
    this.reopenedAt = step
  }

  get organization(): AccountOrganization | null {
    const account = this.account
    if (!account) return null
    return account.organizations.find((entry) => entry.organizationId === account.activeOrganizationId) ?? null
  }

  async renameOrganization(name: string): Promise<boolean> {
    const organization = this.organization
    const account = cloudAccount()
    const next = name.trim()
    if (!organization || !account || !next) return false
    if (next === organization.name && !organization.namePending) return true
    const previous = { name: organization.name, namePending: organization.namePending }
    organization.name = next
    organization.namePending = false
    const saved = await account.renameOrganization(organization.organizationId, next).catch(() => false)
    if (!saved) {
      organization.name = previous.name
      organization.namePending = previous.namePending
    }
    return saved
  }

  get managedHostCatalog(): ManagedHostCatalog | undefined {
    return this.account?.managedHostCatalog
  }

  get choices(): ComputeChoices<ServerItem> {
    return computeChoices(serversStore.servers, {
      userId: this.account?.userId ?? '',
      activeOrganizationId: this.account?.activeOrganizationId ?? null,
    })
  }

  get chosenHost(): ServerItem | null {
    return serversStore.servers.find((server) => server.id === this.chosenServerId) ?? null
  }

  get workspaceServerId(): string | null {
    return serversStore.activeCloudServerId
  }

  get machines(): ServerItem[] {
    const { cloudHost, ownMachines, sharedMachines } = this.choices
    return [...(cloudHost ? [cloudHost] : []), ...ownMachines, ...sharedMachines]
  }

  get getStartedFacts(): GetStartedFacts {
    const github = this.account?.github
    return {
      hasMachine: this.machines.length > 0,
      hasSignedInAgent: hasSignedInAgentOn(this.machines, hostSetupStore.readinessByHost),
      githubConnected: github === undefined ? null : github !== null,
      hasProject: projectsStore.readAt !== null ? this.projectRepositories.length > 0 : null,
    }
  }

  refreshGetStarted(): void {
    void projectsStore.load()
    if (this.hasRefreshedGetStarted) void this.refreshGithub()
    this.hasRefreshedGetStarted = true
    void hostSetupStore.probeUnprobedOnline(this.machines)
  }

  async load(): Promise<void> {
    const account = cloudAccount()
    if (!account) return
    this.account = await (this.accountLoaded ? account.readAccount() : startupAccountRead() ?? account.readAccount())
    this.accountLoaded = true
  }

  async refreshGithub(): Promise<void> {
    const next = await cloudAccount()?.readAccount()
    if (next && this.account) this.account.github = next.github
  }

  get isAwaitingAccount(): boolean {
    return this.isCloud && !this.accountLoaded
  }

  chooseDefaultHost(): void {
    if (this.hasChosen) return
    this.chosenServerId = defaultComputeHost(this.choices)?.id ?? null
  }

  choose(serverId: string | null): void {
    this.hasChosen = true
    this.chosenServerId = serverId
  }

  async createCloudHost(options: { label: string; spec?: ManagedHostSpecRequest }): Promise<void> {
    const organizationId = this.organization?.organizationId
    const account = cloudAccount()
    if (!organizationId || !account || this.hostBusy) return
    this.hostBusy = 'creating'
    this.hostError = null
    try {
      const outcome = await account.createManagedHost(organizationId, options)
      await Promise.all([serversStore.refreshDirectory(), this.load()])
      const created = outcome.ok
        ? serversStore.servers.find((server) => server.uplink?.hostId === outcome.hostId)
        : this.choices.cloudHost
      if (created && outcome.ok) this.createdServerId = created.id
      if (created) this.choose(created.id)
      else if (!outcome.ok) this.hostError = createHostFailureMessage(outcome.code, outcome.message)
    } finally {
      this.hostBusy = null
    }
  }

  async reachHost(serverId: string): Promise<void> {
    if (this.hostBusy) return
    const host = serversStore.servers.find((server) => server.id === serverId)
    if (!host) return
    const needsCompute = awaitsManagedCompute(host.uplink)
    this.hostBusy = needsCompute && managedHostNeedsStart(host.uplink?.managedState) ? 'starting' : 'connecting'
    this.hostError = null
    try {
      const connected = needsCompute
        ? await serversStore.startManagedHost(serverId, { timeoutMs: 300_000 })
        : await serversStore.connectNow(serverId, { timeoutMs: 30_000 })
      if (connected) return
      this.hostError = host.uplink?.kind === 'cloud'
        ? 'Solus could not reach the cloud host. Try again, or open its page on Solus Cloud to see why.'
        : `Solus could not reach ${host.label}. Check that Solus is running on it and try again, or choose another machine.`
    } finally {
      this.hostBusy = null
    }
  }

  dialMachines(): void {
    for (const server of this.machines) {
      if (server.readiness === 'ready' || awaitsManagedCompute(server.uplink)) continue
      serverConnections.dialNow(server.id)
    }
  }

  async loadRepositories(): Promise<void> {
    const serverId = this.workspaceServerId
    if (!serverId) return
    this.repositoriesError = null
    try {
      this.repositories = await serverConnections.apiFor(serverId).providerRepositories('github')
    } catch (error) {
      this.repositoriesError = error instanceof Error ? error.message : String(error)
    }
  }

  get projectRepositories(): { repositoryKey: string; displayName: string }[] {
    return projectsStore.items.flatMap((item) => (item.sharedProject ? item.repositories.map((repository) => ({ repositoryKey: repository.repositoryKey, displayName: item.name })) : []))
  }

  get firstChosenRepositoryKey(): string | null {
    for (const repositoryKey of this.chosenRepositoryKeys) return repositoryKey
    return null
  }

  toggleRepository(repositoryKey: string): void {
    if (this.chosenRepositoryKeys.has(repositoryKey)) this.chosenRepositoryKeys.delete(repositoryKey)
    else this.chosenRepositoryKeys.add(repositoryKey)
  }

  async addChosenRepositories(): Promise<boolean> {
    const serverId = this.workspaceServerId
    if (!serverId || this.addingRepositoryKey) return false
    this.repositoriesError = null
    this.repositoryPreparationError = null
    try {
      for (const repositoryKey of this.chosenRepositoryKeys) {
        this.addingRepositoryKey = repositoryKey
        const known = this.projectRepositories.some((project) => project.repositoryKey === repositoryKey)
        if (!known) await projectsStore.createForRepository({ repositoryKey, name: repositoryKey.split('/').pop() || repositoryKey, defaultBranch: null })
      }
      return true
    } catch (error) {
      this.repositoriesError = error instanceof Error ? error.message : String(error)
      return false
    } finally {
      this.addingRepositoryKey = null
    }
  }

  async prepareChosenRepositories(workspace: Pick<WorkspaceContext, 'opening'>): Promise<boolean> {
    const firstKey = this.firstChosenRepositoryKey
    if (!firstKey || this.repositoryPreparation) return false
    this.preparedCheckout = null
    this.repositoryPreparationError = null
    for (const repositoryKey of this.chosenRepositoryKeys) {
      const choice = workspace.opening.repositoryRunOn(repositoryKey, this.chosenServerId ?? undefined)
      if (!choice) return true
      let path = choice.path
      if (!path) {
        this.repositoryPreparation = { serverId: choice.serverId, repositoryKey, step: 'reaching' }
        try {
          path = await ensureRepositoryCheckout(choice.serverId, repositoryKey, (step) => {
            if (this.repositoryPreparation) this.repositoryPreparation.step = step
          })
        } catch (error) {
          this.repositoryPreparationError = error instanceof Error ? error.message : String(error)
          return false
        } finally {
          this.repositoryPreparation = null
        }
        if (!this.isOpen) return false
      }
      if (repositoryKey === firstKey) this.preparedCheckout = { serverId: choice.serverId, path }
    }
    return true
  }

  openChosenRepository(workspace: Pick<WorkspaceContext, 'opening' | 'drafts'>): void {
    const repositoryKey = this.firstChosenRepositoryKey
    if (!repositoryKey) return
    const prepared = this.preparedCheckout
    if (prepared) workspace.drafts.openSessionDraft({ serverId: prepared.serverId, target: 'leading' }, prepared.path)
    else workspace.opening.openRepositoryDraft(repositoryKey, undefined, this.chosenServerId ?? undefined)
  }

  landInChat(workspace: Pick<WorkspaceContext, 'drafts' | 'router'>): void {
    const serverId = this.chosenServerId
    if (!serverId) return
    workspace.drafts.openSessionDraft({ serverId, target: 'leading' }, NEW_CHAT_DIRECTORY)
  }

  async complete(): Promise<void> {
    this.reopenedAt = null
    if (this.account?.onboardingCompletedAt) return
    if (this.account) this.account.onboardingCompletedAt = new Date().toISOString()
    await cloudAccount()?.completeOnboarding()
  }
}

export const cloudOnboardingStore = new CloudOnboardingStore()
