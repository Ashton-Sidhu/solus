import { cutText } from '@solus/contracts/text-cut'
import { attachmentPromptPath, composeAttachmentContext, composeFileRefs, measureImageAttachments } from './prompt-composer'
import type { IpcContext, Message, Session, OutboundPrompt, Prompt, PromptFileRef, PromptImageRef, PromptDelivery } from '@solus/contracts/types'
import type { QueueAttachment } from '@solus/contracts/session-queue'
import { parseReviewCommand, reviewGuideKeyForTarget, reviewGuideTargetId } from '@solus/contracts/review'
import { sendRateLimitedNow } from '../../lib/rate-limit-actions'
import { serversStore } from '../connections/servers.store.svelte'
import { hosts } from '../hosts/hosts.svelte'
import { hostHasManagedCompute } from '../../components/servers/lib/managed-host'
import { type IssueSnapshot } from '@solus/contracts/task-types'
import { toasts } from '../../lib/toasts'
import { ownedTaskId } from './session-draft.svelte'
import { nextMsgId } from './session.utils'
import { uuid } from '@solus/contracts/uuid'
import { isSessionBusyStatus, isSteerableStatus, worktreeProjectRoot } from '@solus/contracts/types'
import { requestConversationScrollToBottom } from './session-plan-operations'
import { track } from '../../lib/analytics'
import { requestInputFocus } from '../../lib/inputFocus'
import { afterPaint } from '../../lib/after-paint'
import { serverConnections } from '@solus/client-core/server-connections'
import { LOCAL_SERVER_ID } from '@solus/client-core/known-host'
import { localApi } from '@solus/client-core/local-api'
import { sendOutbox, classifySendFailure, type OutboxRecord } from '@solus/client-core/send-outbox'
import { rpcErrorCode } from '@solus/client-core/rpc-error'
import { SESSION_DIVERGED } from '@solus/contracts/session-repositories'
import { sessionListStore } from './session-list.store.svelte'
import { SEAT_REQUIRED_CODE } from '@solus/contracts/seats'
import { turnRefusalSchema } from '@solus/contracts/organization-scope'
import { seatProviderOf, seatsStore } from '../seats/seats.store.svelte'
import { turnRefusalStore } from '../connections/turn-refusal.store.svelte'
import { clearSettledCards, dropRequestsDeclinedByMessage } from './settled-cards'
import { showPendingWorktreeSetup } from './pending-setup-card'
import { hasSessionStarted } from '../../lib/sessionUtils'
import { hasHostCapability } from '@solus/client-core/host-capabilities'
import { copiedProjectFiles, copiesProject as runCopiesProject, delegatedGithubCredential, dispatchProject, dispatchRepository } from '../../components/servers/run-on'
import { buildRemoteDispatchCard } from '../../lib/remote-dispatch-card'
import { reviewGuideStore } from '../../components/review/review-guide.store.svelte'
import { directReviewRequest } from '../../components/review/lib/direct-review-command'
import { resolveReviewAgent } from '../../lib/reviewAgent'
import { attachmentUploads } from '../../components/input/lib/attachment-uploads.svelte'
import { presenceStore } from '../presence/presence.store.svelte'
import { otherPerson } from '../../components/presence/lib/actor-name'

function deliveryFor(session: Session, asked: PromptDelivery): PromptDelivery {
  if (asked !== 'steer') return asked
  const host = runHost(session.run)
  return otherPerson(presenceStore.sessionRoom(host, session.id)?.activeTurn?.author, presenceStore.currentUserId(host)) ? 'queue' : asked
}
import type { WorkspaceContext } from './workspace.context.svelte'
import { checkoutGit, homeHost, runDirectoryName, isDispatch, openFolder, pendingClone, projectHome, runHost, worktreeBaseBranch } from './run-location'

type PromptDispatchWorkspace = Pick<WorkspaceContext,
  | 'activeTabId'
  | 'apiFor'
  | 'config'
  | 'ctxFor'
  | 'drafts'
  | 'environment'
  | 'eventReducer'
  | 'focusedSourceId'
  | 'promptComposer'
  | 'runHosts'
  | 'serverIdFor'
  | 'sessionFor'
  | 'settings'
  | 'tabIdForSession'
  | 'tabOrder'
  | 'tabs'
  | 'issuesStore'
>

export class PromptDispatch {
  constructor(private readonly workspace: PromptDispatchWorkspace) {}

