import type { HostConnection } from '../../hosts/host-connections'

export const ISSUE_EVENT_COALESCE_MS = 200

export function followIssueEvents(
  connection: Pick<HostConnection, 'events'>,
  options: { readonly followsSources: boolean },
  changed: (taskIds: ReadonlySet<string> | null) => void,
): () => void {
  let timer: ReturnType<typeof setTimeout> | null = null
  let pending: Set<string> | null = new Set()
  const note = (taskId?: string) => {
    if (taskId === undefined) pending = null
    else pending?.add(taskId)
    if (timer !== null) clearTimeout(timer)
    timer = setTimeout(() => {
      timer = null
      const taskIds = pending
      pending = new Set()
      changed(taskIds)
    }, ISSUE_EVENT_COALESCE_MS)
  }
  const stops = [connection.events.subscribe('issues.invalidated', (event) => note(event.issueId))]
  if (options.followsSources) stops.push(connection.events.subscribe('issues.sourcesChanged', () => note()))
  return () => {
    for (const stop of stops) stop()
    if (timer !== null) clearTimeout(timer)
  }
}
