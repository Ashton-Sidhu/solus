import { settleFor } from '@solus/contracts/session-state'
import { sessionRecord } from '@solus/contracts/solus-api/records'
import type { WorkspaceOperations } from '../../data/workspace/operations'
import { selectPrewarmSessionIds } from '../../execution/sessions/history-prewarm'

export function refreshingSessionIndexOnList(
  operations: WorkspaceOperations,
  requestRefresh: () => void,
  onFirstPageListed?: (sessionIds: readonly string[]) => void,
): WorkspaceOperations {
  return {
    ...operations,
    listSessions: async (context, query) => {
      if (!query.cursor && !query.sessionIds) requestRefresh()
      const page = await operations.listSessions(context, query)
      if (!query.cursor && !query.sessionIds && query.scope !== 'pinned' && query.scope !== 'archived' && page.items.length > 0) {
        onFirstPageListed?.(selectPrewarmSessionIds(page.items.map(sessionRecord).map((record) => ({
          sessionId: record.sessionId,
          settled: settleFor(record.state, record.view).settledAt != null,
        }))))
      }
      return page
    },
    searchSessions: (context, query) => {
      requestRefresh()
      return operations.searchSessions(context, query)
    },
  }
}
