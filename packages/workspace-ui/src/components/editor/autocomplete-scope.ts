import { serverConnections } from '@solus/client-core/server-connections'
import { isChat } from '@solus/contracts/chat'
import { isAbsoluteHostPath, sameHostPath } from '@solus/contracts/host-path'
import type { ProjectEntry, RunConfig, Session } from '@solus/contracts/types'
import { checkoutGit, checkoutPlace, checkoutRoot, projectHome, runHost } from '../../contexts/workspace/run-location'

interface AutocompleteWorkspace {
  activeTabId: string
  sessionFor(tabId: string): Session | undefined
}

export interface AutocompleteScope {
  tabId: string
  /** Explicit host for tab-less drafts. A started session can also supply it so
   *  file search does not depend on whichever tab is active. */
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

/**
 * A tab-bound composer follows the checkout where its agent actually runs.
 * Detached editors keep their explicit project directory but still route
 * through the active tab's host.
 */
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

/** Project references come from the run host, even when a draft will copy a checkout from another host. */
export function projectReferenceScope(run: Pick<RunConfig, 'location'>) {
  const serverId = serverConnections.resolveId(runHost(run))
  const home = projectHome(run)
  const checkout = checkoutPlace(run)
  const root = checkoutRoot(run)
  const excludedPaths = new Set<string>()
  if (home && serverConnections.resolveId(home.serverId) === serverId) excludedPaths.add(home.path)
  if (root && checkout && serverConnections.resolveId(checkout.serverId) === serverId) excludedPaths.add(root)
  return { serverId, excludedPaths: [...excludedPaths] }
}

/** Projects are reference choices only. They do not become file search roots. */
export function otherProjects(projects: readonly ProjectEntry[], excludedPaths: readonly string[]): ProjectEntry[] {
  return projects.filter(({ path }) =>
    isAbsoluteHostPath(path) && !isChat(path) &&
    !excludedPaths.some((excluded) => sameHostPath(excluded, path)),
  )
}
