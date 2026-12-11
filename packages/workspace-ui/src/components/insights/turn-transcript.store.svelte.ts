import { SvelteMap } from 'svelte/reactivity'
import { serverConnections } from '@solus/client-core/server-connections'
import type { MetricsSpan } from '@solus/contracts/observability-types'
import type { Message } from '@solus/contracts/types'
import type { WorkspaceContext } from '../../contexts/workspace/workspace.context.svelte'
import { loadSessionTranscript } from '../../contexts/workspace/session-transcript'
import { readTurnRows } from './lib/turn-transcript-rows'

const PAGE_TURNS = 10
const KEPT_TRANSCRIPTS = 8

export type TurnTranscript =
  | { status: 'loading' }
  | { status: 'ready'; messages: Message[]; projectPath: string; readAt: number }
  | { status: 'missing' }
  | { status: 'failed' }

class TurnTranscriptStore {
  private readonly reads = new SvelteMap<string, TurnTranscript>()

  transcript(traceId: string): TurnTranscript | null {
    return this.reads.get(traceId) ?? null
  }

  async load(workspace: WorkspaceContext, serverId: string, root: MetricsSpan): Promise<void> {
    const { traceId, sessionId } = root
    const known = this.reads.get(traceId)
    if (!sessionId || known?.status === 'loading') return
    if (known?.status === 'ready' && root.endedAt != null && known.readAt >= root.endedAt) return
    if (known?.status !== 'ready') this.reads.set(traceId, { status: 'loading' })
    this.reads.set(traceId, await this.read(workspace, serverId, sessionId, root).catch((): TurnTranscript => ({ status: 'failed' })))
    for (const oldest of [...this.reads.keys()].slice(0, Math.max(0, this.reads.size - KEPT_TRANSCRIPTS))) {
      if (oldest !== traceId) this.reads.delete(oldest)
    }
  }

  private async read(workspace: WorkspaceContext, serverId: string, sessionId: string, root: MetricsSpan): Promise<TurnTranscript> {
    const api = serverConnections.apiFor(serverId)
    const readAt = Date.now()
    const meta = await api.getSessionInfo(sessionId)
    if (!meta) return { status: 'missing' }
    const rows = await readTurnRows(
      ({ before, find }) =>
        api.loadSessionPage({
          sessionId,
          projectPath: meta.projectPath,
          provider: meta.provider,
          turnLimit: PAGE_TURNS,
          before,
          find,
          deferArtifactHtml: true,
          replyLayout: true,
        }),
      root,
    )
    if (!rows || rows.length === 0) return { status: 'missing' }
    const { messages } = await loadSessionTranscript(workspace, {
      sessionId,
      loadPath: meta.projectPath,
      displayCwd: meta.cwd,
      provider: meta.provider,
      ctx: workspace.ctxForSessionRecord(sessionId),
      history: Promise.resolve(rows),
      serverId,
    })
    return { status: 'ready', messages, projectPath: meta.cwd, readAt }
  }
}

export const turnTranscriptStore = new TurnTranscriptStore()
