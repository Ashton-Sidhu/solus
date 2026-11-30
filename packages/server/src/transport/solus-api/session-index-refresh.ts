import type { WorkspaceOperations } from '../../data/workspace/operations'

/**
 * The Solus API operations, where a read of the session list or a session
 * search also asks the providers to refresh their session indexes, so a
 * session started outside Solus (in the Codex CLI) comes into the list. Only
 * the first page asks: the next pages are the same read. The first main page
 * also warms the host's provider history cache for the newest sessions.
 */
export function refreshingSessionIndexOnList(
  operations: WorkspaceOperations,
  requestRefresh: () => void,
  onFirstPageListed?: (sessionIds: readonly string[]) => void,
): WorkspaceOperations {
  return {
    ...operations,
    listSessions: async (context, query) => {
      if (!query.cursor) requestRefresh()
      const page = await operations.listSessions(context, query)
      if (!query.cursor && !query.sessionIds && query.scope !== 'pinned' && page.items.length > 0) {
        onFirstPageListed?.(page.items.map((item) => item.id))
      }
      return page
    },
    searchSessions: (context, query) => {
      requestRefresh()
      return operations.searchSessions(context, query)
    },
  }
}
