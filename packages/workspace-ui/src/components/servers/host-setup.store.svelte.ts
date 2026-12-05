import { serverConnections } from '@solus/client-core/server-connections'
import type { SolusAPI } from '@solus/contracts/host-api'
import type { ProviderUpdateOperation } from '@solus/contracts/host-update-types'
import type {
  DeviceCodePrompt,
  GitCommitIdentity,
  HostReadiness,
  SetupAgent,
  SetupLogEvent,
} from '@solus/contracts/types'
import type { ServerItem } from '../../contexts'
import { SeatConnectCancelled, seatsStore } from '../../contexts/seats/seats.store.svelte'
import {
  hostOnboardingSteps,
  providerSetupActions,
  type OnboardingStep,
  type OnboardingStepId,
  type ProviderSetupAction,
  seatProviderFor,
} from './lib/host-onboarding'
import { hostProviderContext, messageFor } from './lib/setup-rpc'

const LOG_LIMIT = 300

type ResolveApi = (serverId: string) => SolusAPI

export type SetupActionId = OnboardingStepId | 'git' | 'identity'

export class HostSetupSession {
  readinessLoading = $state(false)
  readinessError = $state<string | null>(null)
  runningStep = $state<SetupActionId | null>(null)
  providerStages = $state<Record<SetupAgent, ProviderSetupAction | null>>({
    claude: null,
    codex: null,
    agy: null,
  })
  stepError = $state<{ step: SetupActionId; message: string; provider?: SetupAgent } | null>(null)
  lastCheckedAt = $state<number | null>(null)
  logLines = $state<string[]>([])

  deviceCode = $state<DeviceCodePrompt | null>(null)

  private holders = 0
  private unsubscribes: Array<() => void> = []

  constructor(
    readonly serverId: string,
    private readonly store: HostSetupStore,
  ) {}

  get readiness(): HostReadiness | null {
    return this.store.readinessByHost[this.serverId] ?? null
  }

  get steps(): OnboardingStep[] {
    return hostOnboardingSteps({ readiness: this.readiness })
  }

  get canInstallGh(): boolean {
    return this.readiness?.installGh?.autoRunnable === true
  }

  verificationFor(provider: SetupAgent) {
    return seatsStore.verificationFor(this.serverId, seatProviderFor(provider))
  }

  retain(): void {
    if (this.holders++ > 0) return
    const events = serverConnections.eventsFor(this.serverId)
    this.unsubscribes = [
      events.subscribe('setup.logAppended', (event: SetupLogEvent) => {
        this.logLines.push(event.line)
        if (this.logLines.length > LOG_LIMIT) this.logLines.splice(0, this.logLines.length - LOG_LIMIT)
      }),
      events.subscribe('provider.deviceCodeReceived', (prompt: DeviceCodePrompt) => {
        this.deviceCode = prompt
      }),
    ]
  }

  release(): void {
    this.holders = Math.max(0, this.holders - 1)
    if (this.holders > 0) return
    for (const unsubscribe of this.unsubscribes) unsubscribe()
    this.unsubscribes = []
  }

  async refreshReadiness(): Promise<void> {
    this.readinessLoading = true
    this.readinessError = null
    try {
      await this.store.refreshHost(this.serverId)
    } catch (err) {
      this.readinessError = messageFor(err)
    } finally {
      this.readinessLoading = false
      this.lastCheckedAt = Date.now()
    }
  }

  async connectGithub(): Promise<void> {
    await this.run('github', async (api) => {
      try {
        await api.providerConnect(hostProviderContext())
      } finally {
        this.deviceCode = null
      }
    })
    await this.runAutomaticSteps()
  }

  async cancelGithubConnect(): Promise<void> {
    if (this.runningStep !== 'github') return
    this.deviceCode = null
    await this.store
      .resolveApi(this.serverId)
      .providerCancelConnect(hostProviderContext())
      .catch(() => {})
  }

  async installCredentialHelper(): Promise<void> {
    await this.run('credential-helper', (api) => api.setupInstallGitCredentialHelper())
  }

  async installGh(): Promise<void> {
    if (!this.canInstallGh) {
      const command = this.readiness?.installGh?.display
      this.stepError = {
        step: 'gh-cli',
        message: command
          ? `Run this on the host, then re-scan: ${command}`
          : 'Update Solus on this host, or install the GitHub CLI manually, then re-scan.',
      }
      return
    }
    await this.run('gh-cli', (api) => api.setupInstallGh())
  }

  async authorizeGhCli(): Promise<void> {
    await this.run('gh-auth', (api) => api.setupAuthorizeGhCli())
  }

  async addProvider(provider: SetupAgent, opts?: { force?: boolean }): Promise<void> {
    if (this.providerStages[provider]) return
    try {
      const state = this.readiness?.agents?.[provider] ?? { installed: false, signedIn: false }
      for (const action of providerSetupActions(state, opts)) {
        this.providerStages[provider] = action
        const succeeded =
          action === 'install'
            ? await this.run('providers', (api) => api.setupInstallAgentCli({ agent: provider }), provider)
            : await this.run('providers', () => seatsStore.connectAndWait(this.serverId, seatProviderFor(provider)), provider)
        if (!succeeded) return
      }
    } finally {
      this.providerStages[provider] = null
    }
  }

