import { track } from '../../lib/analytics'
import { requestInputFocus } from '../../lib/inputFocus'
import { toasts } from '../../lib/toasts'
import type { WorkspaceContext } from './workspace.context.svelte'
import { rpcErrorCode } from '@solus/client-core/rpc-error'
import { REQUEST_NOT_ANSWERABLE_CODE, requestExpiryText } from '@solus/contracts/types'
import { beginQuestionSubmission } from './question-submissions'
import { expireRequest, recoverQuestionRemarks } from './session.utils'
import { chooseStart, runHost } from './run-location'
import { uploadFileObjects } from '../../components/input/lib/attachment-uploads.svelte'
import { LOCAL_SERVER_ID } from '@solus/client-core/known-host'
import type { HostApi } from '@solus/client-core/host-api'
import type { IpcContext, Session } from '@solus/contracts/types'
import { mayWorkLocallyDuringSetup } from '@solus/contracts/setup-card'

type SessionControlsWorkspace = Pick<WorkspaceContext,
  | 'apiFor'
  | 'ctxFor'
  | 'dispatch'
  | 'eventReducer'
  | 'goalSync'
  | 'sessionFor'
  | 'tabs'
>

export class SessionControls {
  constructor(private readonly workspace: SessionControlsWorkspace) {}

  recoverWorktreeSetup(tabId: string, workLocally: boolean): void {
    const session = this.workspace.sessionFor(tabId)
    if (!session) return
    if (workLocally && session.statusCard && mayWorkLocallyDuringSetup(session.statusCard)) {
      const sessionId = this.workspace.ctxFor(tabId).session.sessionId
      this.workspace.apiFor(tabId).continueSetupLocally(sessionId).then((accepted) => {
        if (accepted) session.run.location = chooseStart(session.run.location, { kind: 'checkout' })
      }, (error: Error) => toasts.error(`Could not work locally: ${error.message}`))
      requestInputFocus({ tabId })
      return
    }
    if (session.status !== 'failed' || session.statusCard?.recovery !== 'worktree') return
    if (workLocally) session.run.location = chooseStart(session.run.location, { kind: 'checkout' })
    session.statusCard = null
    this.workspace.dispatch.retryLastMessage(tabId, true)
    requestInputFocus({ tabId })
  }

  retrySyncSetup(tabId: string): void {
    const session = this.workspace.sessionFor(tabId)
    if (!session || session.status !== 'failed' || session.statusCard?.recovery !== 'sync') return
    session.statusCard = null
    this.workspace.dispatch.retryLastMessage(tabId, true)
    requestInputFocus({ tabId })
  }

  async respondPermission(tabId: string, questionId: string, optionId: string, feedback?: string): Promise<boolean> {
    const ctx = this.workspace.ctxFor(tabId)
    let answered: boolean
    try {
      answered = await this.workspace.apiFor(tabId).respondPermission(ctx, ctx.session.sessionId, questionId, optionId, undefined, feedback)
    } catch (error) {
      this.refuseAnswer(tabId, questionId, error)
      return false
    }
    if (!answered) {
      toasts.error("You can't answer this request")
      return false
    }
    track('permission_responded', { decision: optionId })
    const session = this.workspace.sessionFor(tabId)
    if (!session) return true
    const idx = session.permissionQueue.findIndex((p) => p.questionId === questionId)
    if (idx !== -1) session.permissionQueue.splice(idx, 1)
    requestInputFocus({ tabId })
    return true
  }

  async remindTurnAuthor(tabId: string, questionId: string): Promise<boolean> {
    const ctx = this.workspace.ctxFor(tabId)
    try {
      return await this.workspace.apiFor(tabId).sessionRequestRemind(ctx.session.sessionId, questionId)
    } catch (error) {
      toasts.error(error instanceof Error ? error.message : 'Solus could not send the reminder')
      return false
    }
  }

  async respondQuestion(tabId: string, questionId: string, answers: Record<string, string>): Promise<boolean> {
    const session = this.workspace.sessionFor(tabId)
    const question = session?.questionQueue.find((request) => request.questionId === questionId)
    if (!session || !question || question.expired) return false
    const ctx = this.workspace.ctxFor(tabId)
    const standard = !question.kind || question.kind === 'standard'
    const finish = standard ? beginQuestionSubmission(session, questionId) : undefined
    if (finish === null) return false
    try {
      if (standard) requestInputFocus({ tabId })
      const answered = await this.workspace.apiFor(tabId).respondQuestion(ctx, ctx.session.sessionId, questionId, answers)
      if (!answered) {
        toasts.error("You can't answer this question")
        return false
      }
      const idx = session.questionQueue.findIndex((q) => q.questionId === questionId)
      if (idx !== -1) session.questionQueue.splice(idx, 1)
      if (!standard && session === this.workspace.sessionFor(tabId)) requestInputFocus({ tabId })
      return true
    } catch (error) {
      if (session === this.workspace.sessionFor(tabId)) this.refuseAnswer(tabId, questionId, error)
      return false
    } finally {
      finish?.()
    }
  }

  async dismissQuestion(tabId: string, questionId: string, answers: Record<string, string>, unsentFiles: File[]): Promise<boolean> {
    const session = this.workspace.sessionFor(tabId)
    const question = session?.questionQueue.find((request) => request.questionId === questionId)
    if (!session || !question) return false
    const api = this.workspace.apiFor(tabId)
    const ctx = this.workspace.ctxFor(tabId)
    if (!await this.respondQuestion(tabId, questionId, answers)) return false
    recoverQuestionRemarks(session, question)
    if (unsentFiles.length) void this.returnFilesToDraft(session, api, ctx, unsentFiles)
    return true
  }

  private async returnFilesToDraft(session: Session, api: HostApi, ctx: IpcContext, files: File[]): Promise<void> {
    const serverId = runHost(session.run) ?? LOCAL_SERVER_ID
    for (const file of files) {
      try {
        session.prompt.attachments.push(...await uploadFileObjects(api, ctx, serverId, [file]))
      } catch (error) {
        toasts.error(`Couldn't return ${file.name} to your message`, { description: error instanceof Error ? error.message : String(error) })
      }
    }
  }

  private refuseAnswer(tabId: string, questionId: string, error: unknown): void {
    if (error instanceof Error && rpcErrorCode(error) === REQUEST_NOT_ANSWERABLE_CODE) {
      const session = this.workspace.sessionFor(tabId)
      if (session) expireRequest(session, questionId, 'closed')
      toasts.error('This request is no longer open', { description: requestExpiryText('closed') })
      return
    }
    toasts.error("Couldn't send answer", { description: String(error) })
  }

  interruptSession(sessionId: string, opts: { notice?: boolean } = {}): void {
    if (opts.notice !== false) this.workspace.goalSync.pauseForInterrupt(sessionId)
    this.workspace.eventReducer.interruptSession(sessionId, opts)
    track('session_interrupted', {})
  }

  interruptTabSession(tabId: string, opts: { notice?: boolean } = {}): void {
    const sessionId = this.workspace.tabs[tabId]?.sessionId
    if (sessionId) this.interruptSession(sessionId, opts)
  }
}
