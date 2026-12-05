import type { SessionTree } from '@solus/contracts/session-digest'
import type { SessionRecord, SessionRecordUpsert } from '@solus/contracts/types'
import { storeRemoteSessionTree, type RemoteSessionNode } from '../../data/sessions/session-digests'
import { createLogger } from '../../logger'
import { sessionRecordUpsertWireSchema } from '../../sync/runner-protocol'
import type { RemoteHost } from './remote-hosts'

const log = createLogger('orchestration', 'remote-session-copies.ts')

export function copyRemoteSessionTree(host: RemoteHost, sessionId: string, parentSessionId: string): () => void {
  let reading: Promise<void> | null = null
  let again = false
  let stopped = false

  const read = async (): Promise<void> => {
    const tree = await host.call('the session tree', () => host.api.sessionTree(sessionId))
    await storeRemoteSessionTree(parentSessionId, remoteNodes(tree, host.hostId))
  }
  const refresh = (): void => {
    if (reading) {
      again = true
      return
    }
    reading = read()
      .catch((error) => log.warn('remote_session_copy_failed', { sessionId, hostId: host.hostId, error: error instanceof Error ? error.message : String(error) }))
      .finally(() => {
        reading = null
        if (again) {
          again = false
          refresh()
        }
      })
  }
  const onChange = (payload: { sessionId: string }) => {
    if (!stopped && payload.sessionId === sessionId) refresh()
  }
  const unsubscribes = [
    host.events.subscribe('session.digestChanged', onChange),
    host.events.subscribe('session.artifactsChanged', onChange),
    host.onReconnected(() => { if (!stopped) refresh() }),
  ]
  refresh()
  return () => {
    if (stopped) return
    stopped = true
    for (const unsubscribe of unsubscribes) unsubscribe()
    refresh()
  }
}

function remoteNodes(tree: SessionTree, hostId: string): RemoteSessionNode[] {
  return tree.nodes.map((node) => ({
    record: sessionRecordUpsertWireSchema.parse({
      ...recordFacts(node.record),
      runnerHostId: node.record.runnerHostId ?? hostId,
    }),
    digest: node.digest,
    subagentExecutions: node.subagentExecutions,
    artifacts: node.artifacts,
  }))
}

function recordFacts(record: SessionRecord): SessionRecordUpsert {
  return {
    sessionId: record.sessionId,
    parentSessionId: record.parentSessionId,
    provider: record.provider,
    projectPath: record.projectPath,
    lastActivityAt: record.lastActivityAt,
    projectRemote: record.projectRemote,
    title: record.title,
    customTitle: record.customTitle,
    status: record.status,
    execution: record.execution,
    model: record.model,
    reasoningEffort: record.reasoningEffort,
    createdAt: record.createdAt,
    size: record.size,
    cwd: record.cwd,
    slug: record.slug,
    isWorktree: record.isWorktree,
    branch: record.branch,
    projectRoot: record.projectRoot,
    delegation: record.delegation,
    place: record.place,
    startedBy: record.startedBy,
    codebaseId: record.codebaseId,
    attachedFolders: record.attachedFolders,
  }
}
