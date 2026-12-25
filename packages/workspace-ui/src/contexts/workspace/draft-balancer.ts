import { checkBalancedHost } from '@solus/client-core/host-balance'
import { checkoutWithProvider } from '@solus/client-core/provider-checkout'
import { serverConnections } from '@solus/client-core/server-connections'
import type { PersonalSettings } from '@solus/contracts/settings'
import type { Place, RunConfig, RunLocation } from '@solus/contracts/types'
import { balanceCandidates, type BalanceCandidate } from '../../components/servers/lib/run-on-balance'
import { serversStore } from '../connections/servers.store.svelte'
import { foldersStore } from '../projects/folders.store.svelte'
import { hosts } from '../hosts/hosts.svelte'
import { checkoutRoot, openFolder, projectHome, runHost } from './run-location'
import type { SessionDraft } from './session-draft.svelte'


type BalanceSettings = Pick<PersonalSettings, 'hostBalancing' | 'activeAgent'>

export function sameStart(previous: RunLocation, next: RunLocation): boolean {
  const before = previous.checkout
  const after = next.checkout
  if (before.kind !== 'folder' || after.kind !== 'folder') return before === after
  const filled = (known: string | null | undefined, answer: string | null | undefined) => !known || known === answer
  return before.serverId === after.serverId
    && before.path === after.path
    && !before.newWorktree === !after.newWorktree
    && filled(before.git?.worktreePath, after.git?.worktreePath)
    && filled(before.git?.branch, after.git?.branch)
    && filled(before.newWorktree?.baseBranch, after.newWorktree?.baseBranch)
}

function projectCheckouts(run: RunConfig) {
  const home = projectHome(run)
  return home && home.path !== '~' ? foldersStore.checkoutsOf(foldersStore.projectKeyFor(home.serverId, home.path)) : []
}

export function draftBalanceCandidates(settings: BalanceSettings, run: RunConfig): BalanceCandidate[] {
  if (!settings.hostBalancing.enabled) return []
  const agentId = run.provider ?? settings.activeAgent
  return balanceCandidates({
    run,
    servers: serversStore.executionServers,
    checkouts: projectCheckouts(run),
    balancing: settings.hostBalancing,
    runsAgent: (serverId) => {
      const agents = serverConnections.connectionFor(serverId)?.facts.value('machine')?.agents
      return !agents || agents.some((agent) => agent.id === agentId && agent.available !== false)
    },
  })
}

function providerFallbackTargets(settings: BalanceSettings, run: RunConfig): { hostId: string; path: string }[] {
  const current = runHost(run)
  const checkouts = projectCheckouts(run)
  const recency = (serverId: string) => {
    const index = checkouts.findIndex((checkout) => checkout.serverId === serverId)
    return index < 0 ? checkouts.length : index
  }
  const others = balanceCandidates({ run, servers: serversStore.executionServers, checkouts, balancing: settings.hostBalancing, runsAgent: () => true })
    .filter((candidate) => candidate.serverId !== current)
    .sort((a, b) => recency(a.serverId) - recency(b.serverId))
  return [
    { hostId: current, path: checkoutRoot(run) ?? '' },
    ...others.map((candidate) => ({ hostId: candidate.serverId, path: candidate.path })),
  ]
}

export class DraftBalancer {
  private readonly checks = new WeakMap<SessionDraft, symbol>()
  private readonly placed = new WeakMap<SessionDraft, RunLocation>()

  constructor(
    private readonly settings: BalanceSettings,
    private readonly drafts: ReadonlyMap<string, SessionDraft>,
    private readonly useAvailableProvider: (draft: SessionDraft) => void,
  ) {}

  /** Moves an untouched new draft off a host that runs no provider, to a checkout of the same project that does. */
  async useProviderHost(draft: SessionDraft): Promise<void> {
    const from = draft.run.location
    const targets = providerFallbackTargets(this.settings, draft.run)
    const chosen = await checkoutWithProvider(targets, (hostId) => hosts.get(hostId).when('machine').then((machine) => machine.agents))
    if (!chosen || chosen === targets[0] || this.drafts.get(draft.id) !== draft || draft.balance) return
    if (!draft.isEmpty || !sameStart(from, draft.run.location)) return
    draft.moveTo(openFolder(draft.run.location, { serverId: chosen.hostId, path: chosen.path }))
    this.useAvailableProvider(draft)
  }

  async check(draft: SessionDraft, from?: RunLocation): Promise<void> {
    const requested = !from
    this.placed.set(draft, from ?? draft.run.location)
    const candidates = draftBalanceCandidates(this.settings, draft.run)
    if (!candidates.length || (candidates.length === 1 && candidates[0].serverId === runHost(draft.run))) {
      this.checks.delete(draft)
      draft.balance = null
      return
    }
    const check = Symbol('balance')
    this.checks.set(draft, check)
    draft.balance = 'checking'
    const hostId = await checkBalancedHost(candidates.map(({ serverId, preference }) => ({
      hostId: serverId,
      preference,
      read: () => serverConnections.apiFor(serverId).hostResources(),
    })))
    if (this.checks.get(draft) !== check || this.drafts.get(draft.id) !== draft) return
    this.checks.delete(draft)
    const chosen = draftBalanceCandidates(this.settings, draft.run).find(candidate => candidate.serverId === hostId)
    draft.balance = this.apply(draft, chosen, requested)
  }

  private apply(draft: SessionDraft, chosen: BalanceCandidate | undefined, requested: boolean): SessionDraft['balance'] {
    if (!chosen) return 'unavailable'
    const moves = chosen.serverId !== runHost(draft.run)
    if (moves && !requested && !draft.isEmpty) return null
    if (moves && draft.prompt.attachments.length > 0) return 'unavailable'
    if (moves || requested) {
      draft.balance = null
      draft.moveTo(openFolder(draft.run.location, { serverId: chosen.serverId, path: chosen.path }))
      this.placed.set(draft, draft.run.location)
    }
    return 'chosen'
  }

  async afterMove(draft: SessionDraft): Promise<void> {
    const previous = this.placed.get(draft)
    if (!previous) return
    if (sameStart(previous, draft.run.location)) {
      this.placed.set(draft, draft.run.location)
      return
    }
    this.checks.delete(draft)
    const projectKey = (place: Place | null): string | null => place && foldersStore.projectKeyFor(place.serverId, place.path)
    if (projectKey(previous.project) !== projectKey(projectHome(draft.run))) await this.check(draft, draft.run.location)
    else draft.balance = null
  }
}
