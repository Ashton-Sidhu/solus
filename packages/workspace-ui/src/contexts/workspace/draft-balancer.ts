import { checkBalancedHost } from '@solus/client-core/host-balance'
import { serverConnections } from '@solus/client-core/server-connections'
import type { PersonalSettings } from '@solus/contracts/settings'
import type { Place, RunConfig, RunLocation } from '@solus/contracts/types'
import { balanceCandidates, type BalanceCandidate } from '../../components/servers/lib/run-on-balance'
import { serversStore } from '../connections/servers.store.svelte'
import { projectsStore } from '../projects/projects.store.svelte'
import { openFolder, projectHome, runHost } from './run-location'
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

export function draftBalanceCandidates(settings: BalanceSettings, run: RunConfig): BalanceCandidate[] {
  if (!settings.hostBalancing.enabled) return []
  const home = projectHome(run)
  const agentId = run.provider ?? settings.activeAgent
  return balanceCandidates({
    run,
    servers: serversStore.executionServers,
    checkouts: home && home.path !== '~' ? projectsStore.checkoutsOf(projectsStore.projectKeyFor(home.serverId, home.path)) : [],
    balancing: settings.hostBalancing,
    runsAgent: (serverId) => {
      const agents = serverConnections.connectionFor(serverId)?.facts.value('machine')?.agents
      return !agents || agents.some((agent) => agent.id === agentId && agent.available !== false)
    },
  })
}

export class DraftBalancer {
  private readonly checks = new WeakMap<SessionDraft, symbol>()
  private readonly placed = new WeakMap<SessionDraft, RunLocation>()

  constructor(
    private readonly settings: BalanceSettings,
    private readonly drafts: ReadonlyMap<string, SessionDraft>,
  ) {}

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
    const projectKey = (place: Place | null): string | null => place && projectsStore.projectKeyFor(place.serverId, place.path)
    if (projectKey(previous.project) !== projectKey(projectHome(draft.run))) await this.check(draft, draft.run.location)
    else draft.balance = null
  }
}
