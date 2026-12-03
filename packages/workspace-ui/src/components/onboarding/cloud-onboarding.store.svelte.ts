import { cloudAccount, startupAccountRead } from '@solus/client-core/cloud-account'
import { serverConnections } from '@solus/client-core/server-connections'
import { uplinkAccountSource } from '@solus/client-core/uplink-account'
import { readLinkCodeState } from '@solus/client-core/link-code-state'
import type { ProviderRepository } from '@solus/contracts/providers'
import { NEW_CHAT_DIRECTORY } from '@solus/contracts/chat'
import { SvelteSet } from 'svelte/reactivity'
import type {
  AccountOrganization,
  AccountResponse,
  EnrollmentTicketStateResponse,
  ManagedHostCatalog,
  ManagedHostSpecRequest,
  UplinkEnrollmentTicket,
} from '@solus/contracts/uplink'
import { serversStore, workspaceProjectsStore } from '../../contexts'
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

/** How often the directory is read while a link code waits for its machine. */
const LINK_POLL_MS = 3_000

/**
 * What cloud onboarding keeps while it runs (docs/plans/cloud-onboarding.md §3):
 * the account's answer from Solus Cloud, the machine chosen for agents, and the
 * repository the flow ends in. Hosts, projects and GitHub status are read off
 * the stores that own them, so this flow cannot disagree with Settings.
 */
class CloudOnboardingStore {
  account = $state<AccountResponse | null>(null)
  accountLoaded = $state(false)
  private hasRefreshedGetStarted = false

  /** The machine agents run on; null when the person chose "Not now". */
  chosenServerId = $state<string | null>(null)
  private hasChosen = false

  /** `starting` asks a stopped host to run; `connecting` only waits for this client to reach it. */
  hostBusy = $state<'creating' | 'starting' | 'connecting' | null>(null)
  hostError = $state<string | null>(null)
  /** The cloud host this flow made, so its start steps begin with "Create the machine". */
  createdServerId = $state<string | null>(null)

  linkCode = $state<UplinkEnrollmentTicket | null>(null)
  /** Where the link code is on Solus Cloud: a desktop app opened it, or a host used it. */
  linkCodeState = $state<EnrollmentTicketStateResponse['state'] | null>(null)
  /** The machine whose desktop app opened the code. */
  linkOpenedOn = $state<string | null>(null)
  linkError = $state<string | null>(null)
  isRequestingLinkCode = $state(false)
  private linkPoll: ReturnType<typeof setInterval> | null = null

  repositories = $state<ProviderRepository[] | null>(null)
  repositoriesError = $state<string | null>(null)
  addingRepositoryKey = $state<string | null>(null)
  /** The repositories the flow clones, in the order the person chose them.
   *  The flow ends in the first one; the others wait in the project list. */
  readonly chosenRepositoryKeys = new SvelteSet<string>()
  /** Start makes each chosen repository a project on its machine before the
   *  draft opens; this is the one it prepares now, and where. */
  repositoryPreparation = $state<{ serverId: string; repositoryKey: string; step: CheckoutStep } | null>(null)
  /** Why the last Start could not prepare a repository; Start tries again. */
  repositoryPreparationError = $state<string | null>(null)

  /** Start makes the first chosen repository a project on its machine; this
   *  is the checkout it made, which the draft opens in. */
  preparedCheckout = $state<{ serverId: string; path: string } | null>(null)

  /** A "Get started" item reopened the flow at this step; null when it is not reopened. */
  reopenedAt = $state<OnboardingStep | null>(null)

  /** Only the web client at a signed-in Solus Cloud origin has an account. */
  get isCloud(): boolean {
    return cloudAccount() !== null
  }

  /** Shown until the account finished or skipped it, on any device. */
  get needsOnboarding(): boolean {
    return this.accountLoaded && !!this.account && this.account.onboardingCompletedAt === null
  }

