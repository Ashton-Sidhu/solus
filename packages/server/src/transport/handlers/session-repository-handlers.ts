import { z } from 'zod'
import { readSessionStorage } from '../../data/sessions/session-storage'
import type { SessionBundleTransfers } from '../../sync/sessions/session-bundle-transfers'
import type { SessionBundleReceipts } from '../../sync/sessions/session-bundle-receipts'
import type { SessionArchiveWriter } from '../../sync/sessions/session-archive-writer'
import type { SolusServer } from '../server'
import type { SessionRuntime } from '../../execution/session-runtime'

/** A bundle contains full provider bodies, so each call needs prompt standing on the session (the access policy checks it). */
export function registerSessionRepositoryHandlers(
  server: SolusServer, transfers: SessionBundleTransfers, runtime: SessionRuntime, archive: SessionArchiveWriter,
  receipts: Pick<SessionBundleReceipts, 'open'>,
): void {
  server.register('sessionPrepare', ([request], handlerCtx) => {
    if (!runtime.sessionSync) throw new Error('Session sync is unavailable.')
    return runtime.sessionSync.prepare(request, handlerCtx.actor, handlerCtx.deviceId)
  })
  server.register('sessionRepositoryBundle', async ([request]) => {
    const { sessionId, have } = z.object({ sessionId: z.string().min(1), have: z.string().regex(/^[a-f0-9]{40}$/).nullable() }).parse(request)
    if (!await archive.waitForSession(sessionId, 30_000)) {
      return { state: 'commit-failed' as const }
    }
    const row = readSessionStorage(sessionId)
    if (!row?.head) return { state: 'no-repository' as const }
    return transfers.start(sessionId, row.repository, have)
  })
  // The host that pulled the session holds the newer copy now (docs/plans/continue-on-another-host.md decision 14).
  server.register('sessionNewerCopy', ([request]) => {
    const { sessionId, hostId } = z.object({ sessionId: z.string().min(1).max(256), hostId: z.string().min(1).max(256) }).parse(request)
    if (!runtime.sessionSync) throw new Error('Session sync is unavailable.')
    runtime.sessionSync.markNewerCopy(sessionId, hostId)
  })

  // Host to host: a source host pushes the session here (docs/plans/continue-on-another-host.md decision 5).
  server.register('sessionRepositoryReceive', async ([request]) => {
    const { sessionId, size, head } = z.object({ sessionId: z.string().min(1).max(256), size: z.number().int().positive(), head: z.string().regex(/^[a-f0-9]{40}$/) }).parse(request)
    return receipts.open(sessionId, size, head)
  })
}