  private hostDispatchAttempts = new Map<string, number>()
  private heldSends = new Map<string, Promise<void>>()

  private startDirectReview(
    tabId: string,
    prompt: string,
    request: NonNullable<ReturnType<typeof directReviewRequest>>,
    projectPath: string,
  ): void {
    const session = this.workspace.sessionFor(tabId)
    if (!session) return
    const sentAt = Date.now()
    const branch = this.workspace.environment.environmentFor(session.run).branch ?? 'detached'
    const reviewAgent = resolveReviewAgent(this.workspace.settings)
    const reviewGuideRef = {
      target: request.target,
      key: reviewGuideKeyForTarget(request.target, branch),
      ...reviewAgent,
    }
    session.messages.push({
      id: nextMsgId(),
      role: 'user',
      content: prompt,
      timestamp: sentAt,
    })
    session.messages.push({
      id: nextMsgId(),
      role: 'assistant',
      content: '',
      reviewGuideRef,
      timestamp: sentAt + 1,
    })
    session.status = 'running'
    session.currentActivity = 'Preparing review...'
    session.currentTurnStartedAt = sentAt
    session.lastSentAt = sentAt
    if (session.messages.length === 2 && !session.titleCustom) {
      session.title = cutText(prompt, 80)
    }
    session.prompt.attachments = []
    session.prompt.planRefs = []
    session.prompt.workRefs = []
    session.prompt.sessionRefs = []
    this.workspace.eventReducer.closeAgentConversationTurn(session)

    const serverId = this.workspace.serverIdFor(tabId)
    const targetId = reviewGuideTargetId(request.target)
    const unsubscribe = serverConnections.eventsFor(serverId).subscribe(
      'review.guideStatusChanged',
      (event) => {
        if (reviewGuideTargetId(event.target ?? request.target) !== targetId) return
        if (event.status === 'queued' || event.status === 'generating') {
          if (session.currentTurnStartedAt === sentAt) {
            session.status = 'running'
            session.currentActivity = event.step === 'writing'
              ? 'Writing review...'
              : event.step === 'analyzing'
                ? 'Analyzing changes...'
                : 'Preparing review...'
          }
          return
        }
        if (session.currentTurnStartedAt === sentAt) {
          session.status = 'completed'
          session.currentActivity = ''
        }
        unsubscribe()
      },
    )
    const repoRoot = worktreeProjectRoot(checkoutGit(session.run)?.repoRoot ?? projectPath)
    void reviewGuideStore.generate(
      this.workspace.apiFor(tabId),
      serverId,
      this.workspace.ctxFor(tabId),
      { repoRoot, key: reviewGuideRef.key, target: request.target },
      { ...reviewAgent, ...request, reportSessionLifecycle: true },
    ).catch((error) => {
      unsubscribe()
      if (session.currentTurnStartedAt === sentAt) {
        session.status = 'failed'
        session.currentActivity = ''
      }
      toasts.error('Review guide generation failed', {
        description: error instanceof Error ? error.message : String(error),
      })
    })
    requestConversationScrollToBottom(tabId)
  }

