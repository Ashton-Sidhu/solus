import { z } from 'zod'

export const SUGGESTION_TEXT_MAX = 4000
export const SUGGESTIONS_WAITING_MAX = 3

export const suggestionAttachmentSchema = z.object({
  name: z.string().min(1).max(255),
  mimeType: z.string().min(1).max(127),
  hostPath: z.string().min(1).max(4096),
})
export type SuggestionAttachment = z.infer<typeof suggestionAttachmentSchema>

export const sessionSuggestRequestSchema = z.object({
  text: z.string().trim().min(1).max(SUGGESTION_TEXT_MAX),
  attachments: z.array(suggestionAttachmentSchema).max(4).default([]),
})
export type SessionSuggestRequest = z.input<typeof sessionSuggestRequestSchema>

export type SuggestionState = 'waiting' | 'sent' | 'dismissed' | 'withdrawn'

export interface SessionSuggestion {
  id: string
  sessionId: string
  authorName: string
  isMine: boolean
  text: string
  attachments: SuggestionAttachment[]
  state: SuggestionState
  createdAt: number
  decidedByName?: string
}

export type SuggestionDecision = 'send' | 'dismiss'
export const suggestionDecisionSchema = z.enum(['send', 'dismiss'])