  /** Whether the onboarding surface is up: the first run, or an item reopened it. */
  get isOpen(): boolean {
    return this.needsOnboarding || this.reopenedAt !== null
  }

  /** Opens the flow again at the step that sets one "Get started" item. */
  reopenAt(step: OnboardingStep): void {
    this.reopenedAt = step
  }

  get organization(): AccountOrganization | null {
    const account = this.account
    if (!account) return null
    return account.organizations.find((entry) => entry.organizationId === account.activeOrganizationId) ?? null
  }

  /**
   * Renames the active organization, which ends the name sign-up gave it
   * (docs/plans/one-page-onboarding.md decision 2). The header shows the new
   * name at once and puts the old one back when Solus Cloud does not confirm.
   */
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

  /** What "Runs on" and "Size" offer for a new cloud host; absent from an older Solus Cloud. */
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

  /** The organization's workspace service: where projects live and GitHub is asked about. */
  get workspaceServerId(): string | null {
    return serversStore.activeCloudServerId
  }

  /** Every machine the account can run agents on, as the "Get started" list counts them. */
  get machines(): ServerItem[] {
    const { cloudHost, ownMachines, sharedMachines } = this.choices
    return [...(cloudHost ? [cloudHost] : []), ...ownMachines, ...sharedMachines]
  }

  /** The live facts behind the "Get started" list; unknown stays null until its store answers. */
  get getStartedFacts(): GetStartedFacts {
    const workspaceServerId = this.workspaceServerId
    const github = this.account?.github
    return {
      hasMachine: this.machines.length > 0,
      hasSignedInAgent: hasSignedInAgentOn(this.machines, hostSetupStore.readinessByHost),
      githubConnected: github === undefined ? null : github !== null,
      hasProject: workspaceProjectsStore.hasLoaded(workspaceServerId)
        ? workspaceProjectsStore.projectsFor(workspaceServerId).length > 0
        : null,
    }
  }

  /** Asks the stores behind the list for what they do not know yet. */
  refreshGetStarted(): void {
    const workspaceServerId = this.workspaceServerId
    if (workspaceServerId) void workspaceProjectsStore.load(workspaceServerId)
    // The first checklist opens from the account answer boot already read.
    // A later open checks changes made on the Connections page in another tab.
    if (this.hasRefreshedGetStarted) void this.refreshGithub()
    this.hasRefreshedGetStarted = true
    // Each machine's own logins: a machine that answers says which agents are signed in on it.
    void hostSetupStore.probeUnprobedOnline(this.machines)
  }

  /** The first load takes the read web boot already started; later loads read again. */
  async load(): Promise<void> {
    const account = cloudAccount()
    if (!account) return
    this.account = await (this.accountLoaded ? account.readAccount() : startupAccountRead() ?? account.readAccount())
    this.accountLoaded = true
  }

  /**
   * Reads the account's GitHub connection again: it is made on the account's
   * Connections page in another tab. Only that field changes, and a failed read
   * keeps the last answer rather than closing onboarding.
   */
  async refreshGithub(): Promise<void> {
    const next = await cloudAccount()?.readAccount()
    if (next && this.account) this.account.github = next.github
  }

  /** At a cloud origin, true until the account has answered: the workspace must not paint yet. */
  get isAwaitingAccount(): boolean {
    return this.isCloud && !this.accountLoaded
  }

  /**
   * Holds the default machine until the person picks one. Called again as the
   * directory answers and machines connect, so the default follows what answers.
   */
  chooseDefaultHost(): void {
    if (this.hasChosen) return
    this.chosenServerId = defaultComputeHost(this.choices)?.id ?? null
  }

  choose(serverId: string | null): void {
    this.hasChosen = true
    this.chosenServerId = serverId
  }