  promptTab(tabId: string, options: { prompt: string; displayPrompt: string; clientPromptId?: string; delivery?: PromptDelivery; queueAttachments?: QueueAttachment[]; queueAttachmentContext?: string; imageAttachments?: Array<{ mimeType: string; dataUrl: string }>; imageAttachmentRefs?: PromptImageRef[]; fileAttachmentRefs?: PromptFileRef[]; taskId?: string; goalObjective?: string }, onAccepted?: () => void): void {
    this.workspace.runHosts.followRunningHost(tabId)
    const api = this.workspace.apiFor(tabId)
    const promptSession = this.workspace.sessionFor(tabId)
    const watchedSessionId = promptSession?.id
    if (!promptSession || !watchedSessionId) return
    const outboxServerId = runHost(promptSession.run)
    if (options.clientPromptId) {
      sendOutbox.enqueue(outboxServerId, {
        clientPromptId: options.clientPromptId,
        sessionId: watchedSessionId,
        text: options.displayPrompt,
        enqueuedAt: Date.now(),
        payload: {
          prompt: options.prompt,
          displayPrompt: options.displayPrompt,
          delivery: options.delivery,
          goalObjective: options.goalObjective,
          imageAttachments: options.imageAttachments,
          imageAttachmentRefs: options.imageAttachmentRefs,
          fileAttachmentRefs: options.fileAttachmentRefs,
          queueAttachments: options.queueAttachments,
          queueAttachmentContext: options.queueAttachmentContext,
        },
      })
    }
    void api.watchSession({ sessionId: watchedSessionId }).catch((error) => {
      console.warn('[Solus] Session watch failed; the prompt still sends.', error)
    })
    const isQueued = promptSession.outboundPrompts.some((entry) => entry.clientPromptId === options.clientPromptId)
    const startTarget = worktreeBaseBranch(promptSession.run) ? null : this.workspace.config.pendingSessionStartTarget(tabId)
    Promise.resolve(startTarget)
      .then(() => this.resolveTaskOnItsHost(tabId, options))
      .then(async (resolved) => {
        const ctx = await this.sendContext(tabId)
        const session = this.workspace.sessionFor(tabId)
        if (!session) return
        if (options.clientPromptId && !isQueued && session.status !== 'connecting') {
          sendOutbox.remove(outboxServerId, options.clientPromptId)
          if (!session.prompt.text) session.prompt.text = options.displayPrompt
          return
        }
        const syncFields = this.workspace.runHosts.promptFields(session)
        this.workspace.runHosts.confirm(session.id)
        return api.prompt(ctx, { ...resolved, ...syncFields })
          .then((result) => {
            if (onAccepted && (result.disposition === 'started' || result.disposition === 'duplicate')) queueMicrotask(onAccepted)
            if (options.clientPromptId) sendOutbox.remove(outboxServerId, options.clientPromptId)
          })
      })
      .catch((err: Error) => {
        const session = this.workspace.sessionFor(tabId)
        if (options.clientPromptId) {
          if (classifySendFailure(err) === 'transient') {
            return
          }
          sendOutbox.remove(outboxServerId, options.clientPromptId)
          const outbound = session?.outboundPrompts.find(
            (prompt) => prompt.clientPromptId === options.clientPromptId,
          )
          if (outbound) {
            outbound.state = 'failed'
            outbound.error = err.message
          }
        }
        if (session) {
          this.workspace.eventReducer.handleError(session.id, { message: err.message, stderrTail: [], exitCode: null, elapsedMs: 0, toolCallCount: 0 })
          const seatProvider = seatProviderOf(session.run.provider)
          if (rpcErrorCode(err) === SEAT_REQUIRED_CODE && seatProvider) {
            seatsStore.noteRefusal(runHost(session.run), session.id, seatProvider)
          }
          const refusal = turnRefusalSchema.safeParse(rpcErrorCode(err))
          if (refusal.success && !session.prompt.text) {
            session.prompt.text = options.displayPrompt || options.prompt
          }
          if (refusal.success) turnRefusalStore.note({ serverId: runHost(session.run), sessionId: session.id, code: refusal.data, message: err.message })
          if (rpcErrorCode(err) === SESSION_DIVERGED) {
            sessionListStore.notePushRefused(serverConnections.resolveId(runHost(session.run)), session.id, true)
            if (!session.prompt.text) session.prompt.text = options.displayPrompt || options.prompt
          }
        }
      })
  }

  async redeliverOutboxPrompt(serverId: string, record: OutboxRecord): Promise<void> {
    const tabId = this.workspace.tabIdForSession(record.sessionId)
    if (!tabId || !record.payload) {
      sendOutbox.remove(serverId, record.clientPromptId)
      return
    }
    const session = this.workspace.sessionFor(tabId)
    const syncFields = session ? this.workspace.runHosts.promptFields(session) : undefined
    await this.workspace.apiFor(tabId).prompt(await this.sendContext(tabId), {
      ...syncFields,
      prompt: record.payload.prompt,
      displayPrompt: record.payload.displayPrompt || record.text,
      clientPromptId: record.clientPromptId,
      delivery: record.payload.delivery === 'steer' ? 'steer' : 'queue',
      goalObjective: record.payload.goalObjective,
      imageAttachments: record.payload.imageAttachments,
      imageAttachmentRefs: record.payload.imageAttachmentRefs,
      fileAttachmentRefs: record.payload.fileAttachmentRefs,
      queueAttachments: record.payload.queueAttachments,
      queueAttachmentContext: record.payload.queueAttachmentContext,
    })
  }

