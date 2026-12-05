import { untrack } from 'svelte'
import type { ChangedFileStat, TurnSnapshot } from '@solus/contracts/git-types'
import type { SessionArtifacts } from '@solus/contracts/session-artifacts'
import type { SessionTree, SessionTreeNode } from '@solus/contracts/session-digest'
import type { Session } from '@solus/contracts/types'
import type { TurnSpan } from '@solus/client-core/session-artifact-chips'
import {
  isInScope,
  linkSections,
  overviewChanges,
  ownedArtifacts,
  scopedArtifacts,
  turnSnapshotIn,
  turnSpanAt,
  type LinkSection,
  type OverviewChange,
  type OwnedArtifact,
  type ScopedArtifacts,
} from '@solus/client-core/session-overview'
import { childRows, digestTurnCosts, mergedFileChanges, scopedNodes, treeOwnedArtifacts, treeTimeline, type AgentScope, type TreeSessionRow } from '@solus/client-core/session-tree'
import type { TimelineTurn, TurnCost } from '@solus/client-core/turn-timeline'
import { recentArtifactKey, recentArtifacts, type RecentArtifact } from '@solus/client-core/recent-artifacts'
import { personHistoryStore } from '../../../contexts/person-history/person-history.store.svelte'
import { sessionArtifactsStore } from '../../../contexts/sessions/session-artifacts.store.svelte'
import { sessionTreeStore } from '../../../contexts/sessions/session-tree.store.svelte'
import { projectRoot, workingPlace } from '../../../contexts/workspace/run-location'
import type { WorkspaceContext } from '../../../contexts/workspace/workspace.context.svelte'
import { extractChangedFilePaths } from '../../../lib/changedFiles'
import { agentConversationMeta } from '../../conversation/agent-conversation/agent-conversation-meta.store.svelte'
import { hostLabelFor } from '../../conversation/agent-conversation/lib/agent-conversation'
import { diffSummaryStore, type DiffSummaryScope } from '../../conversation/diff-summary.store.svelte'
import { repositoryChanges, sessionFolderFiles, summaryRepositories, type RepositoryChange, type SummaryRepository } from '../../conversation/lib/change-repositories'
import { diffRepositories } from '../../diff/lib/diff-repositories'
import { runIsLive } from '../../conversation/lib/turns'
import { railAgentList, type RailAgentRow } from '../../project-panel/lib/rail-agents'
import { artifactMatchesQuery } from './lib/artifact-list'
import { textMatchesQuery } from './lib/overview-view'
import { scanSessionActivity, turnMessages, type SessionActivity } from './lib/session-activity'

type OverviewWorkspace = Pick<WorkspaceContext, 'sessions' | 'lifecycle' | 'tabIdForSession'>

const NO_ACTIVITY: SessionActivity = { turns: [], toolCallTimes: [], promptIndexes: [], agentMessages: [] }

export class SessionOverview {
  scopeTurnId = $state<string | null>(null)
  pickedAgentScope = $state<AgentScope>('all')
  query = $state('')
  now = $state(Date.now())

  constructor(
    private readonly workspace: OverviewWorkspace,
    private readonly sessionId: () => string,
    private readonly serverId: () => string,
  ) {}

  readonly session: Session | undefined = $derived.by(() => this.workspace.sessions.byId[this.sessionId()])
  readonly live: boolean = $derived.by(() => runIsLive(this.session?.status))
  readonly artifacts: SessionArtifacts | null = $derived.by(() => sessionArtifactsStore.artifactsFor(this.sessionId()))
  readonly tree: SessionTree | null = $derived.by(() => sessionTreeStore.treeFor(this.sessionId()))
  private readonly ownNode: SessionTreeNode | null = $derived.by(() => this.tree?.nodes[0] ?? null)

  private readonly activity: SessionActivity = $derived.by(() => {
    const messages = this.session?.messages
    if (!messages) return NO_ACTIVITY
    void messages.length
    return untrack(() => scanSessionActivity(messages))
  })


  readonly agentChoices: TreeSessionRow[] = $derived.by(() => (this.tree ? childRows(this.tree, this.sessionId(), this.now) : []))
  readonly agentScope: AgentScope = $derived.by(() => {
    const picked = this.pickedAgentScope
    if (picked === 'all' || picked === this.sessionId()) return picked
    return this.agentChoices.some((choice) => choice.sessionId === picked) ? picked : 'all'
  })
  private readonly focusId: string = $derived.by(() => (this.agentScope === 'all' ? this.sessionId() : this.agentScope))
  private readonly isOwnFocus: boolean = $derived.by(() => this.focusId === this.sessionId())
  private readonly focusNode: SessionTreeNode | null = $derived.by(() =>
    this.tree?.nodes.find((node) => node.record.sessionId === this.focusId) ?? null,
  )

