import type { HostApi } from '@solus/client-core/host-api'
import type { DiffScope, IpcContext, TurnSnapshot } from '@solus/contracts/types'
import type { WorkspaceContext } from '../../contexts/workspace/workspace.context.svelte'
import { scopeInRepository, type DiffRepository } from './lib/diff-repositories'

type TurnsWorkspace = Pick<WorkspaceContext, 'lifecycle' | 'apiFor' | 'ctxFor' | 'sessionFor'>

function turnsKey(sessionId: string, repositoryPath: string): string {
  return `${sessionId}\n${repositoryPath}`
}

export class DiffRepositoryTurnsStore {
  private turns = $state<Record<string, TurnSnapshot[]>>({})
  private readonly reads = new Map<string, number>()

  turnsFor(sessionId: string, repositoryPath: string): TurnSnapshot[] | undefined {
    return this.turns[turnsKey(sessionId, repositoryPath)]
  }

  async refresh(api: HostApi, ctx: IpcContext, sessionId: string, repositoryPath: string): Promise<TurnSnapshot[]> {
    const key = turnsKey(sessionId, repositoryPath)
    const read = (this.reads.get(key) ?? 0) + 1
    this.reads.set(key, read)
    try {
      const turns = await api.listTurnSnapshots(ctx, repositoryPath)
      if (this.reads.get(key) === read) this.turns[key] = turns
    } catch {
    }
    return this.turns[key] ?? []
  }

  private async turnsOf(
    workspace: TurnsWorkspace,
    tabId: string,
    repository: DiffRepository,
    fresh: boolean,
  ): Promise<readonly TurnSnapshot[]> {
    const sessionId = workspace.sessionFor(tabId)?.id
    if (!sessionId) return []
    if (repository.isWorkingDirectory) {
      if (fresh || !(sessionId in workspace.lifecycle.turnSnapshots)) await workspace.lifecycle.refreshTurnSnapshots(sessionId)
      return workspace.lifecycle.turnSnapshots[sessionId] ?? []
    }
    const known = fresh ? undefined : this.turnsFor(sessionId, repository.path)
    return known ?? this.refresh(workspace.apiFor(tabId), workspace.ctxFor(tabId), sessionId, repository.path)
  }

  async scopeAcross(
    workspace: TurnsWorkspace,
    tabId: string,
    from: DiffRepository,
    to: DiffRepository,
    scope: DiffScope | undefined,
  ): Promise<DiffScope | undefined> {
    if (scope?.kind !== 'turn' || from.path === to.path) return scope
    const [fromTurns, toTurns] = await Promise.all([
      this.turnsOf(workspace, tabId, from, false),
      this.turnsOf(workspace, tabId, to, true),
    ])
    return scopeInRepository(scope, fromTurns, toTurns)
  }
}

export const diffRepositoryTurns = new DiffRepositoryTurnsStore()
