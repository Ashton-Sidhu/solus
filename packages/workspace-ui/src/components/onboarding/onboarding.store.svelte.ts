import { cloudAccount } from '@solus/client-core/cloud-account'
import { DEFAULT_CLOUD_ORIGIN } from '@solus/contracts/cloud-address'
import { localApi } from '@solus/client-core/local-api'
import { serverConnections } from '@solus/client-core/server-connections'
import { SvelteSet } from 'svelte/reactivity'
import { accountStore, projectsStore, serversStore } from '../../contexts'
import type { WorkspaceContext } from '../../contexts/workspace/workspace.context.svelte'
import { SETUP_PROVIDERS } from '../servers/lib/host-onboarding'
import { hostSetupStore, type HostSetupSession } from '../servers/host-setup.store.svelte'
import { hostOnboardingStore } from '../servers/host-onboarding.store.svelte'
import { linkComputerStore } from './link-computer.store.svelte'
import { pageHostStore } from './page-host.store.svelte'
import { agentHistoryStore } from './agent-history.store.svelte'
import { cloudOnboardingStore as cloud } from './cloud-onboarding.store.svelte'
import { DEFAULT_MANAGED_HOST_IDLE_TIMEOUT_MINUTES } from '@solus/contracts/uplink'
import { generateMachineName } from '@solus/contracts/machine-name'
import { cloudHostStartSteps, defaultSize, machineStepProgress, machineTargets, newCloudHostRequest, reachability, usableHostGroups, type HostStartStep, type MachineTargets } from './lib/cloud-compute'
import {
  defaultCheckedProjects,
  footerFor,
  isAlreadyDone,
  nextOpenStep,
  progressLine,
  playsIntro,
  skipEffect,
  stepsFor,
  timeline,
  type AlreadyDoneFacts,
  type Footer,
  type OnboardingFlow,
  type OnboardingStep,
  type SetupChoice,
  type TimelineEntry,
} from './lib/onboarding-model'
import { repositoryName } from './lib/repository-preparation'
import { agentsHostWait } from './lib/agent-rows'
import type { StepCopyFacts } from './lib/step-copy'

/** What the page does once the flow ends: stay, finish onboarding, or dismiss without completing. */
export type OnboardingEnd = 'stay' | 'finish' | 'dismiss'

/**
 * The one place first-run onboarding keeps its own state: the flow, the open
 * step, what is done, and the person's choices on the page. Everything the
 * steps report (agent logins, hosts, the account) is read off the stores that
 * already own it, so onboarding cannot disagree with Settings.
 *
 * Completion is a client preference on desktop and web paired to a host, and
 * belongs to the account in the cloud flow; the page records it when it ends.
 */
class OnboardingStore {
  flow = $state<OnboardingFlow>('host')
  /** Whether this client already finished first-run onboarding before this page opened (e.g. `solus://link`). */
  alreadyOnboarded = $state(false)
  /** The account is preselected (decision 3). */
  choice = $state<SetupChoice>('account')
  /** The open step; null in the cloud flow's ready state. */
  open = $state<OnboardingStep | null>(null)
  readonly done = new SvelteSet<OnboardingStep>()
  /** The Draw intro is over the page (decision 8). */
  showsIntro = $state(false)
  /** Which step's primary action is currently running, so skipping out of it never leaves the next step busy. */
  private busyStep = $state<OnboardingStep | null>(null)
  /** Why the last browser sign-in ended without an account. */
  signInError = $state<string | null>(null)

  /** Folder paths to add as projects; the recent ones are checked when the history arrives. */
  readonly checkedProjects = new SvelteSet<string>()
  /** Folders chosen with "Open another folder", listed after the history. */
  otherFolders = $state<string[]>([])
  private hasSeededProjects = false
  /** Steps that opened folded as done, because nothing was left to do in them (`isAlreadyDone`). */
  readonly folded = new SvelteSet<OnboardingStep>()

