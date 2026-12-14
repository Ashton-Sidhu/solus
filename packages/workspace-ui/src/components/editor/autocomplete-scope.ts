import type { Session } from '@solus/contracts/types'
import { checkoutGit, checkoutPlace, runHost } from '../../contexts/workspace/run-location'

interface AutocompleteWorkspace {
  activeTabId: string
  sessionFor(tabId: string): Session | undefined
}

export interface AutocompleteScope {
  tabId: string
  serverId: string | undefined
  workingDirectory: string | undefined
}

export function autocompleteSessionChangedFiles(
  sessions: Readonly<Record<string, Session>>,
  sessionId: string | undefined,
): string[] {
  return sessionId
    ? (sessions[sessionId]?.sessionChangedFiles ?? [])
    : []
}

export function resolveAutocompleteScope(
  workspace: AutocompleteWorkspace,
  workingDirectory: string | undefined,
  ownerTabId: string | undefined,
  ownerServerId?: string,
): AutocompleteScope {
  const tabId = ownerTabId ?? workspace.activeTabId
  const session = ownerTabId ? workspace.sessionFor(ownerTabId) : undefined
  return {
    tabId,
    serverId: ownerServerId ?? runHost(session?.run),
    workingDirectory:
      checkoutGit(session?.run)?.worktreePath ??
      workingDirectory ??
      checkoutPlace(session?.run)?.path,
  }
}
