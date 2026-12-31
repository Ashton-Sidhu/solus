import type { Integration } from '@solus/contracts/integration-types'
import type { RunToolWatch } from '../execution/agents/tools/agent-tool'
import { createLogger } from '../logger'
import type { IntegrationGateway } from './gateway'

const log = createLogger('integrations', 'run-tool-watch.ts')

/** A server sends its change notice and the call's result on separate streams, so the notice can arrive just after the result. */
const LATE_NOTICE_MS = 30

/** Lists a server's tools again. Returns the step that applies them, or nothing when they are the same. */
type ListAgain = (index: number) => Promise<(() => void) | undefined>

export function watchRunTools(
  source: Pick<IntegrationGateway, 'toolRevision' | 'watchTools'>,
  integrations: readonly Pick<Integration, 'id' | 'slug'>[],
  revisions: readonly number[],
  listAgain: ListAgain,
): RunToolWatch {
  const changed = new Set<number>()
  let isStopped = false
  let listing: Promise<void> | null = null
  const lateNoticeWaits = new Set<() => void>()

  const listChanged = async () => {
    for (const index of changed) {
      changed.delete(index)
      if (isStopped) return
      try {
        const apply = await listAgain(index)
        if (!isStopped) apply?.()
      } catch (error) {
        log.warn('run_tools_refresh_failed', { integrationId: integrations[index].id, error: error instanceof Error ? error.message : String(error) })
      }
    }
    listing = null
  }
  const changedAt = (index: number) => {
    changed.add(index)
    listing ??= listChanged()
    for (const endWait of lateNoticeWaits) endWait()
  }

  const lateNotice = () => new Promise<void>((resolve) => {
    const endWait = () => {
      clearTimeout(timer)
      lateNoticeWaits.delete(endWait)
      resolve()
    }
    const timer = setTimeout(endWait, LATE_NOTICE_MS)
    lateNoticeWaits.add(endWait)
  })

  const unwatch = source.watchTools((integrationId) => {
    const index = integrations.findIndex((integration) => integration.id === integrationId)
    if (index >= 0) changedAt(index)
  })
  integrations.forEach((integration, index) => {
    if (source.toolRevision(integration.id) !== revisions[index]) changedAt(index)
  })
  return {
    settledAfter: async (toolName) => {
      if (!listing && integrations.some(({ slug }) => toolName.startsWith(`${slug}__`))) await lateNotice()
      await listing
    },
    stop: () => {
      isStopped = true
      unwatch()
    },
  }
}