  private async sendContext(tabId: string): Promise<IpcContext> {
    const ctx = this.workspace.ctxFor(tabId)
    const session = this.workspace.sessionFor(tabId)
    if (!session) return ctx
    if (!ctx.session.repository) {
      if (isDispatch(session.run) && session.agentSessionId === null) await this.addMemberFolders(ctx, session.run)
      return ctx
    }
    const [credential, files] = await Promise.all([
      delegatedGithubCredential(runHost(session.run)),
      copiedProjectFiles(session.run),
    ])
    const project = await dispatchProject(session.run, ctx.session.projectId, files)
    if (credential) ctx.session.repository.credential = credential
    if (project.workingFiles.length > 0) ctx.session.repository.files = project.workingFiles
    if (project.members.length > 0) {
      if (credential) for (const member of project.members) if (member.repository) member.repository.credential = credential
      ctx.session.projectMemberFolders = project.members
    }
    return ctx
  }

  private async addMemberFolders(ctx: IpcContext, run: Session['run']): Promise<void> {
    const project = await dispatchProject(run, ctx.session.projectId, [])
    if (project.members.length === 0) return
    const credential = await delegatedGithubCredential(runHost(run))
    if (credential) for (const member of project.members) if (member.repository) member.repository.credential = credential
    ctx.session.projectMemberFolders = project.members
  }

  private async resolveTaskOnItsHost<T extends { taskId?: string; taskSnapshot?: IssueSnapshot }>(
    tabId: string,
    options: T,
  ): Promise<T> {
    const session = this.workspace.sessionFor(tabId)
    if (!session) return options
    if (session.agentSessionId) {
      return isDispatch(session.run) ? this.attachTaskSnapshot(session, options) : options
    }
    if (!options.taskId) return options
    const taskServerId = homeHost(session.run)
    try {
      const { task, snapshot } = await this.workspace.issuesStore.prepareForSession(taskServerId, {
        issueId: options.taskId,
        includeSnapshot: isDispatch(session.run),
      })
      if (!task) return options
      let preparedSnapshot = snapshot
      if (session.prReview) {
        try {
          await this.workspace.issuesStore.get(task.id).link({
            kind: 'pr',
            targetScope: projectHome(session.run)?.path ?? runDirectoryName(session.run),
            targetKey: String(session.prReview.number),
            title: `#${session.prReview.number} ${session.prReview.title}`,
            automatic: true,
          })
          if (snapshot) {
            preparedSnapshot = await this.workspace.issuesStore.get(task.id).dispatchSnapshot(taskServerId)
          }
        } catch (error) {
          console.warn('[Solus] PR task link failed; the prompt will still send.', error)
        }
      }
      return preparedSnapshot ? { ...options, taskSnapshot: preparedSnapshot } : options
    } catch (error) {
      console.warn('[Solus] Task host binding failed; the prompt will run without a task.', error)
      return { ...options, taskId: undefined }
    }
  }

  private async attachTaskSnapshot<T extends { taskId?: string; taskSnapshot?: IssueSnapshot }>(
    session: Session,
    options: T,
  ): Promise<T> {
    const taskId = ownedTaskId(this.workspace.issuesStore, session)
    if (!taskId) return options
    try {
      const snapshot = await this.workspace.issuesStore
        .get(taskId)
        .dispatchSnapshot(homeHost(session.run))
      return snapshot ? { ...options, taskId, taskSnapshot: snapshot } : options
    } catch (error) {
      console.warn('[Solus] Task snapshot refresh failed; the packet stays stale this.workspace turn.', error)
      return options
    }
  }