  readonly focusCopiedAt: number | null = $derived.by(() => {
    const node = this.focusNode
    if (!node?.record.runnerHostId) return null
    return node.digest?.updatedAt ?? node.record.lastActivityAt
  })

  selectAgent(scope: AgentScope): void {
    if (scope === this.agentScope) return
    this.pickedAgentScope = scope
    this.scopeTurnId = null
  }


  private readonly timeline: { turns: TimelineTurn[]; toolCallTimes: readonly number[]; live: boolean } = $derived.by(() => {
    if (this.isOwnFocus && this.session) {
      return { turns: this.activity.turns, toolCallTimes: this.activity.toolCallTimes, live: this.live }
    }
    const { turns, toolCallTimes } = treeTimeline(this.focusNode?.digest ?? null, this.now)
    return { turns, toolCallTimes, live: this.focusNode?.digest?.turns.at(-1)?.settled === false }
  })

  readonly toolCallTimes: readonly number[] = $derived.by(() => this.timeline.toolCallTimes)
  readonly agentCallTimes: readonly number[] = $derived.by(() => {
    if (this.agentScope !== 'all' || !this.tree) return []
    return this.tree.nodes.slice(1).flatMap((node) => treeTimeline(node.digest, this.now).toolCallTimes)
  })

  readonly turns: TimelineTurn[] = $derived.by(() => {
    const { turns, live } = this.timeline
    if (!live || turns.length === 0) return turns
    const last = turns[turns.length - 1]
    return [...turns.slice(0, -1), { ...last, endedAt: Math.max(last.endedAt, this.now) }]
  })
  readonly timelineLive: boolean = $derived.by(() => this.timeline.live)

  readonly turnCosts: TurnCost[] = $derived.by(() => {
    const nodes = this.agentScope === 'all' ? (this.tree?.nodes ?? []) : this.focusNode ? [this.focusNode] : []
    return nodes.flatMap((node) => digestTurnCosts(node.digest))
  })

  readonly scopeIndex: number | null = $derived.by(() => {
    if (this.scopeTurnId === null) return null
    const index = this.timeline.turns.findIndex((turn) => turn.id === this.scopeTurnId)
    return index === -1 ? null : index
  })
  readonly scope: TurnSpan | null = $derived.by(() =>
    this.scopeIndex === null ? null : turnSpanAt(this.timeline.turns, this.scopeIndex),
  )


  private readonly agentRows: RailAgentRow[] = $derived.by(() => {
    const session = this.session
    if (!session) return []
    const list = railAgentList(this.activity.agentMessages, this.now, {
      fallback: {
        model: (session.sessionModel || session.run.modelConfig.modelId || '').trim(),
        effort: (session.run.modelConfig.reasoningEffort || '').trim(),
      },
      metaFor: (sessionId) => agentConversationMeta.metaFor(sessionId),
      hostLabel: hostLabelFor(this.serverId()),
      activityOf: (ref) => this.workspace.sessions.activityFor(ref.serverId ?? this.serverId(), ref.sessionId),
      executionOf: (ref) => this.workspace.sessions.executionFor(ref.serverId ?? this.serverId(), ref.sessionId),
      subagentExecutionOf: (toolId) => this.workspace.sessions.executionFor(this.serverId(), session.id, toolId),
    })
    return [...list.active, ...list.previous]
  })
  private readonly scopedAgents: RailAgentRow[] = $derived.by(() =>
    this.isOwnFocus ? this.agentRows.filter((row) => isInScope(this.scope, row.startedAt)) : [],
  )
  readonly agents: RailAgentRow[] = $derived.by(() => this.scopedAgents.filter((row) => textMatchesQuery(row.title, this.query)))
  readonly hasLiveAgent: boolean = $derived.by(() => this.agentRows.some((row) => row.standing === 'live'))

  readonly startedSessionKeys: string = $derived.by(() =>
    [
      ...new Set(
        this.activity.agentMessages.flatMap((message) => {
          const ref = message.agentConversationRef
          return ref && !ref.starting ? [`${ref.sessionId} ${ref.serverId ?? ''}`] : []
        }),
      ),
    ].join('\n'),
  )


  private readonly snapshots: readonly TurnSnapshot[] = $derived.by(() => this.workspace.lifecycle.turnSnapshots[this.sessionId()] ?? [])
  private readonly scopeSnapshot: TurnSnapshot | null = $derived.by(() =>
    this.scope && this.isOwnFocus && this.session ? turnSnapshotIn(this.snapshots, this.scope) : null,
  )

