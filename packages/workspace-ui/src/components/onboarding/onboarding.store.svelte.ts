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
import { pageHostStore } from './page-host.store.svelte'
import { agentHistoryStore } from './agent-history.store.svelte'
import { cloudOnboardingStore as cloud } from './cloud-onboarding.store.svelte'
import { DEFAULT_MANAGED_HOST_IDLE_TIMEOUT_MINUTES } from '@solus/contracts/uplink'
import { generateMachineName } from '@solus/contracts/machine-name'
import { cloudHostStartSteps, defaultSize, machineStepProgress, offersCloudMachine, newCloudHostRequest, reachability, usableHostGroups, type HostStartStep } from './lib/cloud-compute'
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

export type OnboardingEnd = 'stay' | 'finish'

class OnboardingStore {
  flow = $state<OnboardingFlow>('host')
  alreadyOnboarded = $state(false)
  choice = $state<SetupChoice>('account')
  open = $state<OnboardingStep | null>(null)
  readonly done = new SvelteSet<OnboardingStep>()
  showsIntro = $state(false)
  private busyStep = $state<OnboardingStep | null>(null)
  signInError = $state<string | null>(null)

  readonly checkedProjects = new SvelteSet<string>()
  otherFolders = $state<string[]>([])
  private hasSeededProjects = false
  readonly folded = new SvelteSet<OnboardingStep>()

  isAddingComputer = $state(false)
  sizeId = $state<string | null>(null)
  idleTimeoutMinutes = $state<number>(DEFAULT_MANAGED_HOST_IDLE_TIMEOUT_MINUTES)
  cloudHostDefaultName = $state(generateMachineName())

  get serverId(): string {
    if (this.flow === 'cloud') return cloud.chosenServerId ?? ''
    return serverConnections.runOnHostId() ?? serversStore.activeServerId ?? ''
  }

  get setup(): HostSetupSession {
    return hostSetupStore.sessionFor(this.serverId)
  }

  get isBusy(): boolean {
    return this.busyStep !== null && this.busyStep === this.open
  }

  get canSkip(): boolean {
    if (this.footer.secondary === null || this.footer.secondary === 'invite') return false
    return !this.isBusy || this.signingIn || !!cloud.repositoryPreparation
  }

  get steps(): OnboardingStep[] {
    return stepsFor(this.flow)
  }

  get signingIn(): boolean {
    return this.flow === 'desktop' && accountStore.state.kind === 'signing-in'
  }

  get isReady(): boolean {
    return this.flow === 'cloud' && this.open === null
  }

  private get machineProgress(): 'working' | 'failed' | 'settled' {
    if (this.flow !== 'cloud') return 'settled'
    return machineStepProgress({
      host: cloud.chosenHost,
      isBusy: !!cloud.hostBusy,
      hasError: !!cloud.hostError,
    })
  }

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

  get working(): ReadonlySet<OnboardingStep> {
    return new Set<OnboardingStep>(this.machineProgress === 'working' ? ['machine'] : [])
  }

  get failed(): ReadonlySet<OnboardingStep> {
    return new Set<OnboardingStep>(this.machineProgress === 'failed' ? ['machine'] : [])
  }

  get timeline(): TimelineEntry[] {
    return timeline({ steps: this.steps, open: this.open, done: this.done, working: this.working, failed: this.failed, signingIn: this.signingIn })
  }

  get progress(): string {
    return progressLine(this.steps, this.open)
  }

  get readyAgents(): number {
    return SETUP_PROVIDERS.filter(({ id }) => this.isAgentReady(id)).length
  }

  get pendingAgent(): string | null {
    return SETUP_PROVIDERS.find(({ id }) => this.setup.verificationFor(id))?.label ?? null
  }

  get landingProjectPath(): string | null {
    const history = (agentHistoryStore.projects ?? []).map((project) => project.path)
    return [...history, ...this.otherFolders].find((path) => this.checkedProjects.has(path)) ?? null
  }

  private get machineNoun(): string {
    if (this.flow === 'cloud') return 'host'
    const isDesktop = this.flow === 'desktop'
    return isDesktop && localApi.getPlatform() === 'darwin' ? 'Mac' : 'computer'
  }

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

  get agentsWait(): string | null {
    if (this.flow !== 'cloud') return null
    return agentsHostWait(cloud.chosenHost, this.machineProgress === 'failed')
  }

  private get machineSummary(): string {
    const error = cloud.hostError
    if (error) return error
    if (cloud.hostBusy === 'creating') return 'Starting in the background · about a minute'
    const host = cloud.chosenHost
    if (!host) return 'Not set up yet'
    if (host.readiness === 'ready') return host.label
    if (this.machineProgress === 'failed') return `${host.label} · ${reachability(host)}`
    return host.uplink?.kind === 'cloud' ? 'Starting in the background · about a minute' : host.label
  }

