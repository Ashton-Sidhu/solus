import type { HistoryFindRequest, HistoryFindWindow, WireSessionLoadMessage } from '@solus/contracts/session-history'
import type { Message, Session } from '@solus/contracts/types'
import type { WorkspaceLifecycleStore } from '../../../contexts/workspace/workspace-lifecycle.store.svelte'

type ReadHistory = (request: HistoryFindRequest, extension?: {
  direction: 'older' | 'newer'; rows: WireSessionLoadMessage[]; older: string | null
}) =>
  ReturnType<WorkspaceLifecycleStore['readFindHistory']>

interface DetachedHistory extends HistoryFindWindow {
  sessionId: string
  anchorId?: string
  before: string
  firstRecentMessage: Message | undefined
  messages: Message[]
  rows: WireSessionLoadMessage[]
}

/** A view's detached history sits before the live rows and has its own cursors. */
export class ConversationHistoryWindow {
  private window = $state.raw<DetachedHistory | null>(null)
  private readSequence = 0
  loading = $state<'older' | 'newer' | null>(null)
  error = $state<{ direction: 'older' | 'newer'; message: string } | null>(null)

  forSession(session: Session | undefined): DetachedHistory | null {
    const window = this.window
    return window && session?.id === window.sessionId && session.historyCursor === window.before &&
      session.messages[0] === window.firstRecentMessage ? window : null
  }

  async jump(session: Session, target: Extract<HistoryFindRequest, { kind: 'jump' }>['target'],
    read: ReadHistory, wanted: () => boolean): Promise<'loaded' | 'missing' | 'unsupported' | 'stale'> {
    const sequence = ++this.readSequence
    this.loading = null
    this.error = null
    const result = await read({ kind: 'jump', target })
    if (!result || sequence !== this.readSequence || !wanted() || session.historyCursor !== result.before) return 'stale'
    if (result.page.findWindow === undefined) return 'unsupported'
    if (!result.page.findWindow || !result.transcript || !result.rows) return 'missing'
    this.window = {
      sessionId: session.id, before: result.before, firstRecentMessage: session.messages[0],
      ...result.page.findWindow, anchorId: result.page.findAnchorId, messages: result.transcript.messages,
      rows: result.rows,
    }
    return 'loaded'
  }

  async loadGap(session: Session, direction: 'older' | 'newer', read: ReadHistory, wanted: () => boolean) {
    const window = this.forSession(session)
    const cursor = window?.[direction]
    if (!window || !cursor || this.loading) return
    const sequence = ++this.readSequence
    this.loading = direction
    this.error = null
    try {
      const result = await read({ kind: 'gap', cursor }, { direction, rows: window.rows, older: window.older })
      if (sequence !== this.readSequence || !wanted() || window !== this.forSession(session)) return
      if (!result?.page.findWindow || !result.transcript || !result.rows || result.page.findWindow[direction] === cursor) {
        throw new Error('Could not load skipped activity.')
      }
      this.window = {
        ...window, [direction]: result.page.findWindow[direction],
        messages: result.transcript.messages, rows: result.rows,
      }
    } catch (error) {
      if (sequence === this.readSequence && wanted()) this.error = {
        direction, message: error instanceof Error ? error.message : 'Could not load skipped activity.',
      }
    } finally {
      if (sequence === this.readSequence) this.loading = null
    }
  }
}