  /** Cloud step 1 or the host step shows "Add a computer" (decision 11). */
  isAddingComputer = $state(false)
  /** The size of a new cloud host; null is the catalog's default. */
  sizeId = $state<string | null>(null)
  idleTimeoutMinutes = $state<number>(DEFAULT_MANAGED_HOST_IDLE_TIMEOUT_MINUTES)
  /** The two-noun name assigned to a cloud host created during onboarding. */
  cloudHostDefaultName = $state(generateMachineName())

  /**
   * The one host the steps ask about. Desktop and a paired browser ask the
   * host this client works against; the cloud flow asks the machine the person
   * chose. Empty when the cloud flow has no machine yet.
   */
  get serverId(): string {
    if (this.flow === 'cloud') return cloud.chosenServerId ?? ''
    return serverConnections.runOnHostId() ?? serversStore.activeServerId
  }

  /** The install-and-sign-in engine for the bound host, shared with Settings. */
  get setup(): HostSetupSession {
    return hostSetupStore.sessionFor(this.serverId)
  }

  /** The primary action of the open step runs. */
  get isBusy(): boolean {
    return this.busyStep !== null && this.busyStep === this.open
  }

  /** Whether the footer's Skip/Cancel action can run now (including cancelling browser sign-in or a slow clone). */
  get canSkip(): boolean {
    if (this.footer.secondary === null || this.footer.secondary === 'invite') return false
    return !this.isBusy || this.signingIn || !!cloud.repositoryPreparation
  }

  get steps(): OnboardingStep[] {
    return stepsFor(this.flow, { alreadyOnboarded: this.alreadyOnboarded })
  }

  /** The desktop browser sign-in this page started is open. */
  get signingIn(): boolean {
    return this.flow === 'desktop' && accountStore.state.kind === 'signing-in'
  }

  /** The cloud flow's last screen: every step done, and Start in the repository. */
  get isReady(): boolean {
    return this.flow === 'cloud' && this.open === null
  }

  /** Where cloud step 1's background work is: the cloud host starting, a computer linking. */
  private get machineProgress(): 'working' | 'failed' | 'settled' {
    if (this.flow !== 'cloud') return 'settled'
    return machineStepProgress({
      host: cloud.chosenHost,
      isBusy: !!cloud.hostBusy,
      hasError: !!cloud.hostError || !!cloud.linkError,
      isLinking: !!cloud.linkCode,
    })
  }

  /** The steps of a cloud host that comes up after step 1 folded; null when none comes up. */
  get machineStartSteps(): HostStartStep[] | null {
    if (this.flow !== 'cloud') return null
    const host = cloud.chosenHost
    return cloudHostStartSteps({
      host,
      isCreating: cloud.hostBusy === 'creating',
      wasCreated: !!host && host.id === cloud.createdServerId,
      hasError: !!cloud.hostError,
    })
  }

  /** Steps whose work goes on while the person finishes. */
  get working(): ReadonlySet<OnboardingStep> {
    return new Set<OnboardingStep>(this.machineProgress === 'working' ? ['machine'] : [])
  }

  /** Steps whose background work failed: the marker says so instead of spinning. */
  get failed(): ReadonlySet<OnboardingStep> {
    return new Set<OnboardingStep>(this.machineProgress === 'failed' ? ['machine'] : [])
  }

  get timeline(): TimelineEntry[] {
    return timeline({ steps: this.steps, open: this.open, done: this.done, working: this.working, failed: this.failed, signingIn: this.signingIn })
  }

  get progress(): string {
    return progressLine(this.steps, this.open)
  }

  /** The agents ready to take a turn: the host's own logins (in the cloud flow, the chosen machine's). */
  get readyAgents(): number {
    return SETUP_PROVIDERS.filter(({ id }) => this.isAgentReady(id)).length
  }

  /** A sign-in that waits on the browser, by its provider's name. */
  get pendingAgent(): string | null {
    return SETUP_PROVIDERS.find(({ id }) => this.setup.verificationFor(id))?.label ?? null
  }