  sendMessage(
    prompt: string,
    projectPath?: string,
    tabId?: string,
    delivery: PromptDelivery = 'steer',
    onAccepted?: () => void,
  ): boolean {
    const focusedSourceId = this.workspace.focusedSourceId
    if (!tabId && focusedSourceId && this.workspace.drafts.sessionDrafts.has(focusedSourceId)) {
      const targetTabId = this.workspace.drafts.startSessionDraft(focusedSourceId)
      if (!targetTabId) return false
      return this.sendMessage(prompt, projectPath, targetTabId, delivery)
    }
    if (!tabId && this.workspace.tabOrder.length === 0) return false
    const targetTabId = tabId ?? this.workspace.activeTabId
    const tab = this.workspace.tabs[targetTabId]
    const session = this.workspace.sessionFor(targetTabId)
    if (!tab || !session) return false
    if (session.status === 'connecting') return false
    if (session.readOnlyReason) return false

    if (
      localApi.getPlatform() === 'web'
      && !hosts.hasExecution(runHost(session.run))
      && !pendingClone(session.run)
    ) {
      window.dispatchEvent(new CustomEvent('solus:open-server-connect'))
      toasts.info('Connect a host to start working')
      return false
    }

    const resolvedPath = projectPath || runDirectoryName(session.run)
    if (
      !pendingClone(session.run)
      && runHost(session.run) !== LOCAL_SERVER_ID
      && !resolvedPath
    ) {
      toasts.error('Choose a project on the remote host before sending')
      return false
    }

    clearSettledCards(session)
    if (deliveryFor(session, delivery) !== 'queue') dropRequestsDeclinedByMessage(session)

    if (needsHostPreparation(session) || this.workspace.runHosts.isStarting(session.id)) {
      session.currentTurnStartedAt = Date.now()
      session.status = 'connecting'
      void this.prepareHostDispatchAndSend(targetTabId, prompt, resolvedPath, delivery, onAccepted)
      return true
    }
    return this.dispatchPrompt(targetTabId, session, prompt, resolvedPath, delivery, onAccepted)
  }

