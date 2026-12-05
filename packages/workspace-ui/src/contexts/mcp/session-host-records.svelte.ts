import { SvelteMap } from 'svelte/reactivity'
import type { McpTask } from '@solus/contracts/integrations/mcp-task'
import type { ResourceWatch } from '@solus/contracts/integrations/resource-watch'
import type { BackgroundKind, BackgroundRecord, SessionRecordTopic } from '@solus/client-core/background-item'
import { MCP_TASKS } from '@solus/client-core/mcp-task-row'
import { RESOURCE_WATCHES } from '@solus/client-core/resource-watch-row'
import { subscribeAllHosts } from '@solus/client-core/host-events'
import { keepEqual, upsertById } from '@solus/client-core/keep-equal'
import { FollowedSessions } from '../sessions/followed-sessions'

export class SessionHostRecords<T extends BackgroundRecord, Topic extends SessionRecordTopic> {
  private readonly lists = new SvelteMap<string, T[]>()
  protected readonly sessions: FollowedSessions<T[]>
  private isWatching = false

  constructor(private readonly kind: BackgroundKind<T, Topic>) {
    this.sessions = new FollowedSessions({
      read: (api, sessionId) => kind.list(api, sessionId),
      apply: (sessionId, next) => {
        if (!next) return
        const previous = this.lists.get(sessionId)
        const kept = previous ? keepEqual(next, previous) : next
        if (kept !== previous) this.lists.set(sessionId, kept)
      },
      isLoaded: (sessionId) => this.lists.has(sessionId),
      drop: (sessionId) => this.lists.delete(sessionId),
    })
  }

  follow(serverId: string, sessionId: string): void {
    this.watch()
    this.sessions.follow(serverId, sessionId)
  }

  recordsOf(sessionId: string | null | undefined): readonly T[] {
    return (sessionId && this.lists.get(sessionId)) || NO_RECORDS
  }

  private watch(): void {
    if (this.isWatching) return
    this.isWatching = true
    subscribeAllHosts(this.kind.topic, (serverId, event) => {
      if (this.sessions.serverIdOf(event.sessionId) !== serverId) return
      const list = this.lists.get(event.sessionId)
      if (!list) return void this.sessions.refresh(event.sessionId)
      this.lists.set(event.sessionId, upsertById(list, this.kind.recordOf(event)))
    })
  }
}

const NO_RECORDS: readonly never[] = []

export class McpTasksStore extends SessionHostRecords<McpTask, 'mcpTask.changed'> {
  constructor() {
    super(MCP_TASKS)
  }

  async cancel(task: Pick<McpTask, 'id' | 'sessionId'>): Promise<void> {
    await this.sessions.hostApiOf(task.sessionId).mcpTaskCancel({ sessionId: task.sessionId, id: task.id })
  }

  async answer(task: Pick<McpTask, 'id' | 'sessionId'>, key: string, answers: Record<string, string>): Promise<boolean> {
    return this.sessions.hostApiOf(task.sessionId).mcpTaskAnswer({ sessionId: task.sessionId, id: task.id, key, answers })
  }
}

export class ResourceWatchesStore extends SessionHostRecords<ResourceWatch, 'integration.resourceWatchChanged'> {
  constructor() {
    super(RESOURCE_WATCHES)
  }

  async stop(watch: Pick<ResourceWatch, 'id' | 'sessionId'>): Promise<void> {
    await this.sessions.hostApiOf(watch.sessionId).integrationResourceWatchStop({ sessionId: watch.sessionId, id: watch.id })
  }
}