  /** The first checked folder, which the workspace opens in. */
  get landingProjectPath(): string | null {
    const history = (agentHistoryStore.projects ?? []).map((project) => project.path)
    return [...history, ...this.otherFolders].find((path) => this.checkedProjects.has(path)) ?? null
  }

  private get machineNoun(): string {
    if (this.flow === 'cloud') return 'host'
    const isDesktop = this.flow === 'desktop' || this.flow === 'link'
    return isDesktop && localApi.getPlatform() === 'darwin' ? 'Mac' : 'computer'
  }

  /** What the timeline's words depend on (`stepCopy`). */
  get copyFacts(): StepCopyFacts {
    const ready = SETUP_PROVIDERS.filter(({ id }) => this.isAgentReady(id)).map(({ label }) => label)
    const later = SETUP_PROVIDERS.map(({ label }) => label).filter((label) => !ready.includes(label))
    const history = agentHistoryStore.projects ?? []
    const projectNames = [...history.map((project) => project.path), ...this.otherFolders]
      .filter((path) => this.checkedProjects.has(path))
      .map(folderName)
    const state = accountStore.state
    return {
      flow: this.flow,
      choice: this.choice,
      email: state.kind === 'signed-in' ? state.identity.email : null,
      machineNoun: this.machineNoun,
      readyAgentNames: ready,
      laterAgentNames: later,
      projectNames,
      machine: { isWorking: this.working.has('machine'), summary: this.machineSummary },
      pageHostName: this.pageHostName,
      isPageHostConnected: this.isPageHostConnected,
      isPairingPageHost: this.flow === 'host' && !this.isPageHostConnected && hostOnboardingStore.isEmbedded && hostOnboardingStore.pairingTarget !== null,
      repository: cloud.chosenRepositoryKeys.size > 0 ? [...cloud.chosenRepositoryKeys].map(repositoryName).join(', ') : null,
      folded: this.folded,
    }
  }

  private isAgentReady(agent: (typeof SETUP_PROVIDERS)[number]['id']): boolean {
    return this.setup.readiness?.agents?.[agent]?.signedIn === true
  }

  /**
   * Why the cloud flow's Agents step cannot sign in yet: an agent signs in on the
   * chosen machine itself, so the step waits for it. Null when it can sign in.
   */
  get agentsWait(): string | null {
    if (this.flow !== 'cloud') return null
    return agentsHostWait(cloud.chosenHost, this.machineProgress === 'failed')
  }

  /** The folded line of cloud step 1, which keeps moving while a host starts or a computer links. */
  private get machineSummary(): string {
    const error = cloud.hostError ?? cloud.linkError
    if (error) return error
    // A computer that links: the folded line says where it is, and Edit shows its steps again.
    if (cloud.linkCode) return cloud.linkOpenedOn ? `Solus is open on ${cloud.linkOpenedOn} · link it there` : 'Waiting for the computer to link'
    if (cloud.hostBusy === 'creating') return 'Starting in the background · about a minute'
    const host = cloud.chosenHost
    // Skipped, or the create was refused before it started: nothing runs.
    if (!host) return 'Not set up yet'
    // Running or reaching it is the step's marker (a check, a spinner); the line names the host.
    if (host.readiness === 'ready') return host.label
    if (this.machineProgress === 'failed') return `${host.label} · ${reachability(host)}`
    return host.uplink?.kind === 'cloud' ? 'Starting in the background · about a minute' : host.label
  }

  /** Cloud step 1 lists the hosts the account can use now (decision 5). */
  get hasUsableHosts(): boolean {
    return usableHostGroups(cloud.choices).length > 0
  }

  /** The web client of a host: the page's host is connected, with no pairing or after it. */
  get isPageHostConnected(): boolean {
    const serverId = this.serverId
    return this.flow === 'host' && !!serverId && serversStore.readinessFor(serverId).readiness === 'ready'
  }

