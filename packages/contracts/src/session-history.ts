import { z } from 'zod'
import { agentIdSchema, type AgentId, type ContextCompaction, type ExchangeProgress, type SessionDescription, type WatchSessionResult, type PromptImageRef, type PromptSender, type QuestionAnswer, type ToolResultAudio, type ToolResultImage } from './types'
import type { SessionNotice, SessionReport } from './session-exchange'
import type { SecretOutcomeRecord } from './secret-request'
import type { Activity } from './activity'
import type { User } from './user'
import type { ArtifactLayout } from './artifact-page'
import type { SavedMessageBody, SavedToolBody } from './session-feed-item'
import type { SessionSearchTarget } from './session-search'

const historyEntryId = z.string().min(1).max(16384)
export const historySearchTargetSchema = z.object({
  sourceSessionId: historyEntryId,
  messageId: historyEntryId.nullable(),
  role: z.string().max(32),
  timestamp: z.number(),
  text: z.string().max(16384),
})
export const historyFindRequestSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('search'), text: z.string().trim().min(1).max(1024) }),
  z.object({ kind: z.literal('jump'), target: z.union([z.object({ entryId: historyEntryId }), historySearchTargetSchema]) }),
  z.object({ kind: z.literal('gap'), cursor: historyEntryId }),
])
export type HistoryFindRequest = z.infer<typeof historyFindRequestSchema>

export interface HistoryFindHit {
  target: SessionSearchTarget
  occurrences: number
}

export interface HistoryFindWindow {
  older: string | null
  newer: string | null
}

export function foldHistoryFindText(text: string): string {
  return text.toLocaleLowerCase().replace(/[\u2018\u2019]/g, "'")
}

export const MAX_REPLY_VISUAL_TEXT = 65_536

export function countFindOccurrences(folded: string, needle: string, limit = Infinity): number {
  let occurrences = 0
  for (let at = folded.indexOf(needle); at !== -1 && occurrences < limit; at = folded.indexOf(needle, at + needle.length)) occurrences++
  return occurrences
}

export function replyFindCount(
  content: string,
  frames: readonly Pick<ReplyHtmlLayout, 'start' | 'end' | 'text'>[] | undefined,
  needle: string,
  limit = Infinity,
): number {
  if (!needle) return 0
  let prose = ''
  let cursor = 0
  let visuals = 0
  for (const frame of frames ?? []) {
    if (frame.start < cursor || frame.end > content.length) continue
    prose += content.slice(cursor, frame.start) + '\n'
    cursor = frame.end
    if (frame.text && foldHistoryFindText(frame.text).includes(needle)) visuals++
  }
  prose += content.slice(cursor)
  return Math.min(limit, countFindOccurrences(foldHistoryFindText(prose), needle, limit) + visuals)
}

export interface SessionHistoryPageRequest {
  sessionId: string
  projectPath?: string
  provider: AgentId
  turnLimit: number
  before?: string
  throughEntryId?: string
  find?: HistoryFindRequest
  deferArtifactHtml?: boolean
  deferArtifactUpdates?: boolean
  knownHistoryBlocks?: string[]
  openSession?: boolean
  replyLayout?: boolean
  promptFiles?: boolean
  turnItems?: boolean
  compactTurns?: boolean
  workKeys?: string[]
}

const historyBlockHashSchema = z.string().regex(/^[a-f0-9]{64}$/)

export const sessionHistoryPageRequestBaseSchema = z.object({
  sessionId: z.string().min(1),
  projectPath: z.string().optional(),
  turnLimit: z.number().int().min(1).max(100),
  before: z.string().max(16384).optional(),
  deferArtifactHtml: z.boolean().optional(),
  deferArtifactUpdates: z.boolean().optional(),
  replyLayout: z.boolean().optional(),
  promptFiles: z.boolean().optional(),
  turnItems: z.boolean().optional(),
  compactTurns: z.boolean().optional(),
  workKeys: z.array(historyBlockHashSchema).min(1).max(128).optional(),
  throughEntryId: z.string().min(1).max(16384).optional(),
  find: historyFindRequestSchema.optional(),
  knownHistoryBlocks: z.array(historyBlockHashSchema).max(128).optional(),
})

export const sessionHistoryPageRequestSchema = sessionHistoryPageRequestBaseSchema.extend({
  provider: agentIdSchema,
  openSession: z.boolean().optional(),
})

export const HISTORY_PAGE_ROWS = 500
export const HISTORY_PAGE_BYTES = 1024 * 1024
const HISTORY_TURN_CUT_BUDGETS = 4

export function historyPageIsFull(rows: number, bytes: number): boolean {
  return rows >= HISTORY_PAGE_ROWS || bytes >= HISTORY_PAGE_BYTES
}

export function historyPageMustCut(rows: number, bytes: number): boolean {
  return rows >= HISTORY_PAGE_ROWS * HISTORY_TURN_CUT_BUDGETS
    || bytes >= HISTORY_PAGE_BYTES * HISTORY_TURN_CUT_BUDGETS
}

