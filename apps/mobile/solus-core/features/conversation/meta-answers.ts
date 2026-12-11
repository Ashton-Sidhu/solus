import { isSessionBusyStatus, isSteerableStatus } from '@solus/contracts/types'
import type { ConversationMeta } from './conversation-store'

export const selectStatus = (meta: ConversationMeta) => meta.status
export const selectIsBusy = (meta: ConversationMeta) => isSessionBusyStatus(meta.status)
export const selectIsSteerable = (meta: ConversationMeta) => isSteerableStatus(meta.status)
export const selectCanStopTurn = (meta: ConversationMeta) => meta.canStopTurn
export const selectPhaseKind = (meta: ConversationMeta) => meta.phase.kind
export const selectLoadError = (meta: ConversationMeta) => meta.phase.kind === 'error' ? meta.phase : null
export const selectIsCompacting = (meta: ConversationMeta) => meta.isCompacting
export const selectGoal = (meta: ConversationMeta) => meta.goal
export const selectQueueLength = (meta: ConversationMeta) => meta.queue.entries.length
export const selectQueueHeld = (meta: ConversationMeta) => meta.queue.held
export const selectWorkingDirectory = (meta: ConversationMeta) => meta.run.workingDirectory
export const selectProvider = (meta: ConversationMeta) => meta.run.provider
export const selectModel = (meta: ConversationMeta) => meta.run.model
export const selectTitle = (meta: ConversationMeta) => meta.run.title
export const selectProjectId = (meta: ConversationMeta) => meta.run.projectId
export const selectIsProjectPicked = (meta: ConversationMeta) => meta.run.isProjectPicked
export const selectProjectDirectory = (meta: ConversationMeta) => meta.run.projectDirectory
export const selectProjectRoot = (meta: ConversationMeta) => meta.run.projectRoot
export const selectAgents = (meta: ConversationMeta) => meta.runOptions.agents
export const selectHistory = (meta: ConversationMeta) => meta.history
export const selectHistoryGapOrdinal = (meta: ConversationMeta) => meta.historyGapOrdinal
export const selectHasOpeningPage = (meta: ConversationMeta) => meta.hasOpeningPage
export const selectCanFillOpeningHistory = (meta: ConversationMeta) => meta.canFillOpeningHistory
export const selectSessionFolders = (meta: ConversationMeta) => meta.sessionFolders
export const selectLatestSettledTurnId = (meta: ConversationMeta) => meta.latestSettledTurnId
export const selectHasPendingText = (meta: ConversationMeta) => meta.pendingText !== null
export const selectAttachments = (meta: ConversationMeta) => meta.attachments
export const selectPendingImages = (meta: ConversationMeta) => meta.pendingImages
export const selectPendingVideos = (meta: ConversationMeta) => meta.pendingVideos
export const selectFailedAttachments = (meta: ConversationMeta) => meta.failedAttachments
export const selectMediaOrder = (meta: ConversationMeta) => meta.mediaOrder
export const selectHostAttachmentCount = (meta: ConversationMeta) =>
  meta.attachments.length + meta.uploading + meta.failedAttachments.length