  get pageHostName(): string {
    return serversStore.hostFor(this.serverId)?.label ?? pageHostStore.target?.name ?? 'this server'
  }

  get footer(): Footer {
    const landing = this.landingProjectPath
    const embeddedTarget = hostOnboardingStore.isEmbedded ? hostOnboardingStore.pairingTarget : null
    return footerFor(this.open, {
      choice: this.choice,
      machineNoun: this.machineNoun,
      signingIn: this.signingIn,
      signedIn: accountStore.isSignedIn,
      readyAgents: this.readyAgents,
      pendingAgent: this.pendingAgent,
      checkedProjects: this.checkedProjects.size,
      landingProject: landing ? folderName(landing) : null,
      isAddingComputer: this.isAddingComputer,
      linkedHostLabel: this.isAddingComputer && cloud.linkCodeState === 'used' ? (cloud.chosenHost?.label ?? cloud.linkOpenedOn) : null,
      hasUsableHosts: this.hasUsableHosts,
      chosenHostLabel: cloud.chosenHost?.label ?? null,
      cloudOffered: this.machineTargets.cloud,
      hasCloudHost: !!cloud.choices.cloudHost,
      pageHost: {
        name: this.pageHostName,
        isConnected: this.isPageHostConnected,
        pairing: embeddedTarget ? hostOnboardingStore.pairingView : null,
        pairingName: embeddedTarget?.name ?? null,
        lookupError: !!pageHostStore.error,
      },
      linkPhase: linkComputerStore.phase,
      githubConnected: !!cloud.account?.github,
      repositoryName: cloud.firstChosenRepositoryKey ? repositoryName(cloud.firstChosenRepositoryKey) : null,
      isBusy: this.isBusy || !!cloud.repositoryPreparation,
    })
  }

  // ── Starting ──────────────────────────────────────────────────────────────

  start(options: { alreadyOnboarded?: boolean } = {}): void {
    this.flow = linkComputerStore.request ? 'link' : cloudAccount() ? 'cloud' : accountStore.isAvailable ? 'desktop' : 'host'
    this.alreadyOnboarded = options.alreadyOnboarded === true
    this.choice = 'account'
    this.isAddingComputer = false
    this.cloudHostDefaultName = generateMachineName({ avoid: serversStore.servers.map((server) => server.label) })
    this.done.clear()
    this.folded.clear()
    this.signInError = null
    this.busyStep = null
    this.showsIntro = false
    this.checkedProjects.clear()
    this.otherFolders = []
    this.hasSeededProjects = false
    if (this.flow === 'desktop') accountStore.start()
    // The page's server asks for a code: its pairing runs in the host step (decision 13).
    if (this.flow === 'host') void pageHostStore.startPairing()
    // Reopened from a "Get started" item: that step opens, the ones before it count as done.
    const reopenedAt = this.flow === 'cloud' ? cloud.reopenedAt : null
    if (reopenedAt) {
      // The Agents step signs in on a machine: the one the account would land on.
      cloud.chooseDefaultHost()
      for (const step of this.steps.slice(0, this.steps.indexOf(reopenedAt))) this.done.add(step)
      this.open = reopenedAt
      return
    }
    this.showsIntro = playsIntro(this.flow, {
      isReopened: reopenedAt !== null,
      prefersReducedMotion: prefersReducedMotion(),
    })
    // The facts that fold a step are read now, so a later step usually finds them answered.
    if (this.flow === 'cloud') cloud.refreshGetStarted()
    else if (this.serverId) {
      void this.setup.refreshReadiness()
      void agentHistoryStore.load(this.serverId)
    }
    this.openNextStep()
  }

  endIntro(): void {
    this.showsIntro = false
  }

  // ── Moving through the timeline ─────────────────────────────────────────────

  /** Marks the step done and opens the next one. The end of a desktop flow finishes it. */
  private complete(step: OnboardingStep): OnboardingEnd {
    this.done.add(step)
    this.folded.delete(step)
    this.openNextStep()
    return this.open === null && this.flow !== 'cloud' ? 'finish' : 'stay'
  }