  private dispatchPrompt(
    targetTabId: string,
    session: Session,
    prompt: string,
    resolvedPath: string,
    asked: PromptDelivery,
    onAccepted?: () => void,
  ): boolean {
    const isBusy = isSessionBusyStatus(session.status) || !!session.queueHeld || session.outboundPrompts.some((entry) => !!entry.queueId)
    const delivery = deliveryFor(session, asked)
    const input = session.prompt
    const directReview = directReviewRequest(prompt)
    if (directReview) {
      if (isBusy) {
        toasts.info('Wait for the current turn to finish before starting a review')
        return false
      }
      this.startDirectReview(targetTabId, prompt, directReview, resolvedPath)
      return true
    }
    if (parseReviewCommand(prompt)?.mode === 'pr') {
      toasts.error('A pull request URL is required', {
        description: 'Use /review:pr followed by a GitHub pull request URL.',
      })
      return false
    }

    measureImageAttachments(input.attachments)
    const sent: Prompt = {
      text: prompt,
      attachments: [...input.attachments],
      planRefs: [...input.planRefs],
      workRefs: [...input.workRefs],
      sessionRefs: [...input.sessionRefs],
    }
    const isUploading = attachmentUploads.isUploading(sent.attachments)
    const imageAttachments = this.workspace.promptComposer.composeImages(sent)
    const clientPromptId = uuid()
    const attachments = input.attachments.length > 0
      ? input.attachments.map((attachment) => ({ ...attachment }))
      : undefined
    const planRefs = input.planRefs.length > 0 ? [...input.planRefs] : undefined
    const workRefs = input.workRefs.length > 0 ? [...input.workRefs] : undefined
    const sessionRefs = input.sessionRefs.length > 0 ? [...input.sessionRefs] : undefined

    const title = session.messages.length === 0 && !session.titleCustom
      ? (cutText(prompt, 80))
      : session.title

    if (resolvedPath !== runDirectoryName(session.run)) {
      session.run.location = openFolder(session.run.location, { serverId: runHost(session.run), path: resolvedPath }, { keepProject: isDispatch(session.run) })
    }
    session.run.provider = session.run.provider ?? this.workspace.settings.activeAgent
    if (!isBusy && !session.agentSessionId && !session.handoffPending) session.threadProvider = session.run.provider

    const isFirstMessage = session.messages.length === 0 || (session.forked && !session.forkedFromSessionId)
    const opensTranscript = !hasSessionStarted(session)
    const agent = session.run.provider ?? this.workspace.settings.activeAgent
    if (isFirstMessage) track('conversation_started', { agent })
    session.lastSentAt = Date.now()
    track('message_sent', { agent, is_first_message: isFirstMessage, permission_mode: session.run.permissionMode, attachment_count: input.attachments.length, image_count: imageAttachments.length, plan_ref_count: planRefs?.length ?? 0, work_ref_count: workRefs?.length ?? 0, session_ref_count: sessionRefs?.length ?? 0, has_slash_command: prompt.startsWith('/'), delivery: isBusy ? (isSteerableStatus(session.status) && delivery === 'steer' ? 'steer' : 'queue') : 'immediate', is_remote_host: runHost(session.run) !== LOCAL_SERVER_ID })

    if (isBusy) {
      session.title = title
      const outbound: OutboundPrompt = {
        clientPromptId,
        text: prompt,
        state: isSteerableStatus(session.status) && delivery === 'steer' ? 'steering' : 'queueing',
        enqueuedAt: Date.now(),
      }
      if (imageAttachments.length > 0) outbound.images = imageAttachments
      if (attachments) outbound.attachments = attachments
      if (planRefs) outbound.planRefs = planRefs
      if (workRefs) outbound.workRefs = workRefs
      if (sessionRefs) outbound.sessionRefs = sessionRefs
      session.outboundPrompts.push(outbound)
      input.attachments = []
      input.planRefs = []
      input.workRefs = []
      input.sessionRefs = []
    } else {
      const sentAt = session.currentTurnStartedAt ?? Date.now()
      const userMsg: Message = {
        id: clientPromptId,
        role: 'user' as const,
        content: prompt,
        timestamp: sentAt,
        clientPromptId,
        attachments,
        planRefs,
        workRefs,
        sessionRefs,
      }
      session.providerStartup = { provider: agent, phase: 'starting' }
      session.currentTurnStart = isFirstMessage ? 'fresh' : 'follow_up'
      session.currentTurnStartedAt = sentAt
      session.currentActivity = isUploading
        ? 'Uploading attachments...'
        : session.currentTurnStart === 'fresh' ? 'Starting session...' : 'Resuming...'
      session.status = 'connecting'
      showPendingWorktreeSetup(session)
      session.title = title
      input.attachments = []
      input.planRefs = []
      input.workRefs = []
      input.sessionRefs = []
      session.progress = null
      session.retryAttempt = 1
      session.terminalFailure = null
      session.messages.push(userMsg)
      this.workspace.eventReducer.closeAgentConversationTurn(session)
    }

    const promptTaskId = ownedTaskId(this.workspace.issuesStore, session)
    const goalObjective = session.pendingGoalObjective ?? undefined
    const send = () => {
      const fullPrompt = this.workspace.promptComposer.compose(prompt, sent, session)
      const runServerId = serverConnections.resolveId(runHost(session.run))
      const imagePayload = this.workspace.promptComposer.composeImagePayload(
        sent,
        runServerId,
        hasHostCapability(serverConnections.cachedCapabilitiesFor(runServerId), 'attachUpload'),
      )
      const landed = sent.attachments.length > 0 ? sent.attachments : undefined
      this.promptTab(targetTabId, {
        prompt: fullPrompt,
        displayPrompt: prompt,
        queueAttachments: landed?.map((attachment) => ({ id: attachment.id, name: attachment.name, type: attachment.type,
          hostPath: attachmentPromptPath(attachment, runHost(session.run)) || undefined,
          dataUrl: attachment.type === 'image' && !attachment.hostPath ? attachment.dataUrl : undefined, mimeType: attachment.mimeType, size: attachment.size,
          context: attachment.type === 'image' ? undefined : composeAttachmentContext([attachment], runHost(session.run)) })),
        queueAttachmentContext: landed ? composeAttachmentContext(landed.filter((item) => item.type !== 'image'), runHost(session.run)) : undefined,
        clientPromptId,
        delivery,
        imageAttachments: imagePayload.inline,
        imageAttachmentRefs: imagePayload.refs,
        fileAttachmentRefs: composeFileRefs(sent.attachments, runServerId),
        taskId: promptTaskId,
        goalObjective,
      }, isBusy ? undefined : onAccepted)
    }
    const before = this.heldSends.get(session.id)
    if (isUploading || before) this.sendWhenUploaded(targetTabId, session, sent, { clientPromptId, isQueued: isBusy, before }, send)
    else this.sendAfterPaint(targetTabId, session, send)
    requestConversationScrollToBottom(targetTabId, { firstMessageId: opensTranscript && !isBusy ? clientPromptId : undefined })
    return true
  }