  get hasUsableHosts(): boolean {
    return usableHostGroups(cloud.choices).length > 0
  }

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
      hasUsableHosts: this.hasUsableHosts,
      chosenHostLabel: cloud.chosenHost?.label ?? null,
      cloudOffered: this.offersCloudMachine,
      hasCloudHost: !!cloud.choices.cloudHost,
      pageHost: {
        name: this.pageHostName,
        isConnected: this.isPageHostConnected,
        pairing: embeddedTarget ? hostOnboardingStore.pairingView : null,
        pairingName: embeddedTarget?.name ?? null,
        lookupError: !!pageHostStore.error,
      },
      githubConnected: !!cloud.account?.github,
      repositoryName: cloud.firstChosenRepositoryKey ? repositoryName(cloud.firstChosenRepositoryKey) : null,
      isBusy: this.isBusy || !!cloud.repositoryPreparation,
    })
  }


  start(options: { alreadyOnboarded?: boolean } = {}): void {
    this.flow = cloudAccount() ? 'cloud' : accountStore.isAvailable ? 'desktop' : 'host'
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
    if (this.flow === 'host') void pageHostStore.startPairing()
    const reopenedAt = this.flow === 'cloud' ? cloud.reopenedAt : null
    if (reopenedAt) {
      cloud.chooseDefaultHost()
      for (const step of this.steps.slice(0, this.steps.indexOf(reopenedAt))) this.done.add(step)
      this.open = reopenedAt
      return
    }
    this.showsIntro = playsIntro(this.flow, {
      isReopened: reopenedAt !== null,
      prefersReducedMotion: prefersReducedMotion(),
    })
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


  private complete(step: OnboardingStep): OnboardingEnd {
    this.done.add(step)
    this.folded.delete(step)
    this.openNextStep()
    return this.open === null && this.flow !== 'cloud' ? 'finish' : 'stay'
  }

  private openNextStep(): void {
    const facts = this.alreadyDoneFacts
    let next = nextOpenStep(this.steps, this.done)
    while (next && isAlreadyDone(next, facts)) {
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

  edit(step: OnboardingStep): void {
    if (this.signingIn || this.isBusy) return
    this.open = step
  }

  chooseSetup(choice: SetupChoice): void {
    this.choice = choice
    this.signInError = null
  }

  useThisMacOnly(): void {
    if (this.signingIn) accountStore.cancelSignIn()
    this.choice = 'local'
    this.signInError = null
    this.complete('setup')
  }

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
        if (this.choice === 'account') {
          if (globalThis.location) globalThis.location.assign(DEFAULT_CLOUD_ORIGIN)
          else void localApi.openExternal(DEFAULT_CLOUD_ORIGIN)
          return 'stay'
        }
        return this.complete('account')
      case 'host':
        return this.continueWithHost()
      case 'code':
        return this.continueWithCode(workspace)
      default:
        return this.complete(step)
    }
  }

  private continueWithHost(): OnboardingEnd {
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

  onPageHostConnected(): OnboardingEnd {
    if (this.flow !== 'host' || this.open !== 'host' || !this.isPageHostConnected || this.isAddingComputer) return 'stay'
    pageHostStore.finish()
    if (this.serverId) {
      void this.setup.refreshReadiness()
      void agentHistoryStore.load(this.serverId)
    }
    return this.complete('host')
  }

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
    if (step === 'host') {
      if (this.isPageHostConnected && hostOnboardingStore.isEmbedded && hostOnboardingStore.pairingTarget) {
        hostOnboardingStore.close()
        return 'stay'
      }
      if (hostOnboardingStore.isEmbedded) hostOnboardingStore.close()
      this.isAddingComputer = false
      if (!this.isPageHostConnected) return 'finish'
    }
    if (step === 'code') cloud.chosenRepositoryKeys.clear()
    if (step === 'projects') this.checkedProjects.clear()
    if (step === 'machine') {
      cloud.chooseDefaultHost()
    }
    return this.complete(step)
  }

  private async signIn(): Promise<OnboardingEnd> {
    this.signInError = null
    const ended = await accountStore.signIn()
    if (this.choice !== 'account' || this.open !== 'setup') return 'stay'
    if (ended === 'approved') return this.complete('setup')
    if (ended === 'denied') this.signInError = 'The sign-in was declined in the browser. Try again, or use This Mac only.'
    else if (ended === 'error') this.signInError = 'Solus could not finish the sign-in. Try again, or use This Mac only.'
    return 'stay'
  }

  reopenSignInPage(): void {
    const state = accountStore.state
    if (state.kind === 'signing-in') void localApi.openExternal(state.authorizeUrl)
  }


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


  private async continueWithMachine(): Promise<OnboardingEnd> {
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
    if (!this.offersCloudMachine) return 'stay'
    void this.createCloudHost()
    return this.complete('machine')
  }

  openAddComputer(): void {
    this.isAddingComputer = true
  }

  closeAddComputer(): void {
    this.isAddingComputer = false
    if (hostOnboardingStore.isEmbedded) hostOnboardingStore.close()
  }

  get offersCloudMachine(): boolean {
    return offersCloudMachine(cloud.choices, cloud.organization, cloud.managedHostCatalog)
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

export function openAccountConnections(): void {
  const url = cloudAccount()?.connectionsUrl
  if (url) void localApi.openExternal(url)
}

export const onboardingStore = new OnboardingStore()