  /** Opens the first step not done; a step with nothing left to do folds as done on the way. */
  private openNextStep(): void {
    const facts = this.alreadyDoneFacts
    let next = nextOpenStep(this.steps, this.done)
    while (next && isAlreadyDone(next, facts)) {
      // Like Skip: the person lands on the machine the account already has.
      if (next === 'machine') cloud.chooseDefaultHost()
      this.done.add(next)
      this.folded.add(next)
      next = nextOpenStep(this.steps, this.done)
    }
    this.open = next
  }

  private get alreadyDoneFacts(): AlreadyDoneFacts {
    const cloudFacts = cloud.getStartedFacts
    return {
      flow: this.flow,
      isSignedIn: accountStore.isSignedIn,
      hasEveryHostAgent: this.flow !== 'cloud' && SETUP_PROVIDERS.every(({ id }) => this.isAgentReady(id)),
      hasMachineAgent: this.flow === 'cloud' && SETUP_PROVIDERS.some(({ id }) => this.isAgentReady(id)),
      history: agentHistoryStore.serverId === this.serverId ? agentHistoryStore.projects : null,
      now: Date.now(),
      hasPageHost: this.isPageHostConnected,
      hasCloudProject: cloudFacts.githubConnected === true && cloudFacts.hasProject === true,
    }
  }

  /** Edit or Change on a folded step opens it again; the steps after it keep what they had. */
  edit(step: OnboardingStep): void {
    if (this.signingIn || this.isBusy) return
    this.open = step
  }

  chooseSetup(choice: SetupChoice): void {
    this.choice = choice
    this.signInError = null
  }

  /** "Use This Mac only instead": leaves the browser sign-in and keeps the setup here. */
  useThisMacOnly(): void {
    if (this.signingIn) accountStore.cancelSignIn()
    this.choice = 'local'
    this.signInError = null
    this.complete('setup')
  }

  /** The open step's one primary action, which Enter also runs. */
  async primary(workspace: Pick<WorkspaceContext, 'opening'>): Promise<OnboardingEnd> {
    const step = this.open
    if (this.isBusy || !this.footer.primaryEnabled) return 'stay'
    if (step === null) return 'finish'
    this.busyStep = step
    try {
      return await this.runPrimary(step, workspace)
    } finally {
      if (this.busyStep === step) this.busyStep = null
    }
  }

  private async runPrimary(step: OnboardingStep, workspace: Pick<WorkspaceContext, 'opening'>): Promise<OnboardingEnd> {
    switch (step) {
      case 'setup':
        if (this.choice === 'account' && !accountStore.isSignedIn) return this.signIn()
        return this.complete('setup')
      case 'projects':
        this.addCheckedProjects()
        return this.complete('projects')
      case 'machine':
        return this.continueWithMachine()
      case 'account':
        // The account's hosts are at Solus Cloud (decision 13): navigate there without marking this host's onboarding done.
        if (this.choice === 'account') {
          if (globalThis.location) globalThis.location.assign(DEFAULT_CLOUD_ORIGIN)
          else void localApi.openExternal(DEFAULT_CLOUD_ORIGIN)
          return 'stay'
        }
        return this.complete('account')
      case 'host':
        return this.continueWithHost()
      case 'link':
        return (await linkComputerStore.link()) ? this.complete('link') : 'stay'
      case 'code':
        return this.continueWithCode(workspace)
      default:
        return this.complete(step)
    }
  }

  private continueWithHost(): OnboardingEnd {
    // An embedded pairing panel (the page's host, or a nearby computer) owns the primary action.
    if (hostOnboardingStore.isEmbedded && hostOnboardingStore.pairingTarget) {
      hostOnboardingStore.submitCurrentPairingView()
      return 'stay'
    }
    if (!this.isPageHostConnected && pageHostStore.error) {
      void pageHostStore.startPairing()
      return 'stay'
    }
    if (!this.isPageHostConnected) return 'stay'
    pageHostStore.finish()
    this.isAddingComputer = false
    return this.complete('host')
  }