  /**
   * Creates the organization's cloud host with the name and spec the person gave
   * (`newCloudHostRequest`); a spec field left out is Solus Cloud's default.
   */
  async createCloudHost(options: { label: string; spec?: ManagedHostSpecRequest }): Promise<void> {
    const organizationId = this.organization?.organizationId
    const account = cloudAccount()
    if (!organizationId || !account || this.hostBusy) return
    this.hostBusy = 'creating'
    this.hostError = null
    try {
      const outcome = await account.createManagedHost(organizationId, options)
      // Read both side by side whatever the answer: a create that did not answer may still have
      // made the host, and `managed_host_limit` means one exists. Either way the row
      // must show that host, not Create again.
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

  /**
   * Makes sure agents can run on the chosen machine: stopped managed compute is started
   * and waited for; any other machine is dialed now and given half a minute to answer.
   * An unreachable machine ends in `hostError`, never in a wait with no end.
   */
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

  /**
   * Dials every machine the picker lists now, so each row says whether it answers
   * rather than what an old retry ladder last saw. A cloud host still coming up is
   * left alone: there is nothing to answer yet.
   */
  dialMachines(): void {
    for (const server of this.machines) {
      if (server.readiness === 'ready' || awaitsManagedCompute(server.uplink)) continue
      serverConnections.dialNow(server.id)
    }
  }

  async requestLinkCode(): Promise<void> {
    const source = uplinkAccountSource()
    if (!source || this.isRequestingLinkCode) return
    this.linkError = null
    this.linkCodeState = null
    this.linkOpenedOn = null
    this.isRequestingLinkCode = true
    const ticket = await source.issueEnrollmentTicket().finally(() => (this.isRequestingLinkCode = false))
    if (!ticket) {
      this.linkError = 'Solus Cloud did not give a link code. Try again.'
      return
    }
    this.linkCode = ticket
    this.watchForLinkedMachine()
  }

  /**
   * Reads the code's state and the directory until a new machine of this account appears,
   * then chooses it. When the code expires first, the wait ends in a failure with its
   * reason (decision 11): the step never waits on a code that is gone.
   */
  private watchForLinkedMachine(): void {
    this.stopWatching()
    const known = new Set(this.choices.ownMachines.map((server) => server.id))
    this.linkPoll = setInterval(() => {
      const code = this.linkCode
      if (!code) {
        this.stopWatching()
        return
      }
      if (Date.now() > code.expiresAt) {
        this.expireLinkCode()
        return
      }
      void readLinkCodeState(code).then(async (answer) => {
        if (!answer || this.linkCode !== code) return
        if (answer.state === 'expired') return this.expireLinkCode()
        this.linkCodeState = answer.state
        this.linkOpenedOn = answer.machineName ?? this.linkOpenedOn
        if (answer.state === 'used') {
          await serversStore.refreshDirectory()
          if (this.linkCode !== code) return
          const linked = this.choices.ownMachines.find((server) => !known.has(server.id))
            ?? (answer.machineName ? this.choices.ownMachines.find((server) => server.label === answer.machineName) : undefined)
          this.finishLinkedMachine(linked ?? null, answer.machineName ?? null)
        }
      })
      void serversStore.refreshDirectory().then(() => {
        if (this.linkCode !== code) return
        const linked = this.choices.ownMachines.find((server) => !known.has(server.id))
        if (!linked) return
        this.finishLinkedMachine(linked, linked.label)
      })
    }, LINK_POLL_MS)
  }

  private finishLinkedMachine(linked: ServerItem | null, fallbackName: string | null): void {
    this.linkCode = null
    this.linkCodeState = 'used'
    this.linkOpenedOn = linked?.label ?? fallbackName ?? this.linkOpenedOn
    this.stopWatching()
    if (!linked) return
    this.choose(linked.id)
    if (linked.readiness !== 'ready') serverConnections.dialNow(linked.id)
  }

  stopWatching(): void {
    if (this.linkPoll) clearInterval(this.linkPoll)
    this.linkPoll = null
  }

  /** Leaves Add a computer before a code was used: stops polling and drops the unused code. */
  cancelLinkCode(): void {
    this.stopWatching()
    this.linkCode = null
    this.linkCodeState = null
    this.linkOpenedOn = null
    this.linkError = null
  }

  private expireLinkCode(): void {
    this.stopWatching()
    this.linkCode = null
    this.linkCodeState = null
    this.linkOpenedOn = null
    this.linkError = 'The link code expired before the computer linked.'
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

  /** The repository the flow ends in: the first one chosen. */
  get firstChosenRepositoryKey(): string | null {
    for (const repositoryKey of this.chosenRepositoryKeys) return repositoryKey
    return null
  }

  /** Chooses the repository, or takes it out of the choice. */
  toggleRepository(repositoryKey: string): void {
    if (this.chosenRepositoryKeys.has(repositoryKey)) this.chosenRepositoryKeys.delete(repositoryKey)
    else this.chosenRepositoryKeys.add(repositoryKey)
  }

  /** Adds each chosen repository as a Solus Cloud project, or uses the project that already names it. */
  async addChosenRepositories(): Promise<boolean> {
    const serverId = this.workspaceServerId
    if (!serverId || this.addingRepositoryKey) return false
    this.repositoriesError = null
    this.repositoryPreparationError = null
    try {
      for (const repositoryKey of this.chosenRepositoryKeys) {
        this.addingRepositoryKey = repositoryKey
        const known = workspaceProjectsStore.projectsFor(serverId).some((project) => project.repositoryKey === repositoryKey)
        if (!known) await workspaceProjectsStore.add(serverId, repositoryKey)
      }
      return true
    } catch (error) {
      this.repositoriesError = error instanceof Error ? error.message : String(error)
      return false
    } finally {
      this.addingRepositoryKey = null
    }
  }

  /**
   * Clone and start, with repositories chosen: makes each one a project on
   * the machine it will run on — the chosen machine, else the run-on rule's —
   * one after the other, so the draft the person lands in (the first one) can
   * send at once. A checkout an online machine already holds is used without
   * a clone, so a retry clones only what is missing. False keeps onboarding
   * open on the code step, which shows why; the action tries again. With no
   * machine at all, nothing is prepared and the draft opens unbound.
   */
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
        // Skipped while it cloned: the person is already working elsewhere.
        if (!this.isOpen) return false
      }
      if (repositoryKey === firstKey) this.preparedCheckout = { serverId: choice.serverId, path }
    }
    return true
  }

