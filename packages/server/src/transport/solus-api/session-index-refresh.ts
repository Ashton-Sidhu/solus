import type { WorkspaceOperations } from '../../data/workspace/operations'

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
