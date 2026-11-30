// The candidate index behind `#`: plans, docs, pull requests, sessions, tasks,
// automations and hosts, normalized to one row shape.
//
// It lives apart from the autocomplete controller because it has nothing to do
// with editors or trigger text — the task page's link picker queries exactly the
// same six categories with no caret and no composer anywhere in sight. The
// controller owns the state machine; this owns what there is to reach.
import { planKey } from '@solus/contracts/types'
import type {
  Automation,
  PlanDescriptor,
  PlanReference,
  SessionMeta,
} from '@solus/contracts/types'
import type { PullRequest } from '@solus/contracts/providers'
import type { Issue, IssueLink } from '@solus/contracts/task-types'
import type { PlanStore, WorkspaceContext } from '../../../contexts'
import type { PrsStore } from '../../../contexts/prs/prs.store.svelte'
import { searchFolders } from '../../../lib/search-folders'
import { prReferencePrefix, type PrReferenceToken } from '../reference-tokens'
import { repositoryKeyOf } from '@solus/contracts/repository-key'
import { matchesOpenProjects } from '../../../lib/sessionUtils'
import { threadTime } from '../../../lib/relative-time'
import { triggerSummary } from '../../automations/lib/automation-format'
import type { FleetMachine } from '../../fleet/lib/fleet-model'
import { hostReferenceOf } from '../../fleet/lib/host-agent'
import { taskRef } from '../../tasks/lib/tasks-api'
import { GLYPH, KIND_NOUN, type RefKind } from './kinds'
import type { MenuItem } from './rows'
import { serverConnections } from '@solus/client-core/server-connections'
import { stampSessionMetas } from '@solus/client-core/session-meta'
import { sessionMetaFromRecord } from '@solus/contracts/session-record-meta'
import { stripInjectedContext } from '@solus/contracts/injected-context'
import { runHost } from '../../../contexts/workspace/run-location'
import { hostPathBaseName } from '@solus/contracts/host-path'

export function timestamp(value: string | number | undefined | null): number {
  if (value === undefined || value === null) return 0
  const parsed = Number.isFinite(value) ? Number(value) : Date.parse(String(value))
  return Number.isNaN(parsed) ? 0 : parsed
}

function freshness(value: string | number | undefined | null): string {
  const at = timestamp(value)
  return at ? threadTime(at, Date.now()) : ''
}

/** A task link stores its target's live status as free text. Only the three
 *  plan states mean anything to a plan chip; anything else reads as pending. */
function planRefStatus(status: string | undefined): PlanReference['status'] {
  return status === 'accepted' || status === 'rejected' ? status : 'pending'
}

/** A referenced session's chip label: its slug, else the first line of its
 *  first message, else a short id. */
export function sessionRefTitle(session: SessionMeta): string {
  const customTitle = session.customTitle?.trim()
  if (customTitle) return customTitle
  const slug = session.slug?.trim()
  if (slug) return slug
  const firstLine = sessionRefPreview(session).split('\n')[0]?.trim()
  if (firstLine) return firstLine
  return session.sessionId.slice(0, 8)
}

export function sessionRefPreview(session: SessionMeta): string {
  return session.firstMessage
    ? stripInjectedContext(session.firstMessage).replace(/\s+/g, ' ').trim()
    : ''
}

export function filterPlanAutocompleteDescriptors(
  descriptors: PlanDescriptor[],
  filter: string,
  projectRoots: string[],
): PlanDescriptor[] {
  const query = filter.toLowerCase()
  const scoped = descriptors.filter((descriptor) =>
    matchesOpenProjects(descriptor.cwd, projectRoots),
  )
  const matching = query
    ? scoped.filter((descriptor) => descriptor.title.toLowerCase().includes(query))
    : scoped
  return matching.sort((a, b) => b.timestamp - a.timestamp)
}

/** A host as a `#` row: how this client reaches it and whether it answers, and
 *  the host chip that accepting the row inserts. The chip does not say how
 *  many sessions the host runs. */
export function hostMenuItem(machine: FleetMachine): MenuItem {
  const host = hostReferenceOf(machine)
  return {
    id: `host:${machine.serverId}`,
    title: machine.label,
    meta: [host.route, host.state].filter(Boolean).join(' · '),
    when: '',
    icon: GLYPH.host,
    mono: false,
    monoMeta: false,
    refKind: 'host',
    kindNoun: KIND_NOUN.host,
    token: { kind: 'host', ...host },
  }
}