  private sendWhenUploaded(
    tabId: string,
    session: Session,
    sent: Prompt,
    pending: { clientPromptId: string; isQueued: boolean; before: Promise<void> | undefined },
    send: () => void,
  ): void {
    const held = (pending.before ?? Promise.resolve())
      .then(() => Promise.all(sent.attachments.map((attachment) => attachmentUploads.landed(attachment))))
      .then((outcomes) => {
        if (this.workspace.sessionFor(tabId) !== session) return
        sent.attachments = outcomes.flatMap((outcome, index) => {
          if (outcome.status === 'landed') return [outcome.attachment]
          const attachment = sent.attachments[index]
          return attachmentUploads.stateFor(attachment.id)?.status === 'failed' ? [attachment] : []
        })
        const failure = outcomes.find((outcome) => outcome.status === 'failed')
        const outbound = session.outboundPrompts.find((entry) => entry.clientPromptId === pending.clientPromptId)
        const isWithdrawn = pending.isQueued ? !outbound : session.status !== 'connecting'
        if (failure?.status === 'failed' || isWithdrawn) {
          this.returnUnsent(session, sent, { ...pending, outbound, isWithdrawn, failure: failure?.status === 'failed' ? failure.message : null })
          return
        }
        this.showLandedAttachments(session, sent, pending)
        send()
      })
      .catch((error) => console.warn('[Solus] A send that waited for its uploads failed.', error))
    const settled: Promise<void> = held.finally(() => {
      if (this.heldSends.get(session.id) === settled) this.heldSends.delete(session.id)
    })
    this.heldSends.set(session.id, settled)
  }

  unsentPrompt(session: Session): Message | undefined {
    const message = session.messages.findLast((row) => row.role === 'user')
    if (!message?.clientPromptId) return undefined
    const isHeld = session.status === 'connecting' && this.heldSends.has(session.id)
    return isHeld || sendOutbox.entriesFor(runHost(session.run)).some((record) => record.clientPromptId === message.clientPromptId)
      ? message : undefined
  }

  private sendAfterPaint(tabId: string, session: Session, send: () => void): void {
    const painted = afterPaint().then(() => {
      if (this.workspace.sessionFor(tabId) === session) send()
    })
    const settled: Promise<void> = painted.finally(() => {
      if (this.heldSends.get(session.id) === settled) this.heldSends.delete(session.id)
    })
    this.heldSends.set(session.id, settled)
  }

  private returnUnsent(
    session: Session,
    sent: Prompt,
    unsent: { isQueued: boolean; outbound: OutboundPrompt | undefined; isWithdrawn: boolean; failure: string | null },
  ): void {
    if (unsent.outbound) session.outboundPrompts.splice(session.outboundPrompts.indexOf(unsent.outbound), 1)
    if (!(unsent.isWithdrawn && unsent.isQueued)) this.returnToComposer(session, sent)
    if (unsent.failure === null || unsent.isWithdrawn) return
    const message = `An attachment did not upload, so the message was not sent: ${unsent.failure}`
    if (unsent.isQueued) toasts.error(message)
    else this.workspace.eventReducer.handleError(session.id, { message, stderrTail: [], exitCode: null, elapsedMs: 0, toolCallCount: 0 })
  }

  private showLandedAttachments(session: Session, sent: Prompt, pending: { clientPromptId: string; isQueued: boolean }): void {
    const shown = pending.isQueued
      ? session.outboundPrompts.find((entry) => entry.clientPromptId === pending.clientPromptId)?.attachments
      : session.messages.find((message) => message.clientPromptId === pending.clientPromptId)?.attachments
    for (const attachment of shown ?? []) {
      const landed = sent.attachments.find((item) => item.id === attachment.id)
      if (!landed?.hostPath) continue
      attachment.hostPath = landed.hostPath
      attachment.path = landed.path
    }
    if (!pending.isQueued && session.currentActivity === 'Uploading attachments...') {
      session.currentActivity = session.currentTurnStart === 'fresh' ? 'Starting session...' : 'Resuming...'
    }
  }

  private returnToComposer(session: Session, sent: Prompt): void {
    const input = session.prompt
    if (!input.text) input.text = sent.text
    input.attachments.push(...sent.attachments)
    input.planRefs.push(...sent.planRefs)
    input.workRefs.push(...sent.workRefs)
    input.sessionRefs.push(...sent.sessionRefs)
  }