  private async continueWithCode(workspace: Pick<WorkspaceContext, 'opening'>): Promise<OnboardingEnd> {
    if (!cloud.account?.github) {
      openAccountConnections()
      return 'stay'
    }
    if (cloud.chosenRepositoryKeys.size === 0) return 'stay'
    if (!(await cloud.addChosenRepositories())) return 'stay'
    if (!(await cloud.prepareChosenRepositories(workspace))) return 'stay'
    return this.complete('code')
  }

  /** Called when the page's host finishes pairing on the host step: prefetch its facts and move straight to Agents. */
  onPageHostConnected(): OnboardingEnd {
    if (this.flow !== 'host' || this.open !== 'host' || !this.isPageHostConnected || this.isAddingComputer) return 'stay'
    pageHostStore.finish()
    if (this.serverId) {
      void this.setup.refreshReadiness()
      void agentHistoryStore.load(this.serverId)
    }
    return this.complete('host')
  }

  /** Skip, which Escape also runs. On step 1 it keeps everything on this machine. */
  skip(): OnboardingEnd {
    const step = this.open
    if (step === null) return 'finish'
    if (!this.canSkip) return 'stay'
    const effect = skipEffect(step)
    if (effect === 'choose-local' && step === 'account') {
      this.choice = 'local'
      return this.complete('account')
    }
    if (effect === 'choose-local') {
      this.useThisMacOnly()
      return 'stay'
    }
    // Cancel on the link page: nothing links, and first-run onboarding is not marked done (decision 12).
    if (effect === 'cancel') {
      linkComputerStore.close()
      return 'dismiss'
    }
    if (step === 'host') {
      // Cancelling a nearby-host pair returns to Add a computer instead of leaving the step.
      if (this.isPageHostConnected && hostOnboardingStore.isEmbedded && hostOnboardingStore.pairingTarget) {
        hostOnboardingStore.close()
        return 'stay'
      }
      if (hostOnboardingStore.isEmbedded) hostOnboardingStore.close()
      this.isAddingComputer = false
      // Without a connected host, Agents and Projects have nothing to inspect.
      if (!this.isPageHostConnected) return 'finish'
    }
    // "Or start with an empty project": the cloud flow goes on to Agents without a repository.
    if (step === 'code') cloud.chosenRepositoryKeys.clear()
    // Skipped projects are not added, so the workspace does not open in one.
    if (step === 'projects') this.checkedProjects.clear()
    // Without a choice, the machine the person lands on is the default one.
    if (step === 'machine') {
      if (this.isAddingComputer) this.closeAddComputer()
      cloud.chooseDefaultHost()
    }
    return this.complete(step)
  }

  private async signIn(): Promise<OnboardingEnd> {
    this.signInError = null
    const ended = await accountStore.signIn()
    // "Use This Mac only instead" already moved on.
    if (this.choice !== 'account' || this.open !== 'setup') return 'stay'
    if (ended === 'approved') return this.complete('setup')
    if (ended === 'denied') this.signInError = 'The sign-in was declined in the browser. Try again, or use This Mac only.'
    else if (ended === 'error') this.signInError = 'Solus could not finish the sign-in. Try again, or use This Mac only.'
    return 'stay'
  }

  /** Opens the browser sign-in page again, for a window that closed or never came up. */
  reopenSignInPage(): void {
    const state = accountStore.state
    if (state.kind === 'signing-in') void localApi.openExternal(state.authorizeUrl)
  }

  // ── Projects ──────────────────────────────────────────────────────────────

  /** Reads the host's agent history, and checks the recent folders the first time it answers. */
  async loadProjects(): Promise<void> {
    await agentHistoryStore.load(this.serverId)
    const projects = agentHistoryStore.projects
    if (!projects || this.hasSeededProjects) return
    this.hasSeededProjects = true
    for (const path of defaultCheckedProjects(projects, Date.now())) this.checkedProjects.add(path)
  }