export interface ReferenceIndexDeps {
  session: WorkspaceContext
  pullRequests: PrsStore
  planStore: PlanStore
  workingDirectory: () => string | undefined
  /** Other folders of the composer on the same host: their plans are listed too. */
  otherFolders?: () => readonly string[]
  /** Tab whose server owns the session listing. Omit where there is no tab —
   *  the sessions category is then simply empty. */
  tabId?: () => string | undefined
  /** The hosts of this client. Omit where a host is not a thing to name: the
   *  task page's link picker. */
  hosts?: () => readonly FleetMachine[]
}

/** An open pull request, and the folder it was read from when that is not the working directory. */
interface PullRequestCandidate {
  pr: PullRequest
  folder?: string
}

/** How many sessions `#` lists: the newest by last activity. */
const SESSION_CANDIDATE_LIMIT = 200

export class ReferenceIndex {
  #prCandidates = $state<PullRequestCandidate[]>([])
  #sessionCandidates = $state<SessionMeta[]>([])
  /** The host is still reading its sessions into its index for the first
   *  time, so the sessions category is not complete yet. */
  sessionsIndexing = $state(false)
  #prLoadId = 0
  #sessionLoadId = 0

  constructor(private deps: ReferenceIndexDeps) {}

  planItems = $derived.by((): MenuItem[] => {
    const folders = searchFolders(this.deps.workingDirectory(), this.deps.otherFolders?.() ?? [])
    return filterPlanAutocompleteDescriptors(
      [...this.deps.planStore.cachedDescriptors],
      '',
      folders.length > 0 ? folders : this.deps.session.openProjectScopeRoots,
    ).map((descriptor) => ({
      id: `plan:${planKey(descriptor.sessionId, descriptor.planToolUseId)}`,
      title: descriptor.title,
      meta: descriptor.status,
      when: freshness(descriptor.timestamp),
      icon: GLYPH.plan,
      mono: false,
      monoMeta: false,
      refKind: 'plan' as const,
      kindNoun: KIND_NOUN.plan,
      token: {
        kind: 'plan',
        planId: planKey(descriptor.sessionId, descriptor.planToolUseId),
        sessionId: descriptor.sessionId,
        planToolUseId: descriptor.planToolUseId,
        title: descriptor.title,
        status: descriptor.status,
      },
    }))
  })

  docItems = $derived.by((): MenuItem[] =>
    Object.values(this.deps.session.worksStore.works)
      .sort((a, b) => timestamp(b.updatedAt) - timestamp(a.updatedAt))
      .map((work) => ({
        id: `doc:${work.id}`,
        title: work.title,
        meta: work.type,
        when: freshness(work.updatedAt),
        icon: GLYPH.file,
        mono: false,
        monoMeta: false,
        refKind: 'doc' as const,
        kindNoun: KIND_NOUN.doc,
        token: { kind: 'work', workId: work.id, title: work.title, type: work.type },
      })),
  )

