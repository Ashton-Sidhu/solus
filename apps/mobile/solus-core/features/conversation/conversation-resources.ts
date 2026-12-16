import { composerSkills, type ComposerSkill } from '@solus/client-core/composer-skills'
import type { IntegrationPlace } from '@solus/contracts/integration-types'
import type { IntegrationSkill } from '@solus/contracts/integrations/skills'
import type { SessionArtifact } from '@solus/contracts/session-artifacts'
import type { IpcContext, Work } from '@solus/contracts/types'
import type { TurnSnapshot } from '@solus/contracts/git-types'
import { keepEqual } from '@solus/client-core/keep-equal'
import { HostQuery, type HostQueryDeps } from '../../lib/host-query'
import type { ConversationStore } from './conversation-store'

type Reads = Pick<HostQueryDeps<string, Work>, 'connectionFor' | 'connectionChanges' | 'scope' | 'resumed'>

interface WorkRead {
  workId: string
  version?: number
}

export class ConversationResources {
  readonly localSkills: HostQuery<{ context: IpcContext; folders: string[] }, ComposerSkill[]>
  readonly skills: HostQuery<IntegrationPlace | null, IntegrationSkill[]>
  readonly artifacts: HostQuery<string, SessionArtifact[]>
  readonly work: HostQuery<WorkRead, Pick<Work, 'type' | 'title' | 'content'> | null>
  readonly snapshots: HostQuery<string, TurnSnapshot[]>

  constructor(deps: Reads, conversation: (hostId: string, sessionId: string) => ConversationStore | null | undefined) {
    this.localSkills = new HostQuery({
      ...deps, staleTimeMs: 0,
      read: async ({ api }, { context }) => composerSkills(await api.getPluginCommands(context.session.workingDirectory, context)),
    })
    this.skills = new HostQuery({
      ...deps, staleTimeMs: 0,
      read: ({ api }, place) => api.integrationSkillList(place ?? undefined),
      follow: (connection, changed) => {
        const stopServers = connection.events.subscribe('integration.changed', () => changed())
        const stopConnections = connection.events.subscribe('integration.connectionChanged', () => changed())
        return () => { stopServers(); stopConnections() }
      },
    })
    this.artifacts = new HostQuery({
      ...deps, retain: keepEqual,
      read: async ({ api }, id) => (await api.sessionArtifactsList(id)).own,
      follow: (connection, changed) => connection.events.subscribe('session.artifactsChanged', ({ sessionId }) => changed(id => id === sessionId)),
    })
    this.work = new HostQuery({
      ...deps, staleTimeMs: 0,
      read: async ({ api }, { workId, version }) => {
        const current = await api.loadWork(workId)
        if (!current || !version || current.contentVersion === version) return current
        const revision = (await api.loadWorkRevisions(workId)).find(entry => entry.sourceContentVersion === version)
        if (!revision) return null
        const { content } = await api.loadWorkRevision(workId, revision.revisionId)
        return { type: current.type, title: current.title, content }
      },
      follow: (connection, changed) => connection.events.subscribe('works.changed', ({ workId }) => changed(input => input.workId === workId)),
    })
    this.snapshots = new HostQuery({
      ...deps, retain: keepEqual,
      read: async (connection, id) => {
        const store = conversation(connection.hostId, id)
        if (!store || !store.controller.showsHostConversation) return []
        return connection.api.listTurnSnapshots(store.controller.context())
      },
      follow: (connection, changed) => connection.events.subscribe('session.turnSnapshotsChanged', ({ sessionId }) => changed(id => id === sessionId)),
    })
  }

  forgetHost(hostId: string): void {
    for (const query of [this.skills, this.localSkills, this.artifacts, this.work, this.snapshots]) query.forgetHost(hostId)
  }

  forgetScope(): void {
    for (const query of [this.skills, this.localSkills, this.artifacts, this.work, this.snapshots]) query.forgetScope()
  }
}