  toggleProject(path: string): void {
    if (this.checkedProjects.has(path)) this.checkedProjects.delete(path)
    else this.checkedProjects.add(path)
  }

  /** "Open another folder": listed and checked. */
  addOtherFolder(path: string): void {
    if (!this.otherFolders.includes(path)) this.otherFolders.push(path)
    this.checkedProjects.add(path)
  }

  private addCheckedProjects(): void {
    const serverId = this.serverId
    if (!serverId) return
    const known = new Set((agentHistoryStore.projects ?? []).filter((project) => project.isProject).map((project) => project.path))
    const api = serverConnections.apiFor(serverId)
    for (const path of this.checkedProjects) {
      if (!known.has(path)) projectsStore.addProject(serverId, api, path)
    }
  }

  // ── Cloud: where the agents run ─────────────────────────────────────────────

  /**
   * Step 1 goes on at once (decision 1): a chosen host that is not ready is started or
   * dialed, a new cloud host starts, and a computer being added keeps linking while the
   * folded line says where it is (decision 11).
   */
  private async continueWithMachine(): Promise<OnboardingEnd> {
    if (this.isAddingComputer) {
      this.isAddingComputer = false
      const host = cloud.chosenHost
      if (host && host.readiness !== 'ready') void cloud.reachHost(host.id)
      return this.complete('machine')
    }
    if (this.hasUsableHosts) {
      const host = cloud.chosenHost
      if (!host) return 'stay'
      if (host.readiness !== 'ready') void cloud.reachHost(host.id)
      return this.complete('machine')
    }
    if (cloud.choices.cloudHost) {
      cloud.choose(cloud.choices.cloudHost.id)
      if (cloud.choices.cloudHost.readiness !== 'ready') void cloud.reachHost(cloud.choices.cloudHost.id)
      return this.complete('machine')
    }
    if (!this.machineTargets.cloud) return 'stay'
    void this.createCloudHost()
    return this.complete('machine')
  }

  /** "Install Solus on it →": the step shows Add a computer in place of its hosts. */
  openAddComputer(): void {
    this.isAddingComputer = true
  }

  closeAddComputer(): void {
    this.isAddingComputer = false
    if (this.flow === 'cloud' && cloud.linkCodeState !== 'used') cloud.cancelLinkCode()
    if (hostOnboardingStore.isEmbedded) hostOnboardingStore.close()
  }

  /** What cloud step 1 may offer: the organization's cloud host, and adding a computer of one's own. */
  get machineTargets(): MachineTargets {
    return machineTargets(cloud.choices, cloud.organization, cloud.managedHostCatalog)
  }

  private async createCloudHost(): Promise<void> {
    const catalog = cloud.managedHostCatalog
    const size = catalog?.sizes.find((entry) => entry.id === this.sizeId) ?? defaultSize(catalog)
    const request = newCloudHostRequest(
      { name: this.cloudHostDefaultName, size, idleTimeoutMinutes: this.idleTimeoutMinutes },
      { defaultName: this.cloudHostDefaultName, avoid: serversStore.servers.map((server) => server.label) },
    )
    if (!request.ok) return
    await cloud.createCloudHost({ label: request.label, spec: request.spec })
    const created = cloud.chosenHost
    if (created && created.readiness !== 'ready') await cloud.reachHost(created.id)
  }
}

function folderName(path: string): string {
  return path.split('/').filter(Boolean).at(-1) ?? path
}

function prefersReducedMotion(): boolean {
  return globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true
}

/** GitHub and the other connections belong to the account; its Connections page opens in a new tab. */
export function openAccountConnections(): void {
  const url = cloudAccount()?.connectionsUrl
  if (url) void localApi.openExternal(url)
}

export const onboardingStore = new OnboardingStore()