  prItems = $derived.by((): MenuItem[] =>
    this.#prCandidates.map(({ pr, folder }) => {
      // A pull request of another folder names its repository and that folder,
      // so the chip reads `api#12` and opens there.
      const token: PrReferenceToken = {
        kind: 'pr',
        number: pr.number,
        title: pr.title,
        ...(folder && { repo: pr.baseRepo, cwd: folder }),
      }
      return {
        id: `pr:${repositoryKeyOf(pr.baseRepo)}#${pr.number}`,
        title: `${prReferencePrefix(token)} ${pr.title}`,
        meta: pr.draft ? `draft · ${pr.author}` : `${pr.state} · ${pr.author}`,
        when: freshness(pr.updatedAt),
        icon: GLYPH.pr,
        mono: false,
        monoMeta: false,
        refKind: 'pr' as const,
        kindNoun: KIND_NOUN.pr,
        token,
      }
    }),
  )

  sessionItems = $derived.by((): MenuItem[] => {
    // You can't reference your own conversation (matches send_session).
    const tabId = this.deps.tabId?.()
    const currentSessionId = tabId
      ? this.deps.session.sessionFor(tabId)?.agentSessionId
      : undefined
    return this.#sessionCandidates
      // An incomplete provider record cannot be targeted and would render as a
      // blank row because its short-id fallback is blank too.
      .filter(
        (session) =>
          session.sessionId.trim().length > 0 &&
          session.sessionId !== currentSessionId,
      )
      .map((session) => ({
        id: `session:${session.sessionId}`,
        title: sessionRefTitle(session),
        meta: hostPathBaseName(session.cwd),
        when: freshness(session.lastTimestamp),
        icon: GLYPH.session,
        mono: false,
        monoMeta: false,
        refKind: 'session' as const,
        kindNoun: KIND_NOUN.session,
        preview: sessionRefPreview(session),
        token: {
          kind: 'session',
          sessionId: session.sessionId,
          provider: session.provider,
          serverId: session.serverId,
          title: sessionRefTitle(session),
          cwd: session.cwd,
        },
      }))
  })

  taskItems = $derived.by((): MenuItem[] =>
    this.deps.session.issuesStore.tasks.map((task: Issue) => ({
      id: `task:${task.id}`,
      title: task.title,
      meta: task.state.name,
      when: freshness(task.updatedAt),
      icon: GLYPH.task,
      mono: false,
      monoMeta: false,
      refKind: 'task' as const,
      kindNoun: KIND_NOUN.task,
      token: { kind: 'task', taskId: task.id, title: task.title },
    })),
  )

  automationItems = $derived.by((): MenuItem[] =>
    this.deps.session.automationsStore.items
      .map((automation: Automation) => ({
        id: `automation:${automation.id}`,
        title: automation.name,
        meta: automation.enabled
          ? triggerSummary(automation.trigger)
          : `${triggerSummary(automation.trigger)} · paused`,
        when: freshness(automation.lastRunAt),
        icon: GLYPH.automation,
        mono: false,
        monoMeta: false,
        refKind: 'automation' as const,
        kindNoun: KIND_NOUN.automation,
        token: { kind: 'automation', automationId: automation.id, title: automation.name },
      })),
  )

  /** Every host of this client. */
  hostItems = $derived.by((): MenuItem[] => (this.deps.hosts?.() ?? []).map(hostMenuItem))

  /** The task this conversation is working on. A link records the durable Solus
   *  session id, so the provider-native id only answers for links written
   *  before that identity existed. */
  linkedTask = $derived.by((): Issue | null => {
    const tabId = this.deps.tabId?.()
    if (!tabId) return null
    const session = this.deps.session.sessionFor(tabId)
    if (!session) return null
    const { issuesStore } = this.deps.session
    return (
      issuesStore.taskForSession(session.id)
      ?? issuesStore.taskForSession(session.agentSessionId)
    )
  })

  /** The task's short name, so the band says whose context it is showing. */
  linkedTaskRef = $derived(this.linkedTask ? taskRef(this.linkedTask) : '')

  /** What the current task is linked to, in one band ahead of the categories.
   *  The work you are in has the shortest path to its own PR, docs and plans. */
  linkedItems = $derived.by((): MenuItem[] => {
    const task = this.linkedTask
    if (!task) return []
    const details = this.deps.session.issuesStore.get(task.id).details
    if (!details) return []
    return [...details.links]
      .sort((a, b) => b.linkedAt - a.linkedAt)
      .map((link) => this.#linkedItem(link))
      .filter((item): item is MenuItem => item !== null)
  })

  /** A link carries a link-time snapshot, so a row renders even when its target
   *  is remote (`pr`) or has since been deleted. */
  #linkedItem(link: IssueLink): MenuItem | null {
    const title = link.liveTitle || link.title
    const shared = {
      title,
      meta: link.liveStatus ?? '',
      when: freshness(link.linkedAt),
      mono: false,
      monoMeta: false,
    }
    switch (link.kind) {
      case 'work': {
        const work = this.deps.session.worksStore.works[link.targetKey]
        return {
          ...shared,
          id: `doc:${link.targetKey}`,
          icon: GLYPH.file,
          refKind: 'doc',
          kindNoun: KIND_NOUN.doc,
          meta: work?.type ?? shared.meta,
          token: {
            kind: 'work',
            workId: link.targetKey,
            title,
            type: work?.type ?? 'doc',
          },
        }
      }
      case 'plan': {
        const planId = planKey(link.targetScope, link.targetKey)
        return {
          ...shared,
          id: `plan:${planId}`,
          icon: GLYPH.plan,
          refKind: 'plan',
          kindNoun: KIND_NOUN.plan,
          token: {
            kind: 'plan',
            planId,
            sessionId: link.targetScope,
            planToolUseId: link.targetKey,
            title,
            status: planRefStatus(link.liveStatus),
          },
        }
      }
      case 'pr': {
        const number = Number(link.targetKey)
        // A PR number that will not parse cannot be resolved by any surface the
        // chip opens, so it is not offered at all.
        if (!Number.isSafeInteger(number)) return null
        return {
          ...shared,
          id: `pr:${number}`,
          icon: GLYPH.pr,
          refKind: 'pr',
          kindNoun: KIND_NOUN.pr,
          title: `#${number} ${title}`,
          token: { kind: 'pr', number, title },
        }
      }
      case 'automation':
        return {
          ...shared,
          id: `automation:${link.targetKey}`,
          icon: GLYPH.automation,
          refKind: 'automation',
          kindNoun: KIND_NOUN.automation,
          token: { kind: 'automation', automationId: link.targetKey, title },
        }
    }
  }

  byKind: Record<RefKind, MenuItem[]> = $derived.by(() => ({
    plan: this.planItems,
    doc: this.docItems,
    pr: this.prItems,
    session: this.sessionItems,
    task: this.taskItems,
    automation: this.automationItems,
    host: this.hostItems,
  }))

  /** One call, all six categories concurrently, because any of them is
   *  reachable by typing three letters without drilling first. Each store
   *  dedupes its own in-flight load and caches the result, so warming again
   *  costs nothing until the data actually changes. */
  warm(): void {
    const { session, planStore } = this.deps
    const workingDirectory = this.deps.workingDirectory()

    const descriptorKey = planStore.descriptorCacheKey(undefined, true)
    if (
      (planStore.cachedDescriptorKey !== descriptorKey || planStore.cachedDescriptors.length === 0)
      && !planStore.isDescriptorLoading(descriptorKey)
    ) {
      void planStore.getDescriptors(undefined, true, session.ctx).catch(() => {})
    }

    if (Object.keys(session.worksStore.works).length === 0) {
      void session.worksStore.loadAll().catch(() => {})
    }

    if (!session.automationsStore.loaded) void session.automationsStore.loadAll().catch(() => {})

    if (workingDirectory) {
      // The session→task binding only exists once the list has loaded, so the
      // links of this conversation's task are fetched behind that load rather
      // than on a second `#`.
      void session.issuesStore
        .ensureLoaded()
        .then(() => this.#loadTaskLinks())
        .catch(() => {})
    }
    void this.#loadSessions()
    void this.#loadPullRequests()
  }

  /** Links ride the task's detail read. Linking anywhere in the app writes back
   *  to the same cache, so this only has to fill it the first time. */
  async #loadTaskLinks(): Promise<void> {
    const task = this.linkedTask
    const { issuesStore } = this.deps.session
    if (!task || issuesStore.get(task.id).details) return
    try {
      await issuesStore.get(task.id).loadDetails()
    } catch {
      // A task whose host is unreachable simply contributes no linked band.
    }
  }

  /** The open pull requests of each folder of the composer. The working
   *  directory is read first, so a repository that two folders hold is listed
   *  as the working directory's. */
  async #loadPullRequests(): Promise<void> {
    const requestId = ++this.#prLoadId
    const workingDirectory = this.deps.workingDirectory()
    const folders: (string | undefined)[] = workingDirectory
      ? searchFolders(workingDirectory, this.deps.otherFolders?.() ?? [])
      : [undefined]
    const lists = await Promise.all(folders.map(async (folder, index): Promise<PullRequestCandidate[]> => {
      const context = folder ? this.deps.session.ctxForDirectory(folder) : this.deps.session.ctx
      const api = this.deps.session.apiForContext(context)
      try {
        const result = await this.deps.pullRequests
          .get(api, serverConnections.serverIdForApi(api), context)
          .query({ state: 'open' })
        return result.items.map((pr) => (index > 0 && folder ? { pr, folder } : { pr }))
      } catch {
        // A folder with no repository or no host connection has no pull requests to offer.
        return []
      }
    }))
    if (requestId !== this.#prLoadId) return
    const seen = new Set<string>()
    this.#prCandidates = lists
      .flat()
      .filter(({ pr }) => {
        const key = `${repositoryKeyOf(pr.baseRepo)}#${pr.number}`
        return !seen.has(key) && !!seen.add(key)
      })
      .sort((a, b) => timestamp(b.pr.updatedAt) - timestamp(a.pr.updatedAt))
  }

  async #loadSessions(): Promise<void> {
    const requestId = ++this.#sessionLoadId
    const tabId = this.deps.tabId?.()
    if (!tabId) return
    try {
      // The run host's sessions in every project, not only this one's: a
      // session in another project is often the one to point at. The newest
      // ones only, so opening `#` does not read every page of a long history.
      const { records, indexing } = await this.deps.session
        .apiFor(tabId)
        .sessionRecordList({ scope: 'all', limit: SESSION_CANDIDATE_LIMIT })
      if (requestId !== this.#sessionLoadId) return
      this.sessionsIndexing = indexing
      const sourceServerId = runHost(this.deps.session.runFor(tabId))
      if (!sourceServerId) return
      const serverId = serverConnections.resolveId(sourceServerId)
      // Records arrive newest activity first.
      this.#sessionCandidates = stampSessionMetas(records.map(sessionMetaFromRecord), serverId)
    } catch {
      // Same: no transcripts on disk is an empty category, not an error.
    }
  }
}
