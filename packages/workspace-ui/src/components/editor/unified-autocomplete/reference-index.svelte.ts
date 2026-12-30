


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

function planRefStatus(status: string | undefined): PlanReference['status'] {
  return status === 'accepted' || status === 'rejected' ? status : 'pending'
}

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

function filterPlanAutocompleteDescriptors(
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
  otherFolders?: () => readonly string[]
  tabId?: () => string | undefined
  serverId?: () => string | undefined
  hosts?: () => readonly FleetMachine[]
}

interface PullRequestCandidate {
  pr: PullRequest
  folder?: string
}

const SESSION_CANDIDATE_LIMIT = 200

export class ReferenceIndex {
  #prCandidates = $state<PullRequestCandidate[]>([])
  #sessionCandidates = $state<SessionMeta[]>([])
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
    const tabId = this.deps.tabId?.()
    const currentSessionId = tabId
      ? this.deps.session.sessionFor(tabId)?.agentSessionId
      : undefined
    return this.#sessionCandidates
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

  hostItems = $derived.by((): MenuItem[] => (this.deps.hosts?.() ?? []).map(hostMenuItem))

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

  linkedTaskRef = $derived(this.linkedTask ? taskRef(this.linkedTask) : '')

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

  async warm(): Promise<void> {
    const loads: Promise<unknown>[] = []
    const { session, planStore } = this.deps
    const workingDirectory = this.deps.workingDirectory()

    const descriptorKey = planStore.descriptorCacheKey(undefined, true)
    if (
      (planStore.cachedDescriptorKey !== descriptorKey || planStore.cachedDescriptors.length === 0)
      && !planStore.isDescriptorLoading(descriptorKey)
    ) {
      loads.push(planStore.getDescriptors(undefined, true, session.ctx))
    }

    if (Object.keys(session.worksStore.works).length === 0) {
      loads.push(session.worksStore.loadAll())
    }

    if (!session.automationsStore.loaded) loads.push(session.automationsStore.loadAll())

    if (workingDirectory) {
      loads.push(session.issuesStore.ensureLoaded().then(() => this.#loadTaskLinks()))
    }
    loads.push(this.#loadSessions(), this.#loadPullRequests())
    await Promise.allSettled(loads)
  }

  async #loadTaskLinks(): Promise<void> {
    const task = this.linkedTask
    const { issuesStore } = this.deps.session
    if (!task || issuesStore.get(task.id).details) return
    try {
      await issuesStore.get(task.id).loadDetails()
    } catch {
    }
  }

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
    // A new session draft has no tab, only the host it will run on.
    const sourceServerId = this.deps.serverId?.() ?? (tabId ? runHost(this.deps.session.runFor(tabId)) : undefined)
    if (!sourceServerId) return
    try {
      const { records, indexing } = await serverConnections
        .apiFor(sourceServerId)
        .sessionRecordList({ scope: 'all', limit: SESSION_CANDIDATE_LIMIT })
      if (requestId !== this.#sessionLoadId) return
      this.sessionsIndexing = indexing
      const serverId = serverConnections.resolveId(sourceServerId)
      this.#sessionCandidates = stampSessionMetas(records.map(sessionMetaFromRecord), serverId)
    } catch {
    }
  }
}