export function startsHistoryTurn(message: Pick<SessionLoadMessage, 'role' | 'parentToolUseId'>): boolean {
  return message.role === 'user' && !message.parentToolUseId
}

export interface SessionSubagentRequest {
  sessionId: string
  toolId: string
  provider: AgentId
  projectPath?: string
  before?: string
}

export interface SessionTurnDiffRef {
  turnIndex: number
  endedAt: number
}

export interface HistoryBlock {
  hash: string
  count: number
  reused?: true
}

export interface DeferredWork {
  completedAt: number
  key: string
  count: number
  before?: string
  turnLimit: number
}

export interface SessionHistoryPage {
  workDetails?: Record<string, WireSessionLoadMessage[]>
  findHits?: HistoryFindHit[]
  findWindow?: HistoryFindWindow | null
  findAnchorId?: string
  historyRevision?: string
  resumedWatch?: WatchSessionResult
  openingDescription?: SessionDescription
  historyBlocks?: HistoryBlock[]
  messages: WireSessionLoadMessage[]
  before: string | null
  turnDiffs?: SessionTurnDiffRef[]
  runningTurnStartedAt?: number
}

export interface ProviderHistoryPage {
  messages: SessionLoadMessage[]
  before: string | null
  runningTurnStartedAt?: number
}

export interface SessionLoadMessage {
  sourceProvider?: AgentId
  sourceSessionId?: string
  questionAnswer?: QuestionAnswer
  messageId?: string
  forkPointId?: string
  role: string
  content: string
  loginRefused?: true
  imageAttachments?: Array<{ mimeType: string; dataUrl: string }>
  imageAttachmentRefs?: PromptImageRef[]
  sender?: PromptSender
  author?: User
  suggestedBy?: User
  toolImages?: ToolResultImage[]
  toolAudio?: ToolResultAudio[]
  toolLeftOut?: string[]
  toolName?: string
  toolId?: string
  toolInput?: string
  toolStatus?: 'running' | 'completed' | 'error'
  isSubagent?: boolean
  subagentType?: string
  toolResultForId?: string
  toolResultIsError?: boolean
  planContent?: string
  planFilePath?: string
  planToolUseId?: string
  parentToolUseId?: string
  providerTaskId?: string
  activity?: Activity
  compaction?: ContextCompaction
  timestamp: number
}

export interface AgentConversationResultProjection {
  sessionId?: string
  item?: number
  messageId?: string
  provider?: AgentId
  serverId?: string
  report?: SessionReport
  notice?: SessionNotice
  progress?: ExchangeProgress
}

export const UNMEASURED_REPLY_HEIGHT = 320

export interface ReplyHtmlLayout {
  attachmentId: string
  start: number
  end: number
  bodyStart: number
  bodyEnd: number
  title: string
  height: number
  heights?: Array<readonly [width: number, height: number]>
  text?: string
}

export interface ReplyVisualLayoutRequest {
  sessionId: string
  reply: string
}

export type ArtifactFrameHeightReport = {
  sessionId: string
  width: number
  height: number
} & ({ attachmentId: string } | { workId: string; contentVersion: number })

export interface ReplyImageSize {
  src: string
  width: number
  height: number
}

export interface WireSessionLoadMessage extends Omit<SessionLoadMessage, 'toolResultIsError'> {
  deferredWork?: DeferredWork
  attachedFilePaths?: string[]
  turnItem?: SavedMessageBody | SavedToolBody
  replyHtmlLayout?: ReplyHtmlLayout[]
  replyImageSizes?: ReplyImageSize[]
  questionResult?: string
  secretOutcomes?: SecretOutcomeRecord[]
  toolInputKey?: string
  viewedImagePath?: string
  report?: string
  status?: 'ok' | 'error'
  errorHead?: string
  contentBytes?: number
  agentConversationResults?: AgentConversationResultProjection[]
  artifactWorkRef?: { workId: string; title: string; contentVersion?: number; layout?: ArtifactLayout }
  workUpdateSucceeded?: boolean
  workContentVersion?: number
}

export const MAX_SESSION_TOOL_INPUTS = 200

export interface SessionToolInputsRequest {
  sessionId: string
  projectPath?: string
  provider: AgentId
  keys: string[]
}

export interface SessionToolInput {
  key: string
  toolInput: string
}

export interface DeferredToolInput {
  serverId: string
  sessionId: string
  projectPath?: string
  provider: AgentId
  key: string
  summary?: string
  loading?: boolean
  error?: string
}

export interface SessionPreviewResult {
  head: SessionLoadMessage[]
  tail: SessionLoadMessage[]
  totalMessages: number
}

export interface SessionIndexedMessage {
  messageId: number
  role: 'user' | 'assistant'
  ts: number | null
  text: string
}

export interface SessionMessageWindowRequest {
  target?: import('./session-search').SessionSearchTarget
  sessionId: string
  messageId: number
  radius?: number
}

export interface SessionMessageWindow {
  hitMessageId?: number
  messages: SessionIndexedMessage[]
  hiddenBefore: number
  hiddenAfter: number
}