  async installProviderUpdate(provider: SetupAgent, installation?: 'native'): Promise<string | ProviderUpdateOperation | null> {
    if (this.providerStages[provider]) return 'An update is already running.'
    this.retain()
    this.providerStages[provider] = 'install'
    try {
      let failure: string | undefined
      let operation: ProviderUpdateOperation | undefined
      const succeeded = await this.run('providers', (api) => api.setupInstallAgentCli({ agent: provider, installation }).then((result) => {
        operation = result.providerUpdate
        return result
      }).catch((err) => {
        failure = messageFor(err)
        throw err
      }), provider)
      return succeeded ? operation ?? null : failure ?? 'The update did not finish.'
    } finally {
      this.providerStages[provider] = null
      this.release()
    }
  }

  async selectProviderInstallation(provider: SetupAgent, installation: 'native' | 'existing'): Promise<void> {
    if (this.providerStages[provider]) return
    this.providerStages[provider] = 'install'
    this.retain()
    try {
      await this.run('providers', (api) => api.setupInstallAgentCli({ agent: provider, installation }), provider)
    } finally {
      this.providerStages[provider] = null
      this.release()
    }
  }

  async submitAgentSignInCode(provider: SetupAgent, code: string): Promise<void> {
    this.stepError = null
    try {
      await seatsStore.submitCode(this.serverId, seatProviderFor(provider), code)
    } catch (err) {
      this.stepError = { step: 'providers', message: messageFor(err), provider }
      throw err
    }
  }

  async cancelAgentSignIn(provider: SetupAgent): Promise<void> {
    await seatsStore.cancel(this.serverId, seatProviderFor(provider))
  }

  async runStep(id: OnboardingStepId): Promise<void> {
    switch (id) {
      case 'github':
        await this.connectGithub()
        return
      case 'credential-helper':
        await this.installCredentialHelper()
        return
      case 'gh-cli':
        await this.installGh()
        return
      case 'gh-auth':
        await this.authorizeGhCli()
    }
  }

  async runAutomaticSteps(): Promise<void> {
    const order = this.steps.map((step) => step.id)
    for (const id of order) {
      const step = this.steps.find((candidate) => candidate.id === id)!
      if (step.done || step.blockedBy || !step.automatic) continue
      if (step.id === 'gh-cli' && !this.canInstallGh) continue
      await this.runStep(step.id)
    }
  }

  async installGit(): Promise<void> {
    await this.run('git', (api) => api.setupInstallGit())
  }

  async setGitIdentity(identity: GitCommitIdentity): Promise<void> {
    await this.run('identity', (api) => api.setupSetGitIdentity(identity))
  }

  private async run(
    step: SetupActionId,
    action: (api: SolusAPI) => Promise<Parameters<typeof String>[0]>,
    provider?: SetupAgent,
  ): Promise<boolean> {
    if (!provider && this.runningStep) return false
    if (!provider) this.runningStep = step
    this.stepError = null
    this.logLines = []
    try {
      await action(this.store.resolveApi(this.serverId))
      return true
    } catch (err) {
      if (err instanceof SeatConnectCancelled) return false
      this.stepError = { step, message: messageFor(err) }
      if (provider) this.stepError.provider = provider
      return false
    } finally {
      if (!provider) this.runningStep = null
      await this.refreshReadiness()
    }
  }
}

class HostSetupStore {
  readinessByHost = $state<Record<string, HostReadiness>>({})

  private readonly sessions = new Map<string, HostSetupSession>()

  constructor(readonly resolveApi: ResolveApi = (serverId) => serverConnections.apiFor(serverId)) {}

  sessionFor(serverId: string): HostSetupSession {
    let session = this.sessions.get(serverId)
    if (!session) {
      session = new HostSetupSession(serverId, this)
      this.sessions.set(serverId, session)
    }
    return session
  }

  stepsFor(serverId: string): OnboardingStep[] {
    return hostOnboardingSteps({ readiness: this.readinessByHost[serverId] ?? null })
  }

  hasProbed(serverId: string): boolean {
    return this.readinessByHost[serverId] !== undefined
  }

  async probeUnprobedOnline(servers: ServerItem[]): Promise<void> {
    await Promise.all(
      servers
        .filter((server) => server.readiness === 'ready' && !this.hasProbed(server.id))
        .map((server) => this.probeHost(server.id)),
    )
  }

  async refreshHost(serverId: string): Promise<void> {
    this.readinessByHost[serverId] = await this.resolveApi(serverId).setupHostReadiness()
  }

  async probeHost(serverId: string): Promise<void> {
    try {
      await this.refreshHost(serverId)
    } catch {
    }
  }
}


export const hostSetupStore = new HostSetupStore()