  /** Start in the first chosen repository: a draft in the prepared checkout, else an unbound draft whose run picker says why. */
  openChosenRepository(workspace: Pick<WorkspaceContext, 'opening' | 'drafts'>): void {
    const repositoryKey = this.firstChosenRepositoryKey
    if (!repositoryKey) return
    const prepared = this.preparedCheckout
    if (prepared) workspace.drafts.openSessionDraft({ serverId: prepared.serverId, target: 'leading' }, prepared.path)
    else workspace.opening.openRepositoryDraft(repositoryKey, undefined, this.chosenServerId ?? undefined)
  }

  /**
   * Where the workspace opens when the flow ends without a repository: a new
   * chat on the chosen machine. With no machine, the new-tab home stays.
   */
  landInChat(workspace: Pick<WorkspaceContext, 'drafts' | 'router'>): void {
    const serverId = this.chosenServerId
    if (!serverId) return
    workspace.drafts.openSessionDraft({ serverId, target: 'leading' }, NEW_CHAT_DIRECTORY)
  }

  /** Finishing and skipping both end onboarding for the account, on every
   *  device. A flow reopened from "Get started" only closes: the account
   *  already finished. */
  async complete(): Promise<void> {
    this.stopWatching()
    this.reopenedAt = null
    if (this.account?.onboardingCompletedAt) return
    // Closed at once: a failed write shows the flow again on the next load,
    // which is better than holding the person here.
    if (this.account) this.account.onboardingCompletedAt = Date.now()
    await cloudAccount()?.completeOnboarding()
  }
}

export const cloudOnboardingStore = new CloudOnboardingStore()