  private async prepareHostDispatchAndSend(
    tabId: string,
    prompt: string,
    resolvedPath: string,
    delivery: PromptDelivery,
    onAccepted?: () => void,
  ): Promise<void> {
    const tab = this.workspace.tabs[tabId]
    const session = this.workspace.sessionFor(tabId)
    if (!tab || !session) return
    const location = session.run.location
    const clone = pendingClone(session.run)
    const copiesProject = runCopiesProject(session.run)
    const serverId = runHost(session.run)
    const attempt = (this.hostDispatchAttempts.get(tabId) ?? 0) + 1
    this.hostDispatchAttempts.set(tabId, attempt)
    const superseded = () =>
      this.hostDispatchAttempts.get(tabId) !== attempt || this.workspace.sessionFor(tabId) !== session
    const bailIfStale = (): boolean => {
      if (superseded()) return true
      if (session.status === 'connecting' && session.run.location === location) return false
      session.statusCard = null
      if (!session.prompt.text) session.prompt.text = prompt
      return true
    }
    let activeStep: 'connection' | 'repository' = 'connection'
    let hostLabel = hosts.get(serverId).name ?? serverId
    requestConversationScrollToBottom(tabId)

    try {
      if (clone && !dispatchRepository(clone)) {
        activeStep = 'repository'
        throw new Error('This repository does not have a cloneable remote.')
      }
      if (hostHasManagedCompute(serversStore.hostFor(serverId)) && serversStore.readinessFor(serverId).readiness !== 'ready') {
        session.statusCard = buildRemoteDispatchCard({ tabId, copiesProject, hostLabel, phase: 'connecting' })
        const started = await serversStore.startManagedHost(serverId)
        if (bailIfStale()) return
        if (!started) throw new Error('The Cloud host did not start. Try again, or choose another host.')
      }
      serverConnections.ensure(serverId)
      session.statusCard = buildRemoteDispatchCard({ tabId, copiesProject, hostLabel, phase: 'connecting' })
      await serverConnections.capabilitiesFor(serverId)
      if (bailIfStale()) return
      session.statusCard = buildRemoteDispatchCard({ tabId, copiesProject, hostLabel, phase: clone ? 'repository' : 'ready' })
      session.status = 'idle'
      this.dispatchPrompt(tabId, session, prompt, resolvedPath, delivery, onAccepted)
    } catch (error) {
      if (superseded()) return
      const message = error instanceof Error ? error.message : String(error)
      session.status = 'idle'
      session.currentTurnStartedAt = null
      session.statusCard = buildRemoteDispatchCard({
        tabId,
        copiesProject,
        hostLabel,
        phase: activeStep === 'connection' ? 'connecting' : 'repository',
        error: { step: activeStep, message },
      })
      if (!session.prompt.text) session.prompt.text = prompt
      requestInputFocus({ tabId })
    }
  }

  retryLastMessage(tabId: string, recoverSetup = false): void {
    const session = this.workspace.sessionFor(tabId)
    if (!session) return
    if (session.status === 'connecting') return
    if (session.readOnlyReason) return

    if (session.status === 'rate_limited' && session.outboundPrompts.some((prompt) => prompt.state === 'queued' && prompt.reason === 'rate_limit')) {
      sendRateLimitedNow(this.workspace.apiFor(tabId), this.workspace.ctxFor(tabId), true, (err) => this.workspace.eventReducer.handleError(session.id, err))
      return
    }

    const lastUserMsg = [...session.messages].reverse().find((m) => m.role === 'user')
    if (!lastUserMsg && !recoverSetup) return

    const lastMsg = session.messages[session.messages.length - 1]
    if (lastMsg?.role === 'system' && lastMsg.content.startsWith('Error:')) {
      session.messages.splice(session.messages.length - 1, 1)
    }

    session.status = 'connecting'
    session.currentTurnStart = 'follow_up'
    session.currentTurnStartedAt = Date.now()
    session.currentActivity = 'Resuming...'
    session.run.provider = session.run.provider ?? this.workspace.settings.activeAgent
    session.providerStartup = { provider: session.run.provider, phase: 'starting' }
    session.progress = null
    session.retryAttempt = (session.retryAttempt ?? 1) + 1
    session.terminalFailure = null

    const retry = this.sendContext(tabId)
      .then((ctx) => this.workspace.apiFor(tabId).retry(ctx, { prompt: lastUserMsg?.content ?? '', goalObjective: session.pendingGoalObjective ?? undefined }))

    retry.catch((err: Error) => {
      this.workspace.eventReducer.handleError(session.id, { message: err.message, stderrTail: [], exitCode: null, elapsedMs: 0, toolCallCount: 0 })
    })
  }
}

function needsHostPreparation(session: Session): boolean {
  if (pendingClone(session.run)) return true
  if (hasSessionStarted(session)) return false
  const serverId = runHost(session.run)
  const host = serversStore.hostFor(serverId)
  return !!host && !host.local && serversStore.readinessFor(serverId).readiness !== 'ready'
}
