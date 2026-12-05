import type { Session } from '@solus/contracts/types'
import { hostCatalog } from '@solus/client-core/host-catalog'
import { existingTaskId } from './session-draft.svelte'
import { firstActivityAt } from './session-activity'
import { RUNNER_NOT_HERE_READ_ONLY_REASON } from './machine-references'
import type { PersistedTab } from './tab-persistence'
import type { WorkspaceContext } from './workspace.context.svelte'
import { homeHost, runHost } from './run-location'

export function snapshotPersistedTabs(session: WorkspaceContext): PersistedTab[] {
  const knownHosts = hostCatalog.hosts()
  return session.tabOrder
    .filter((tabId) => session.tabs[tabId])
    .map((tabId) => {
      const tab = session.tabs[tabId]
      const restoredSession = session.sessionFor(tabId)
      const persistedLocation = restoredSession
        ? session.runHosts.persistedLocation(restoredSession)
        : session.defaultRunConfig.location
      const saved: PersistedTab = {
        tabId,
        sessionId: tab.sessionId,
        title: restoredSession?.title ?? 'New Tab',
        titleCustom: restoredSession?.titleCustom ?? false,
        serverInstallationId: knownHosts.find(
          (server) => server.id === runHost({ location: persistedLocation }),
        )?.installationId,
        projectInstallationId: knownHosts.find(
          (server) => server.id === homeHost(restoredSession?.run ?? session.defaultRunConfig),
        )?.installationId,
        agentSessionId: restoredSession?.agentSessionId ?? null,
        pendingFork: restoredSession?.forked ? pendingForkOf(restoredSession) : undefined,
        forkedFromSessionId: restoredSession?.forkedFromSessionId ?? null,
        provider: restoredSession?.run.provider ?? null,
        handoffFrom: restoredSession?.handoffFrom ? { ...restoredSession.handoffFrom } : undefined,
        location: persistedLocation,
        modelConfig: restoredSession
          ? { ...restoredSession.run.modelConfig }
          : { ...session.config.globalDefaults.modelConfig },
        permissionMode:
          restoredSession?.run.permissionMode ?? session.config.globalDefaults.permissionMode,
        hasUnread: tab.hasUnread ?? false,
        pendingTaskId: restoredSession ? existingTaskId(restoredSession.task) : null,
        terminalFailure: restoredSession?.terminalFailure
          ? { ...restoredSession.terminalFailure }
          : null,
        contextUsage: restoredSession?.contextUsage ? { ...restoredSession.contextUsage } : null,
        organizationId: restoredSession?.organizationId ?? null,
        status: restoredSession?.status === 'rate_limited'
          ? 'idle'
          : restoredSession?.status ?? 'idle',
        currentTurnStartedAt: restoredSession?.currentTurnStartedAt ?? null,
        startedAt: restoredSession ? knownStartedAt(restoredSession) : null,
        lastSentAt: restoredSession?.lastSentAt ?? null,
      }
      if (restoredSession?.readOnlyReason === RUNNER_NOT_HERE_READ_ONLY_REASON) saved.runnerNotHere = true
      return saved
    })
}

function pendingForkOf(session: Session): NonNullable<PersistedTab['pendingFork']> {
  const pendingFork: NonNullable<PersistedTab['pendingFork']> = {
    messages: session.messages,
    excludeLatestTurn: session.forkExcludeLatestTurn ?? false,
  }
  if (session.forkSourceSessionId) pendingFork.sourceSessionId = session.forkSourceSessionId
  return pendingFork
}

function knownStartedAt(session: Session): number | null {
  const startedAt = firstActivityAt(session)
  return startedAt === Number.MAX_SAFE_INTEGER ? null : startedAt
}