  readonly changeScope: DiffSummaryScope | null = $derived.by(() => {
    if (!this.isOwnFocus || !this.session) return null
    if (!this.scope) return { kind: 'session' }
    return this.scopeSnapshot ? { kind: 'turn', index: this.scopeSnapshot.index } : null
  })

  readonly changePaths: string[] = $derived.by(() => {
    const session = this.session
    if (!session || !this.isOwnFocus) return []
    if (this.scopeIndex === null) return session.sessionChangedFiles
    if (this.scopeSnapshot) return []
    return extractChangedFilePaths(turnMessages(session.messages, this.activity, this.scopeIndex), {
      projectPath: projectRoot(session.run) ?? undefined,
      workingDirectory: workingPlace(session.run)?.path,
      sessionFolders: session.sessionFolders,
    })
  })

  readonly fileRepositories: SummaryRepository[] = $derived.by(() => summaryRepositories(diffRepositories(this.session)))

  private readonly ownStats: readonly ChangedFileStat[] = $derived.by(() => {
    if (!this.session) return this.scope ? [] : this.ownNode?.digest?.changes?.files ?? []
    if (!this.changeScope) return []
    const stats = diffSummaryStore.statsFor(this.sessionId(), this.changeScope)
    const folderFiles = this.changeScope.kind === 'session' ? sessionFolderFiles(this.ownNode?.digest?.changes, this.fileRepositories) : []
    return folderFiles.length > 0 ? [...stats, ...folderFiles] : stats
  })

  readonly changeRepositories: RepositoryChange[] = $derived.by(() => {
    if (!this.isOwnFocus) return []
    const turn = this.scope
    return repositoryChanges(this.ownNode?.digest, turn ? { from: turn.startedAt, until: turn.nextStartedAt } : null)
  })

  readonly changeOwners: ReadonlyMap<string, string> = $derived.by(() => {
    const owners = new Map<string, string>()
    if (this.isOwnFocus) for (const stat of this.ownStats) owners.set(stat.path, this.sessionId())
    if (this.agentScope === 'all' || !this.isOwnFocus) {
      for (const node of this.otherNodes) {
        for (const file of node.digest?.changes?.files ?? []) if (!owners.has(file.path)) owners.set(file.path, node.record.sessionId)
      }
    }
    return owners
  })

  private readonly otherNodes: SessionTreeNode[] = $derived.by(() => {
    if (!this.tree) return []
    if (this.agentScope === 'all') return this.scope ? [] : this.tree.nodes.slice(1)
    if (this.isOwnFocus) return []
    return this.scope ? [] : scopedNodes(this.tree, this.focusId)
  })

  private readonly scopedChanges: OverviewChange[] = $derived.by(() => {
    const own = this.isOwnFocus ? this.ownStats : []
    const others = this.otherNodes.map((node) => node.digest?.changes?.files ?? [])
    const paths = this.isOwnFocus ? this.changePaths : []
    return overviewChanges(others.length ? mergedFileChanges([own, ...others]) : own, paths)
  })
  readonly changes: OverviewChange[] = $derived.by(() => this.scopedChanges.filter((change) => textMatchesQuery(change.path, this.query)))


  private readonly allOwned: OwnedArtifact[] = $derived.by(() => {
    if (this.tree) return treeOwnedArtifacts(this.tree)
    return this.artifacts ? ownedArtifacts(this.artifacts, this.sessionId()) : []
  })
  private readonly owned: OwnedArtifact[] = $derived.by(() =>
    this.tree && this.agentScope !== 'all' ? treeOwnedArtifacts(this.tree, this.focusId) : this.allOwned,
  )
  readonly linked: ScopedArtifacts = $derived.by(() =>
    scopedArtifacts(this.owned, this.scope, (artifact) => artifactMatchesQuery(artifact, this.query)),
  )
  readonly linkCards: LinkSection[] = $derived.by(() => linkSections(this.linked))

  readonly recent: RecentArtifact[] = $derived.by(() => recentArtifacts(this.allOwned, (artifact) => personHistoryStore.openedAt(recentArtifactKey(artifact))))


  readonly hasAnything: boolean = $derived.by(
    () =>
      this.activity.turns.length > 0 ||
      this.allOwned.length > 0 ||
      this.agentRows.length > 0 ||
      this.agentChoices.length > 0 ||
      (this.tree?.relations?.length ?? 0) > 0 ||
      (this.ownNode?.digest?.turns.length ?? 0) > 0 ||
      (this.session?.sessionChangedFiles.length ?? 0) > 0,
  )

  clear(): void {
    this.scopeTurnId = null
    this.pickedAgentScope = 'all'
    this.query = ''
  }
}
